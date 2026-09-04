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
  let recorder = createGameRecorder();
  let finalizedRecord = null;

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
        setTimeout(processTurn, 100);
      } else {
        processTurn();
      }
    } else {
      ui.update(board, currentPlayer, isGameOver, isAIWorking, getMode());
    }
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
    const res = greedyEngine.getBestMove(player);

    if (res.bestMove < 0) {
      isAIWorking = false;
      checkGameOver();
      ui.update(board, currentPlayer, isGameOver, isAIWorking, getMode());
      return;
    }

    finishGreedyMove(res);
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
    ui.setStatus(`Evaluating moves for Player ${player}...`);
    setTimeout(() => runGreedyTrainingEval(player), 0);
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
      ui.setStatus(`Player ${currentPlayer} (Greedy AI) choosing move...`);
      setTimeout(() => runGreedyMove(currentPlayer), 0);
    } else if (isTrainingMode()) {
      runTrainingEval(currentPlayer);
    } else {
      ui.setStatus(`Player ${currentPlayer}'s Turn`);
    }
  }

  function startNewGame() {
    const initStrategy = getInitStrategy();
    board.initBoard(initStrategy);
    recorder = createGameRecorder({ mode: getMode(), engine: 'greedy' });
    recorder.setInitialState(board, initStrategy);
    finalizedRecord = null;
    currentPlayer = 1;
    isGameOver = false;
    isAIWorking = false;
    ui.setupColorPicker(handleHumanMove);
    processTurn();
  }

  function getGameRecord() {
    return finalizedRecord ?? recorder.toRecord(getGameResult(board));
  }

  return { startNewGame, getGameRecord };
}
