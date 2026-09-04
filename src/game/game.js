import { createBoardState, getValidMovesFromColors } from '../engine/board.js';
import { getGameResult } from '../engine/game-result.js';
import { createGameRecorder } from '../engine/game-record.js';
import { GreedyEngine } from '../engine/greedy-engine.js';
import { COLOR_NAMES } from '../engine/config.js';
import { COLOR_CHARS } from './constants.js';
import { createUI } from './ui.js';

const PARALLEL_WORKERS = 3;

export function createGame(elements) {
  const board = createBoardState();
  const greedyEngine = new GreedyEngine(board);
  const ui = createUI(elements);

  let currentPlayer = 1;
  let isGameOver = false;
  let isAIWorking = false;
  let searchRequestId = 0;
  let recorder = createGameRecorder();
  let finalizedRecord = null;

  const aiWorkers = Array.from({ length: PARALLEL_WORKERS }, () =>
    new Worker(new URL('../engine/worker.js', import.meta.url), { type: 'module' })
  );

  function getMode() {
    return parseInt(elements.modeSelect.value, 10);
  }

  function getInitStrategy() {
    return elements.initSelect.value;
  }

  function getEngineType() {
    return elements.engineSelect.value;
  }

  function getMaxDepth() {
    return parseInt(elements.depthSelect.value, 10);
  }

  function getTimeLimitMs() {
    return parseInt(elements.timeSelect.value, 10);
  }

  function isTrainingMode() {
    return elements.trainingMode.checked;
  }

  function isHumanTurn(mode) {
    return (mode === 1 && currentPlayer === 1) || mode === 2;
  }

  function updateEngineControls() {
    const isGreedy = getEngineType() === 'greedy';
    elements.depthControl.hidden = isGreedy;
    elements.timeControl.hidden = isGreedy;
  }

  function finalizeRecord(result) {
    finalizedRecord = recorder.toRecord(result);
  }

  function checkGameOver() {
    const result = getGameResult(board);
    if (!result) return false;

    isGameOver = true;
    finalizeRecord(result);
    const score = `${board.p1Count}-${board.p2Count}`;

    if (result.status === 'win') {
      ui.setStatus(`GAME OVER! Player ${result.winner} Wins! (${score})`);
    } else {
      ui.setStatus(`GAME OVER! Draw! (${score} — board full at 540–540)`);
    }

    return true;
  }

  function afterAIMove() {
    currentPlayer = 3 - currentPlayer;
    isAIWorking = false;

    if (!checkGameOver()) {
      const mode = getMode();
      if (mode === 3) {
        setTimeout(processTurn, getEngineType() === 'greedy' ? 100 : 250);
      } else {
        processTurn();
      }
    } else {
      ui.update(board, currentPlayer, isGameOver, isAIWorking, getMode());
    }
  }

  function finishSmartMove(res) {
    const chosenChar = COLOR_CHARS[res.bestMove];
    const elapsed = res.elapsed.toFixed(3);
    const nps = Math.round(res.nodes / (res.elapsed || 0.001));

    ui.setStatus(
      `AI selected ${chosenChar} (${COLOR_NAMES[res.bestMove]}) [Depth ${res.depthReached}] in ${elapsed}s (${res.nodes} nodes, ${nps} N/s, ${res.workersUsed} workers)`
    );

    recorder.recordMove(res.bestMove);
    board.makeMoveSimple(currentPlayer, res.bestMove);
    afterAIMove();
  }

  function finishGreedyMove(res) {
    const chosenChar = COLOR_CHARS[res.bestMove];

    ui.setStatus(
      `Greedy AI selected ${chosenChar} (${COLOR_NAMES[res.bestMove]}) — captured ${res.captures} cells, denied ${res.oppDenied} opponent frontier cells`
    );

    recorder.recordMove(res.bestMove);
    board.makeMoveSimple(currentPlayer, res.bestMove);
    afterAIMove();
  }

  function runGreedyMove(player) {
    const t0 = performance.now();
    const res = greedyEngine.getBestMove(player);
    const elapsed = (performance.now() - t0) / 1000;

    if (res.bestMove < 0) {
      isAIWorking = false;
      checkGameOver();
      ui.update(board, currentPlayer, isGameOver, isAIWorking, getMode());
      return;
    }

    finishGreedyMove({ ...res, elapsed });
  }

  function runParallelSearch(player, maxDepth, timeLimitMs, state, onComplete) {
    searchRequestId++;
    const requestId = searchRequestId;

    const moves = new Int8Array(3);
    const moveCount = getValidMovesFromColors(state.p1Color, state.p2Color, moves);

    if (moveCount === 0) {
      onComplete({ moveCount: 0, results: [], elapsed: 0, workersUsed: 0 });
      return;
    }

    if (moveCount === 1) {
      onComplete({
        moveCount: 1,
        results: [{ rootMove: moves[0], score: 0, depthReached: 0, nodes: 0 }],
        elapsed: 0,
        workersUsed: 1,
      });
      return;
    }

    const t0 = performance.now();
    let completed = 0;
    const results = [];

    function onWorkerMessage(e) {
      const msg = e.data;
      if (msg.requestId !== requestId) return;

      results.push({
        rootMove: msg.rootMove,
        score: msg.score,
        depthReached: msg.depthReached,
        nodes: msg.nodes,
      });

      completed++;
      if (completed === moveCount) {
        const elapsed = (performance.now() - t0) / 1000;
        onComplete({ moveCount, results, elapsed, workersUsed: moveCount });
      }
    }

    for (let i = 0; i < PARALLEL_WORKERS; i++) {
      aiWorkers[i].onmessage = onWorkerMessage;
    }

    for (let i = 0; i < moveCount; i++) {
      aiWorkers[i].postMessage({
        type: 'COMPUTE_ROOT_MOVE',
        requestId,
        player,
        rootMove: moves[i],
        maxDepth,
        timeLimitMs,
        state,
      });
    }
  }

  function runGreedyTrainingEval(player) {
    const moves = new Int8Array(3);
    const moveCount = board.getValidMoves(moves);
    const opp = 3 - player;
    const oppOffset = opp === 1 ? 0 : 5;
    const { frontierColorCounts } = board;
    const results = [];

    for (let i = 0; i < moveCount; i++) {
      const color = moves[i];
      const oppDenied = frontierColorCounts[oppOffset + color];
      const mInfo = board.makeMove(player, color);
      const captures = mInfo.newlyCapturedCount;
      const score = captures * 10 + oppDenied * 6;
      board.unmakeMove(player, mInfo.oldColor, mInfo.startUndoPtr, captures);
      results.push({ rootMove: color, score });
    }

    finishTrainingEval(results);
  }

  function finishTrainingEval(results) {
    isAIWorking = false;
    const moveEvaluations = {};
    for (const r of results) {
      moveEvaluations[r.rootMove] = r.score;
    }
    ui.update(board, currentPlayer, isGameOver, isAIWorking, getMode(), moveEvaluations);
    ui.setStatus(`Player ${currentPlayer}'s Turn`);
  }

  function runTrainingEval(player) {
    isAIWorking = true;
    ui.update(board, currentPlayer, isGameOver, isAIWorking, getMode());

    if (getEngineType() === 'greedy') {
      ui.setStatus(`Evaluating moves for Player ${player}...`);
      setTimeout(() => runGreedyTrainingEval(player), 0);
      return;
    }

    const maxDepth = getMaxDepth();
    const timeLimitMs = getTimeLimitMs();
    ui.setStatus(`Evaluating moves for Player ${player} (Depth ${maxDepth})...`);

    runParallelSearch(player, maxDepth, timeLimitMs, board.getStateSnapshot(), (res) => {
      if (res.moveCount === 0) {
        isAIWorking = false;
        checkGameOver();
        ui.update(board, currentPlayer, isGameOver, isAIWorking, getMode());
        return;
      }
      finishTrainingEval(res.results);
    });
  }

  function runSmartAIMove(player) {
    const maxDepth = getMaxDepth();
    const timeLimitMs = getTimeLimitMs();

    ui.setStatus(
      `Player ${player} (AI) calculating in parallel (Max Depth ${maxDepth}, Time Cap ${timeLimitMs}ms)...`
    );

    runParallelSearch(player, maxDepth, timeLimitMs, board.getStateSnapshot(), (res) => {
      if (res.moveCount === 0) {
        isAIWorking = false;
        checkGameOver();
        ui.update(board, currentPlayer, isGameOver, isAIWorking, getMode());
        return;
      }

      let bestMove = res.results[0].rootMove;
      let bestScore = -Infinity;
      let totalNodes = 0;
      let maxDepthReached = 0;

      for (const r of res.results) {
        totalNodes += r.nodes;
        maxDepthReached = Math.max(maxDepthReached, r.depthReached);
        if (r.score > bestScore) {
          bestScore = r.score;
          bestMove = r.rootMove;
        }
      }

      finishSmartMove({
        bestMove,
        depthReached: maxDepthReached,
        nodes: totalNodes,
        elapsed: res.elapsed,
        workersUsed: res.workersUsed,
      });
    });
  }

  function handleHumanMove(colorInt) {
    if (isGameOver || isAIWorking) return;

    const moves = new Int8Array(3);
    const moveCount = board.getValidMoves(moves);
    let isValid = false;
    for (let i = 0; i < moveCount; i++) {
      if (moves[i] === colorInt) {
        isValid = true;
        break;
      }
    }
    if (!isValid) return;

    recorder.recordMove(colorInt);
    board.makeMoveSimple(currentPlayer, colorInt);
    currentPlayer = 3 - currentPlayer;

    if (!checkGameOver()) {
      processTurn();
    } else {
      ui.update(board, currentPlayer, isGameOver, isAIWorking, getMode());
    }
  }

  function processTurn() {
    const mode = getMode();
    const showTraining = isTrainingMode() && isHumanTurn(mode);
    ui.update(board, currentPlayer, isGameOver, isAIWorking, mode, showTraining ? null : undefined);
    if (isGameOver) return;

    if (checkGameOver()) {
      ui.update(board, currentPlayer, isGameOver, isAIWorking, mode);
      return;
    }

    const isAITurn = (mode === 1 && currentPlayer === 2) || mode === 3;

    if (isAITurn) {
      isAIWorking = true;

      if (getEngineType() === 'greedy') {
        ui.setStatus(`Player ${currentPlayer} (Greedy AI) choosing move...`);
        setTimeout(() => runGreedyMove(currentPlayer), 0);
        return;
      }

      setTimeout(() => runSmartAIMove(currentPlayer), 0);
    } else if (isTrainingMode()) {
      runTrainingEval(currentPlayer);
    } else {
      ui.setStatus(`Player ${currentPlayer}'s Turn`);
    }
  }

  function startNewGame() {
    searchRequestId++;
    const initStrategy = getInitStrategy();
    board.initBoard(initStrategy);
    recorder = createGameRecorder({ mode: getMode(), engine: getEngineType() });
    recorder.setInitialState(board, initStrategy);
    finalizedRecord = null;
    currentPlayer = 1;
    isGameOver = false;
    isAIWorking = false;
    for (const worker of aiWorkers) {
      worker.postMessage({ type: 'RESET_TT' });
    }
    updateEngineControls();
    ui.setupColorPicker(handleHumanMove);
    processTurn();
  }

  function getGameRecord() {
    return finalizedRecord ?? recorder.toRecord(getGameResult(board));
  }

  return { startNewGame, updateEngineControls, getGameRecord };
}
