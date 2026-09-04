import { TARGET_WIN, TOTAL_CELLS } from './config.js';
import { getValidMovesFromColors } from './board.js';
import { TranspositionTable, TT_EXACT, TT_LOWER, TT_UPPER } from './transposition-table.js';

const WIN_SCORE = 100000;
const ORDER_TT_BONUS = 10000;
const CAPTURE_EXTEND_THRESHOLD = 20;
const MAX_QUIESCENCE_DEPTH = 6;
const QUIESCENCE_CAPTURE_THRESHOLD = 1;

export class AreaEngine {
  constructor(board) {
    this.board = board;
    this.tt = new TranspositionTable();
    this.nodeCount = 0;
    this.timeOut = false;
    this.deadline = 0;
    this.moveOrderBuffer = new Int8Array(3);
    this.moveScoreBuffer = new Float32Array(3);
    this.movesBuffer = new Int8Array(3);
  }

  copyOrderedMoves(moveCount) {
    const ordered = new Int8Array(moveCount);
    for (let i = 0; i < moveCount; i++) {
      ordered[i] = this.moveOrderBuffer[i];
    }
    return ordered;
  }

  beginSearch(timeLimitMs) {
    this.nodeCount = 0;
    this.timeOut = false;
    this.deadline = performance.now() + timeLimitMs;
  }

  checkTime() {
    if ((this.nodeCount & 4095) === 0 && performance.now() >= this.deadline) {
      this.timeOut = true;
    }
    return this.timeOut;
  }

  maxCaptureForPlayer(player) {
    const { p1Color, p2Color } = this.board;
    const moveCount = getValidMovesFromColors(p1Color, p2Color, this.movesBuffer);
    let maxCapture = 0;

    for (let i = 0; i < moveCount; i++) {
      const color = this.movesBuffer[i];
      const mInfo = this.board.makeMove(player, color);
      if (mInfo.newlyCapturedCount > maxCapture) {
        maxCapture = mInfo.newlyCapturedCount;
      }
      this.board.unmakeMove(
        player,
        mInfo.oldColor,
        mInfo.startUndoPtr,
        mInfo.newlyCapturedCount
      );
    }

    return maxCapture;
  }

  evaluate(rootPlayer, depth) {
    const { p1Count, p2Count, p1Color, p2Color, frontierColorCounts } = this.board;

    if (p1Count >= TARGET_WIN) {
      return rootPlayer === 1 ? WIN_SCORE + depth * 100 : -WIN_SCORE - depth * 100;
    }
    if (p2Count >= TARGET_WIN) {
      return rootPlayer === 2 ? WIN_SCORE + depth * 100 : -WIN_SCORE - depth * 100;
    }
    if (p1Count + p2Count === TOTAL_CELLS) {
      return 0;
    }

    const myCount = rootPlayer === 1 ? p1Count : p2Count;
    const oppCount = rootPlayer === 1 ? p2Count : p1Count;
    const myOffset = rootPlayer === 1 ? 0 : 5;
    const oppOffset = rootPlayer === 1 ? 5 : 0;
    const oppPlayer = 3 - rootPlayer;

    let score = (myCount - oppCount) * 10.0;

    if (myCount >= TARGET_WIN - 30) {
      score += (myCount - TARGET_WIN) * 40.0;
    }
    if (oppCount >= TARGET_WIN - 30) {
      score -= (oppCount - TARGET_WIN) * 40.0;
    }

    const maxOppCapture = this.maxCaptureForPlayer(oppPlayer);
    const maxMyCapture = this.maxCaptureForPlayer(rootPlayer);
    score -= maxOppCapture * 8.0;
    score += maxMyCapture * 4.0;

    let maxOppGain = 0;
    let myGainSum = 0;

    for (let c = 0; c < 5; c++) {
      if (c === p1Color || c === p2Color) continue;

      const oppGain = frontierColorCounts[oppOffset + c];
      const myGain = frontierColorCounts[myOffset + c];

      myGainSum += myGain;
      if (oppGain > maxOppGain) maxOppGain = oppGain;
    }

    score -= maxOppGain * 1.0;
    score += myGainSum * 0.5;

    return score;
  }

  orderMoves(moves, moveCount, player, ttMove) {
    const { frontierColorCounts } = this.board;
    const myOffset = player === 1 ? 0 : 5;
    const opp = 3 - player;
    const oppOffset = opp === 1 ? 0 : 5;

    for (let i = 0; i < moveCount; i++) {
      const color = moves[i];
      const gain = frontierColorCounts[myOffset + color];
      const denial = frontierColorCounts[oppOffset + color];
      let orderScore = gain + denial * 1.5;
      if (color === ttMove) orderScore += ORDER_TT_BONUS;
      this.moveOrderBuffer[i] = color;
      this.moveScoreBuffer[i] = orderScore;
    }

    for (let i = 1; i < moveCount; i++) {
      const color = this.moveOrderBuffer[i];
      const orderScore = this.moveScoreBuffer[i];
      let j = i;
      while (j > 0 && this.moveScoreBuffer[j - 1] < orderScore) {
        this.moveOrderBuffer[j] = this.moveOrderBuffer[j - 1];
        this.moveScoreBuffer[j] = this.moveScoreBuffer[j - 1];
        j--;
      }
      this.moveOrderBuffer[j] = color;
      this.moveScoreBuffer[j] = orderScore;
    }
  }

  orderMovesByCapture(moves, moveCount, player) {
    for (let i = 0; i < moveCount; i++) {
      const color = moves[i];
      const mInfo = this.board.makeMove(player, color);
      this.moveOrderBuffer[i] = color;
      this.moveScoreBuffer[i] = mInfo.newlyCapturedCount;
      this.board.unmakeMove(
        player,
        mInfo.oldColor,
        mInfo.startUndoPtr,
        mInfo.newlyCapturedCount
      );
    }

    for (let i = 1; i < moveCount; i++) {
      const color = this.moveOrderBuffer[i];
      const orderScore = this.moveScoreBuffer[i];
      let j = i;
      while (j > 0 && this.moveScoreBuffer[j - 1] < orderScore) {
        this.moveOrderBuffer[j] = this.moveOrderBuffer[j - 1];
        this.moveScoreBuffer[j] = this.moveScoreBuffer[j - 1];
        j--;
      }
      this.moveOrderBuffer[j] = color;
      this.moveScoreBuffer[j] = orderScore;
    }
  }

  quiescence(alpha, beta, isMaximizing, rootPlayer, qdepth) {
    this.nodeCount++;
    if (this.checkTime()) return null;

    const { p1Count, p2Count } = this.board;

    if (p1Count >= TARGET_WIN || p2Count >= TARGET_WIN) {
      return this.evaluate(rootPlayer, 0);
    }

    const standPat = this.evaluate(rootPlayer, 0);

    if (qdepth >= MAX_QUIESCENCE_DEPTH) {
      return standPat;
    }

    if (isMaximizing) {
      if (standPat >= beta) return standPat;
    } else if (standPat <= alpha) {
      return standPat;
    }

    const currentPlayer = isMaximizing ? rootPlayer : 3 - rootPlayer;
    const moveCount = this.board.getValidMoves(this.movesBuffer);
    this.orderMovesByCapture(this.movesBuffer, moveCount, currentPlayer);
    const orderedColors = this.copyOrderedMoves(moveCount);

    if (isMaximizing) {
      let maxEval = standPat;
      if (standPat > alpha) alpha = standPat;

      for (let i = 0; i < moveCount; i++) {
        const color = orderedColors[i];
        const mInfo = this.board.makeMove(currentPlayer, color);
        if (mInfo.newlyCapturedCount < QUIESCENCE_CAPTURE_THRESHOLD) {
          this.board.unmakeMove(
            currentPlayer,
            mInfo.oldColor,
            mInfo.startUndoPtr,
            mInfo.newlyCapturedCount
          );
          continue;
        }

        const evalVal = this.quiescence(alpha, beta, false, rootPlayer, qdepth + 1);
        this.board.unmakeMove(
          currentPlayer,
          mInfo.oldColor,
          mInfo.startUndoPtr,
          mInfo.newlyCapturedCount
        );

        if (evalVal === null) return null;

        if (evalVal > maxEval) maxEval = evalVal;
        if (evalVal > alpha) alpha = evalVal;
        if (beta <= alpha) break;
      }

      return maxEval;
    }

    let minEval = standPat;
    if (standPat < beta) beta = standPat;

    for (let i = 0; i < moveCount; i++) {
      const color = orderedColors[i];
      const mInfo = this.board.makeMove(currentPlayer, color);
      if (mInfo.newlyCapturedCount < QUIESCENCE_CAPTURE_THRESHOLD) {
        this.board.unmakeMove(
          currentPlayer,
          mInfo.oldColor,
          mInfo.startUndoPtr,
          mInfo.newlyCapturedCount
        );
        continue;
      }

      const evalVal = this.quiescence(alpha, beta, true, rootPlayer, qdepth + 1);
      this.board.unmakeMove(
        currentPlayer,
        mInfo.oldColor,
        mInfo.startUndoPtr,
        mInfo.newlyCapturedCount
      );

      if (evalVal === null) return null;

      if (evalVal < minEval) minEval = evalVal;
      if (evalVal < beta) beta = evalVal;
      if (beta <= alpha) break;
    }

    return minEval;
  }

  alphaBeta(depth, alpha, beta, isMaximizing, rootPlayer, ttMove = -1) {
    this.nodeCount++;
    if (this.checkTime()) return null;

    const { p1Count, p2Count, p1Color, p2Color } = this.board;

    if (p1Count >= TARGET_WIN || p2Count >= TARGET_WIN) {
      return this.evaluate(rootPlayer, depth);
    }

    if (depth === 0) {
      return this.quiescence(alpha, beta, isMaximizing, rootPlayer, 0);
    }

    const ttKey = TranspositionTable.packKey(
      this.board.zobristHash,
      p1Color,
      p2Color,
      isMaximizing
    );
    const ttResult = this.tt.probe(ttKey, depth, alpha, beta);
    if (ttResult.hit) {
      return ttResult.score;
    }
    if (ttResult.bestMove >= 0) {
      ttMove = ttResult.bestMove;
    }

    const currentPlayer = isMaximizing ? rootPlayer : 3 - rootPlayer;
    const moveCount = this.board.getValidMoves(this.movesBuffer);
    this.orderMoves(this.movesBuffer, moveCount, currentPlayer, ttMove);
    const orderedColors = this.copyOrderedMoves(moveCount);

    let bestMove = -1;
    const alphaOrig = alpha;
    const betaOrig = beta;

    if (isMaximizing) {
      let maxEval = -Infinity;

      for (let i = 0; i < moveCount; i++) {
        const color = orderedColors[i];
        const mInfo = this.board.makeMove(currentPlayer, color);
        const extension =
          mInfo.newlyCapturedCount >= CAPTURE_EXTEND_THRESHOLD ? 1 : 0;
        const evalVal = this.alphaBeta(
          depth - 1 + extension,
          alpha,
          beta,
          false,
          rootPlayer
        );
        this.board.unmakeMove(
          currentPlayer,
          mInfo.oldColor,
          mInfo.startUndoPtr,
          mInfo.newlyCapturedCount
        );

        if (evalVal === null) return null;

        if (evalVal > maxEval) {
          maxEval = evalVal;
          bestMove = color;
        }
        if (evalVal > alpha) alpha = evalVal;
        if (beta <= alpha) break;
      }

      const flag =
        maxEval <= alphaOrig ? TT_UPPER : maxEval >= betaOrig ? TT_LOWER : TT_EXACT;
      this.tt.store(ttKey, depth, maxEval, flag, bestMove);
      return maxEval;
    }

    let minEval = Infinity;

    for (let i = 0; i < moveCount; i++) {
      const color = orderedColors[i];
      const mInfo = this.board.makeMove(currentPlayer, color);
      const extension =
        mInfo.newlyCapturedCount >= CAPTURE_EXTEND_THRESHOLD ? 1 : 0;
      const evalVal = this.alphaBeta(
        depth - 1 + extension,
        alpha,
        beta,
        true,
        rootPlayer
      );
      this.board.unmakeMove(
        currentPlayer,
        mInfo.oldColor,
        mInfo.startUndoPtr,
        mInfo.newlyCapturedCount
      );

      if (evalVal === null) return null;

      if (evalVal < minEval) {
        minEval = evalVal;
        bestMove = color;
      }
      if (evalVal < beta) beta = evalVal;
      if (beta <= alpha) break;
    }

    const flag =
      minEval <= alphaOrig ? TT_UPPER : minEval >= betaOrig ? TT_LOWER : TT_EXACT;
    this.tt.store(ttKey, depth, minEval, flag, bestMove);
    return minEval;
  }

  searchRootMove(player, rootColor, maxTargetDepth) {
    const startNodes = this.nodeCount;
    const mInfo = this.board.makeMove(player, rootColor);

    if (
      (player === 1 && this.board.p1Count >= TARGET_WIN) ||
      (player === 2 && this.board.p2Count >= TARGET_WIN)
    ) {
      this.board.unmakeMove(player, mInfo.oldColor, mInfo.startUndoPtr, mInfo.newlyCapturedCount);
      return {
        score: WIN_SCORE,
        depthReached: 0,
        nodes: this.nodeCount - startNodes,
      };
    }

    let bestScore = -Infinity;
    let reachedDepth = 0;

    for (let currentDepth = 1; currentDepth <= maxTargetDepth; currentDepth++) {
      const score = this.alphaBeta(currentDepth - 1, -Infinity, Infinity, false, player);
      if (this.timeOut || score === null) break;

      bestScore = score;
      reachedDepth = currentDepth;

      if (Math.abs(score) > WIN_SCORE - 1000) break;
    }

    this.board.unmakeMove(player, mInfo.oldColor, mInfo.startUndoPtr, mInfo.newlyCapturedCount);

    return {
      score: bestScore,
      depthReached: reachedDepth,
      nodes: this.nodeCount - startNodes,
    };
  }

  getBestMoveIterative(player, maxTargetDepth, timeLimitMs) {
    this.beginSearch(timeLimitMs);

    const moveCount = this.board.getValidMoves(this.movesBuffer);

    let bestMove = this.movesBuffer[0];
    let bestVal = -Infinity;
    let reachedDepth = 0;

    for (let currentDepth = 1; currentDepth <= maxTargetDepth; currentDepth++) {
      let bestMoveCurrentDepth = -1;
      let bestValCurrentDepth = -Infinity;

      this.orderMoves(this.movesBuffer, moveCount, player, bestMove);

      for (let i = 0; i < moveCount; i++) {
        const color = this.moveOrderBuffer[i];
        const mInfo = this.board.makeMove(player, color);
        const val = this.alphaBeta(currentDepth - 1, -Infinity, Infinity, false, player);
        this.board.unmakeMove(
          player,
          mInfo.oldColor,
          mInfo.startUndoPtr,
          mInfo.newlyCapturedCount
        );

        if (this.timeOut || val === null) break;

        if (val > bestValCurrentDepth) {
          bestValCurrentDepth = val;
          bestMoveCurrentDepth = color;
        }
      }

      if (this.timeOut || bestMoveCurrentDepth < 0) break;

      bestMove = bestMoveCurrentDepth;
      bestVal = bestValCurrentDepth;
      reachedDepth = currentDepth;

      if (bestVal > WIN_SCORE - 1000) break;
    }

    return { bestMove, depthReached: reachedDepth, nodes: this.nodeCount };
  }
}
