import { createBoardState } from '../engine/board.js';
import { getGameResult } from '../engine/game-result.js';
import { createGameRecorder, encodeGrid } from '../engine/game-record.js';
import { createSearchClient } from '../engine/search-client.js';
import { COLOR_NAMES } from '../engine/config.js';
import { COLOR_CHARS } from './constants.js';
import { createUI } from './ui.js';

function cloneBoardSnapshot(snap) {
  return {
    grid: new Uint8Array(snap.grid),
    owner: new Uint8Array(snap.owner),
    p1Owned: new Int16Array(snap.p1Owned),
    p2Owned: new Int16Array(snap.p2Owned),
    adjCount1: new Int16Array(snap.adjCount1),
    adjCount2: new Int16Array(snap.adjCount2),
    frontierColorCounts: new Int16Array(snap.frontierColorCounts),
    p1Count: snap.p1Count,
    p2Count: snap.p2Count,
    p1Color: snap.p1Color,
    p2Color: snap.p2Color,
    zobristHash: snap.zobristHash,
  };
}

export function createGame(elements) {
  const board = createBoardState();
  const searchClient = createSearchClient();
  const ui = createUI(elements);

  let currentPlayer = 1;
  let isGameOver = false;
  let isAIWorking = false;
  let recorder = createGameRecorder();
  let finalizedRecord = null;
  let moveLog = [];
  let historySnapshots = [];
  let historyIndex = 0;
  let gameInitialGrid = null;
  let gameInitStrategy = null;
  let pendingAITimeout = null;
  let enginePaused = false;

  function getMode() {
    return parseInt(elements.modeSelect.value, 10);
  }

  function getInitStrategy() {
    return elements.initSelect.value;
  }

  function isTrainingMode() {
    return elements.trainingMode.checked;
  }

  function isHumanTurn(mode) {
    return (mode === 1 && currentPlayer === 1) || mode === 2;
  }

  function isAtHistoryTip() {
    return historyIndex === moveLog.length;
  }

  function captureHistoryState() {
    const result = getGameResult(board);
    return {
      boardSnapshot: cloneBoardSnapshot(board.getStateSnapshot()),
      currentPlayer,
      result,
    };
  }

  function buildRecordAtPly(ply) {
    const moves = moveLog.slice(0, ply).map((entry) => entry.color);
    const temp = createGameRecorder({ mode: getMode(), engine: 'greedy' });
    temp.restoreState(gameInitialGrid, gameInitStrategy, moves);
    return temp.toRecord(historySnapshots[ply]?.result ?? null);
  }

  function cancelPendingAI() {
    if (pendingAITimeout !== null) {
      clearTimeout(pendingAITimeout);
      pendingAITimeout = null;
    }
    searchClient.cancelAll();
  }

  function rebuildRecorder() {
    const moves = moveLog.slice(0, historyIndex).map((entry) => entry.color);
    recorder = createGameRecorder({ mode: getMode(), engine: 'greedy' });
    recorder.restoreState(gameInitialGrid, gameInitStrategy, moves);
  }

  function refreshMoveLog(scrollToActive = false) {
    ui.renderMoveLog({
      entries: moveLog,
      historyIndex,
      canUndo: historyIndex > 0,
      canRedo: historyIndex < moveLog.length,
      canResume: enginePaused && isAtHistoryTip() && !isGameOver,
      onUndo: undo,
      onRedo: redo,
      onResume: resumeEngine,
      onGoToPly: goToHistoryIndex,
      onCopyState: copyStateAtPly,
      scrollToActive,
    });
  }

  function refreshUI(scrollToActive = false) {
    const mode = getMode();
    ui.update(board, currentPlayer, isGameOver, isAIWorking, mode);
    refreshMoveLog(scrollToActive);
  }

  function goToHistoryIndex(index) {
    if (index < 0 || index > historySnapshots.length - 1) return;

    cancelPendingAI();
    isAIWorking = false;
    enginePaused = true;

    const state = historySnapshots[index];
    board.syncState(state.boardSnapshot);
    currentPlayer = state.currentPlayer;
    isGameOver = state.result !== null;
    historyIndex = index;
    finalizedRecord = null;

    rebuildRecorder();
    refreshUI(true);

    if (isGameOver && state.result) {
      const score = `${board.p1Count}-${board.p2Count}`;
      if (state.result.status === 'win') {
        ui.setStatus(`GAME OVER! Player ${state.result.winner} Wins! (${score})`);
      } else {
        ui.setStatus(`GAME OVER! Draw! (${score} — board full at 540–540)`);
      }
    } else if (!isAtHistoryTip()) {
      ui.setStatus(`Viewing move ${historyIndex} / ${moveLog.length} — engine paused`);
    } else {
      ui.setStatus('Engine paused');
    }
  }

  function resumeEngine() {
    if (isGameOver || !isAtHistoryTip() || !enginePaused) return;

    enginePaused = false;
    processTurn();
  }

  function undo() {
    if (historyIndex > 0) {
      goToHistoryIndex(historyIndex - 1);
    }
  }

  function redo() {
    if (historyIndex < moveLog.length) {
      goToHistoryIndex(historyIndex + 1);
    }
  }

  async function copyStateAtPly(ply) {
    if (!historySnapshots[ply]) return;

    const record = buildRecordAtPly(ply);
    const json = JSON.stringify(record, null, 2);
    try {
      await navigator.clipboard.writeText(json);
      ui.setStatus(ply === 0 ? 'Copied game record (start) to clipboard' : `Copied game record after move ${ply} to clipboard`);
    } catch {
      ui.setStatus('Failed to copy to clipboard');
    }
  }

  function truncateHistoryBranch() {
    if (historyIndex < moveLog.length) {
      moveLog = moveLog.slice(0, historyIndex);
      historySnapshots = historySnapshots.slice(0, historyIndex + 1);
    }
  }

  function commitMove(logEntry, color) {
    truncateHistoryBranch();

    enginePaused = false;
    recorder.recordMove(color);
    board.makeMoveSimple(logEntry.player, color);
    currentPlayer = 3 - currentPlayer;

    moveLog.push(logEntry);
    historySnapshots.push(captureHistoryState());
    historyIndex = moveLog.length;

    isGameOver = false;
    finalizedRecord = null;

    refreshMoveLog();
  }

  function finalizeRecord(result) {
    finalizedRecord = recorder.toRecord(result);
  }

  function checkGameOver() {
    const result = getGameResult(board);
    if (!result) return false;

    isGameOver = true;
    finalizeRecord(result);

    const lastSnapshot = historySnapshots[historySnapshots.length - 1];
    if (lastSnapshot) {
      lastSnapshot.result = result;
    }

    const score = `${board.p1Count}-${board.p2Count}`;

    if (result.status === 'win') {
      ui.setStatus(`GAME OVER! Player ${result.winner} Wins! (${score})`);
    } else {
      ui.setStatus(`GAME OVER! Draw! (${score} — board full at 540–540)`);
    }

    return true;
  }

  function afterMoveApplied() {
    isAIWorking = false;

    if (!checkGameOver()) {
      const mode = getMode();
      if (mode === 3 && isAtHistoryTip()) {
        pendingAITimeout = setTimeout(processTurn, 100);
      } else if (isAtHistoryTip()) {
        processTurn();
      } else {
        refreshUI();
      }
    } else {
      refreshUI();
    }
  }

  function finishGreedyMove(res) {
    const chosenChar = COLOR_CHARS[res.bestMove];

    ui.setStatus(
      `Greedy AI selected ${chosenChar} (${COLOR_NAMES[res.bestMove]}) — captured ${res.captures} cells, denied ${res.oppDenied} opponent frontier cells`
    );

    truncateHistoryBranch();

    const logEntry = {
      ply: moveLog.length + 1,
      player: currentPlayer,
      color: res.bestMove,
      isEngine: true,
      engine: 'greedy',
      engineStats: {
        depth: res.depth,
        nodes: res.nodes,
        evaluations: res.evaluations,
      },
    };

    recorder.recordMove(res.bestMove);
    board.makeMoveSimple(currentPlayer, res.bestMove);
    currentPlayer = 3 - currentPlayer;
    moveLog.push(logEntry);
    historySnapshots.push(captureHistoryState());
    historyIndex = moveLog.length;
    finalizedRecord = null;

    refreshMoveLog();
    afterMoveApplied();
  }

  async function runGreedyMove(player) {
    if (enginePaused || !isAtHistoryTip()) {
      isAIWorking = false;
      return;
    }

    const snapshot = cloneBoardSnapshot(board.getStateSnapshot());

    try {
      const res = await searchClient.search(snapshot, player);

      if (enginePaused || !isAtHistoryTip()) {
        isAIWorking = false;
        return;
      }

      if (res.bestMove < 0) {
        isAIWorking = false;
        checkGameOver();
        refreshUI();
        return;
      }

      finishGreedyMove(res);
    } catch (error) {
      if (error.message !== 'cancelled') {
        console.error(error);
        ui.setStatus('AI search failed');
      }
      isAIWorking = false;
      refreshUI();
    }
  }

  function runGreedyTrainingEval(player) {
    if (enginePaused || !isAtHistoryTip()) {
      isAIWorking = false;
      return;
    }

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
    ui.setStatus(`Evaluating moves for Player ${player}...`);
    pendingAITimeout = setTimeout(() => runGreedyTrainingEval(player), 0);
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

    commitMove(
      {
        ply: moveLog.length + 1,
        player: currentPlayer,
        color: colorInt,
        isEngine: false,
      },
      colorInt
    );

    if (!checkGameOver()) {
      processTurn();
    } else {
      refreshUI();
    }
  }

  function processTurn() {
    if (!isAtHistoryTip() || enginePaused) return;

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
      ui.setStatus(`Player ${currentPlayer} (Greedy AI) choosing move...`);
      pendingAITimeout = setTimeout(() => runGreedyMove(currentPlayer), 0);
    } else if (isTrainingMode()) {
      runTrainingEval(currentPlayer);
    } else {
      ui.setStatus(`Player ${currentPlayer}'s Turn`);
    }
  }

  function startNewGame() {
    cancelPendingAI();

    const initStrategy = getInitStrategy();
    board.initBoard(initStrategy);
    gameInitialGrid = encodeGrid(board.grid);
    gameInitStrategy = initStrategy;

    recorder = createGameRecorder({ mode: getMode(), engine: 'greedy' });
    recorder.setInitialState(board, initStrategy);

    finalizedRecord = null;
    moveLog = [];
    historySnapshots = [captureHistoryState()];
    historyIndex = 0;
    currentPlayer = 1;
    isGameOver = false;
    isAIWorking = false;
    enginePaused = false;

    ui.setupColorPicker(handleHumanMove);
    refreshUI();
    processTurn();
  }

  function getGameRecord() {
    return finalizedRecord ?? recorder.toRecord(getGameResult(board));
  }

  return { startNewGame, getGameRecord };
}
