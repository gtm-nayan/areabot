import { createBoardState } from '../engine/board.js';
import { getGameResult } from '../engine/game-result.js';
import { createGameRecorder, encodeGrid } from '../engine/game-record.js';
import { createSearchClient } from '../engine/search-client.js';
import { DEFAULT_MAX_DEPTH } from '../engine/greedy-engine.js';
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
  const aiSearchClient = createSearchClient();
  const trainingSearchClient = createSearchClient();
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
  const trainingAnalyses = new Map();
  const trainingRequestIds = new Map();

  function getMode() {
    return parseInt(elements.modeSelect.value, 10);
  }

  function getInitStrategy() {
    return elements.initSelect.value;
  }

  function isTrainingMode() {
    return elements.trainingMode.checked;
  }

  function getSearchDepth() {
    const value = parseInt(elements.depthInput.value, 10);
    if (!Number.isFinite(value)) return DEFAULT_MAX_DEPTH;
    return Math.min(32, Math.max(1, value));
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
    aiSearchClient.cancelAll();
  }

  function resetTrainingAnalyses() {
    trainingSearchClient.cancelAll();
    trainingAnalyses.clear();
    trainingRequestIds.clear();
  }

  function pruneTrainingAnalyses() {
    for (const ply of trainingAnalyses.keys()) {
      if (ply > historyIndex) {
        trainingAnalyses.delete(ply);
        trainingRequestIds.delete(ply);
      }
    }
  }

  function trainingStatsFromSearch(res) {
    return {
      depth: res.depth,
      nodes: res.nodes,
      evaluations: res.evaluations,
    };
  }

  function attachTrainingToMove(positionPly, res) {
    const moveEntry = moveLog[positionPly];
    if (!moveEntry) return false;

    moveEntry.trainingStats = trainingStatsFromSearch(res);
    trainingAnalyses.delete(positionPly);
    trainingRequestIds.delete(positionPly);
    return true;
  }

  function getCurrentMoveEvaluations(mode) {
    if (!isTrainingMode() || !isHumanTurn(mode)) return undefined;

    const analysis = trainingAnalyses.get(historyIndex);
    if (analysis?.status !== 'ready') return null;

    return Object.fromEntries(analysis.evaluations.map((r) => [r.color, r.score]));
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
    ui.update(board, currentPlayer, isGameOver, isAIWorking, mode, getCurrentMoveEvaluations(mode));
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
    const positionPly = historyIndex;
    truncateHistoryBranch();
    pruneTrainingAnalyses();

    const analysis = trainingAnalyses.get(positionPly);
    if (analysis?.status === 'ready') {
      logEntry.trainingStats = trainingStatsFromSearch(analysis);
      trainingAnalyses.delete(positionPly);
      trainingRequestIds.delete(positionPly);
    }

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
      const res = await aiSearchClient.search(snapshot, player, getSearchDepth(), historyIndex);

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

  function finishTrainingEval(ply, requestId, res) {
    if (trainingRequestIds.get(ply) !== requestId) return;

    const existing = trainingAnalyses.get(ply);
    if (!existing) return;

    trainingAnalyses.set(ply, {
      player: existing.player,
      status: 'ready',
      depth: res.depth,
      nodes: res.nodes,
      evaluations: res.evaluations,
    });

    if (attachTrainingToMove(ply, res)) {
      refreshMoveLog();
    }

    const mode = getMode();
    if (ply === historyIndex && isTrainingMode() && isHumanTurn(mode) && !enginePaused) {
      const moveEvaluations = Object.fromEntries(res.evaluations.map((r) => [r.color, r.score]));
      ui.update(board, currentPlayer, isGameOver, isAIWorking, mode, moveEvaluations);
    }
  }

  function runBackgroundTrainingEval(player) {
    if (enginePaused || !isAtHistoryTip() || !isTrainingMode() || !isHumanTurn(getMode())) {
      return;
    }

    const ply = historyIndex;
    const existing = trainingAnalyses.get(ply);
    if (existing?.status === 'computing' || existing?.status === 'ready') {
      return;
    }

    const requestId = (trainingRequestIds.get(ply) ?? 0) + 1;
    trainingRequestIds.set(ply, requestId);

    const snapshot = cloneBoardSnapshot(board.getStateSnapshot());
    trainingAnalyses.set(ply, { player, status: 'computing', evaluations: null });

    trainingSearchClient
      .search(snapshot, player, getSearchDepth(), ply)
      .then((res) => {
        finishTrainingEval(ply, requestId, res);
      })
      .catch((error) => {
        if (error.message === 'cancelled') return;
        if (trainingRequestIds.get(ply) !== requestId) return;

        console.error(error);
        trainingAnalyses.delete(ply);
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
    ui.update(board, currentPlayer, isGameOver, isAIWorking, mode, getCurrentMoveEvaluations(mode));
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
      ui.setStatus(`Player ${currentPlayer}'s Turn`);
      runBackgroundTrainingEval(currentPlayer);
    } else {
      ui.setStatus(`Player ${currentPlayer}'s Turn`);
    }
  }

  function startNewGame() {
    cancelPendingAI();
    resetTrainingAnalyses();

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
