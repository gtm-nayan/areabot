import { createBoardState } from '../engine/board.js';
import { getGameResult } from '../engine/game-result.js';
import { createGameRecorder } from '../engine/game-record.js';
import { GreedyEngine } from '../engine/greedy-engine.js';
import { COLOR_NAMES } from '../engine/config.js';
import { COLOR_CHARS } from './constants.js';
import { createUI } from './ui.js';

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

  const aiWorker = new Worker(new URL('../engine/worker.js', import.meta.url), {
    type: 'module',
  });

  aiWorker.onmessage = function (e) {
    const msg = e.data;
    if (msg.requestId !== searchRequestId) return;

    if (msg.type === 'MOVE_RESULT') {
      if (pendingSearch?.mode === 'training') {
        finishTrainingEval(msg.moveScores ?? []);
        pendingSearch = null;
        return;
      }

      if (pendingSearch?.mode === 'ai') {
        finishSmartMove({
          bestMove: msg.bestMove,
          depthReached: msg.depthReached,
          nodes: msg.nodes,
          elapsed: msg.elapsed,
        });
        pendingSearch = null;
      }
    }
  };

  let pendingSearch = null;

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
      `AI selected ${chosenChar} (${COLOR_NAMES[res.bestMove]}) [Depth ${res.depthReached}] in ${elapsed}s (${res.nodes} nodes, ${nps} N/s)`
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

  function runIterativeSearch(player, maxDepth, timeLimitMs, mode) {
    const moves = new Int8Array(3);
    const moveCount = board.getValidMoves(moves);

    if (moveCount === 0) {
      if (mode === 'ai') {
        isAIWorking = false;
        checkGameOver();
        ui.update(board, currentPlayer, isGameOver, isAIWorking, getMode());
      } else {
        finishTrainingEval([]);
      }
      return;
    }

    searchRequestId++;
    pendingSearch = { mode, requestId: searchRequestId };

    aiWorker.postMessage({
      type: 'COMPUTE_MOVE',
      requestId: searchRequestId,
      player,
      maxDepth,
      timeLimitMs,
      state: board.getStateSnapshot(),
    });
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

    runIterativeSearch(player, maxDepth, timeLimitMs, 'training');
  }

  function runSmartAIMove(player) {
    const maxDepth = getMaxDepth();
    const timeLimitMs = getTimeLimitMs();

    ui.setStatus(
      `Player ${player} (AI) calculating (Max Depth ${maxDepth}, Time Cap ${timeLimitMs}ms)...`
    );

    runIterativeSearch(player, maxDepth, timeLimitMs, 'ai');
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
    pendingSearch = null;
    const initStrategy = getInitStrategy();
    board.initBoard(initStrategy);
    recorder = createGameRecorder({ mode: getMode(), engine: getEngineType() });
    recorder.setInitialState(board, initStrategy);
    finalizedRecord = null;
    currentPlayer = 1;
    isGameOver = false;
    isAIWorking = false;
    aiWorker.postMessage({ type: 'RESET_TT' });
    updateEngineControls();
    ui.setupColorPicker(handleHumanMove);
    processTurn();
  }

  function getGameRecord() {
    return finalizedRecord ?? recorder.toRecord(getGameResult(board));
  }

  return { startNewGame, updateEngineControls, getGameRecord };
}
