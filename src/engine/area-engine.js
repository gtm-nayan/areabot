import { TARGET_WIN, TOTAL_CELLS } from './config.js';
import { getValidMovesFromColors } from './board.js';
import { TranspositionTable, TT_EXACT, TT_LOWER, TT_UPPER } from './transposition-table.js';

const WIN_SCORE = 100000;
const ORDER_TT_BONUS = 10000;
const ORDER_CAPTURE_WEIGHT = 10;
const ORDER_DENIAL_WEIGHT = 6;
const CAPTURE_EXTEND_THRESHOLD = 20;
const MAX_QUIESCENCE_DEPTH = 6;
const QUIESCENCE_CAPTURE_THRESHOLD = 1;
const PVS_NULL_DELTA = 1.0;
const ASPIRATION_INITIAL_DELTA = 50;
const ASPIRATION_MAX_DELTA = 500;
const TERRITORY_WEIGHT = 5;
const MOBILITY_WEIGHT = 30;
const FRONTIER_WEIGHT = 4;
const SUFFOCATION_PENALTY = 80;
const SUFFOCATION_UNOWNED_MIN = 50;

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
    this.rootMoveScores = new Float32Array(5);
    this.searchPositionKey = 0;
  }

  prepareForSearch(state) {
    const positionKey = TranspositionTable.packPositionKey(state);
    if (positionKey !== this.searchPositionKey) {
      this.searchPositionKey = positionKey;
      this.tt.newGeneration();
    }
  }

  resetTranspositionTable() {
    this.searchPositionKey = 0;
    this.tt.clear();
  }

  alphaBetaAspiration(depth, prevScore, isMaximizing, rootPlayer) {
    if (depth === 0) {
      return this.alphaBeta(0, -Infinity, Infinity, isMaximizing, rootPlayer);
    }

    let delta = ASPIRATION_INITIAL_DELTA;

    while (true) {
      const alpha = prevScore - delta;
      const beta = prevScore + delta;
      const score = this.alphaBeta(depth, alpha, beta, isMaximizing, rootPlayer);

      if (this.timeOut || score === null) {
        return score;
      }

      if (score <= alpha) {
        delta *= 2;
        if (delta > ASPIRATION_MAX_DELTA) {
          return this.alphaBeta(depth, -Infinity, Infinity, isMaximizing, rootPlayer);
        }
        continue;
      }

      if (score >= beta) {
        delta *= 2;
        if (delta > ASPIRATION_MAX_DELTA) {
          return this.alphaBeta(depth, -Infinity, Infinity, isMaximizing, rootPlayer);
        }
        continue;
      }

      return score;
    }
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
    const unowned = TOTAL_CELLS - p1Count - p2Count;

    let score = (myCount - oppCount) * TERRITORY_WEIGHT;

    if (myCount >= TARGET_WIN - 30) {
      score += (myCount - TARGET_WIN) * 40.0;
    }
    if (oppCount >= TARGET_WIN - 30) {
      score -= (oppCount - TARGET_WIN) * 40.0;
    }

    const maxOppCapture = this.maxCaptureForPlayer(oppPlayer);
    const maxMyCapture = this.maxCaptureForPlayer(rootPlayer);
    score += (maxMyCapture - maxOppCapture) * MOBILITY_WEIGHT;

    let oppGainSum = 0;
    let myGainSum = 0;

    for (let c = 0; c < 5; c++) {
      if (c === p1Color || c === p2Color) continue;

      oppGainSum += frontierColorCounts[oppOffset + c];
      myGainSum += frontierColorCounts[myOffset + c];
    }

    score += (myGainSum - oppGainSum) * FRONTIER_WEIGHT;

    if (maxMyCapture === 0 && unowned > SUFFOCATION_UNOWNED_MIN) {
      score -= SUFFOCATION_PENALTY;
    }

    return score;
  }

  sortMoveBuffer(moveCount) {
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

  orderMoves(moves, moveCount, player, ttMove = -1, rootScores = null, capturesOnly = false) {
    const oppOffset = (3 - player) === 1 ? 0 : 5;
    const { frontierColorCounts } = this.board;
    const countBefore = player === 1 ? this.board.p1Count : this.board.p2Count;

    for (let i = 0; i < moveCount; i++) {
      const color = moves[i];
      let orderScore;

      if (rootScores !== null && rootScores[color] > -Infinity) {
        orderScore = rootScores[color];
        if (color === ttMove) orderScore += ORDER_TT_BONUS;
      } else {
        const denial = capturesOnly ? 0 : frontierColorCounts[oppOffset + color];
        const mInfo = this.board.makeMove(player, color);
        orderScore = mInfo.newlyCapturedCount * ORDER_CAPTURE_WEIGHT;
        if (!capturesOnly) {
          orderScore += denial * ORDER_DENIAL_WEIGHT;
        }
        if (countBefore + mInfo.newlyCapturedCount >= TARGET_WIN) {
          orderScore += WIN_SCORE;
        }
        if (color === ttMove) {
          orderScore += ORDER_TT_BONUS;
        }
        this.board.unmakeMove(
          player,
          mInfo.oldColor,
          mInfo.startUndoPtr,
          mInfo.newlyCapturedCount
        );
      }

      this.moveOrderBuffer[i] = color;
      this.moveScoreBuffer[i] = orderScore;
    }

    this.sortMoveBuffer(moveCount);
  }

  searchQuiescenceChild(alpha, beta, childIsMaximizing, rootPlayer, qdepth, nullWindow) {
    if (!nullWindow) {
      return this.quiescence(alpha, beta, childIsMaximizing, rootPlayer, qdepth);
    }

    if (childIsMaximizing) {
      let evalVal = this.quiescence(alpha, alpha + PVS_NULL_DELTA, childIsMaximizing, rootPlayer, qdepth);
      if (evalVal !== null && evalVal > alpha && evalVal < beta) {
        evalVal = this.quiescence(alpha, beta, childIsMaximizing, rootPlayer, qdepth);
      }
      return evalVal;
    }

    let evalVal = this.quiescence(beta - PVS_NULL_DELTA, beta, childIsMaximizing, rootPlayer, qdepth);
    if (evalVal !== null && evalVal < beta && evalVal > alpha) {
      evalVal = this.quiescence(alpha, beta, childIsMaximizing, rootPlayer, qdepth);
    }
    return evalVal;
  }

  searchAlphaBetaChild(childDepth, alpha, beta, childIsMaximizing, rootPlayer, nullWindow) {
    if (!nullWindow) {
      return this.alphaBeta(childDepth, alpha, beta, childIsMaximizing, rootPlayer);
    }

    if (childIsMaximizing) {
      let evalVal = this.alphaBeta(
        childDepth,
        alpha,
        alpha + PVS_NULL_DELTA,
        childIsMaximizing,
        rootPlayer
      );
      if (evalVal !== null && evalVal > alpha && evalVal < beta) {
        evalVal = this.alphaBeta(childDepth, alpha, beta, childIsMaximizing, rootPlayer);
      }
      return evalVal;
    }

    let evalVal = this.alphaBeta(
      childDepth,
      beta - PVS_NULL_DELTA,
      beta,
      childIsMaximizing,
      rootPlayer
    );
    if (evalVal !== null && evalVal < beta && evalVal > alpha) {
      evalVal = this.alphaBeta(childDepth, alpha, beta, childIsMaximizing, rootPlayer);
    }
    return evalVal;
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
    this.orderMoves(this.movesBuffer, moveCount, currentPlayer, -1, null, true);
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

        const evalVal = this.searchQuiescenceChild(
          alpha,
          beta,
          false,
          rootPlayer,
          qdepth + 1,
          i > 0
        );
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

      const evalVal = this.searchQuiescenceChild(
        alpha,
        beta,
        true,
        rootPlayer,
        qdepth + 1,
        i > 0
      );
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
        const evalVal = this.searchAlphaBetaChild(
          depth - 1 + extension,
          alpha,
          beta,
          false,
          rootPlayer,
          i > 0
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
      const evalVal = this.searchAlphaBetaChild(
        depth - 1 + extension,
        alpha,
        beta,
        true,
        rootPlayer,
        i > 0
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
    let prevScore = 0;

    for (let currentDepth = 1; currentDepth <= maxTargetDepth; currentDepth++) {
      const searchDepth = currentDepth - 1;
      const score =
        currentDepth === 1
          ? this.alphaBeta(searchDepth, -Infinity, Infinity, false, player)
          : this.alphaBetaAspiration(searchDepth, prevScore, false, player);
      if (this.timeOut || score === null) break;

      bestScore = score;
      prevScore = score;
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
    const rootColors = new Int8Array(moveCount);
    for (let i = 0; i < moveCount; i++) {
      rootColors[i] = this.movesBuffer[i];
    }

    let bestMove = rootColors[0];
    let bestVal = -Infinity;
    let reachedDepth = 0;
    this.rootMoveScores.fill(-Infinity);

    for (let currentDepth = 1; currentDepth <= maxTargetDepth; currentDepth++) {
      let bestMoveCurrentDepth = -1;
      let bestValCurrentDepth = -Infinity;
      let bestCaptureCurrentDepth = -1;
      const searchDepth = currentDepth - 1;

      const rootScores = currentDepth >= 2 ? this.rootMoveScores : null;
      this.board.getValidMoves(this.movesBuffer);
      this.orderMoves(this.movesBuffer, moveCount, player, bestMove, rootScores);
      const orderedColors = this.copyOrderedMoves(moveCount);

      for (let i = 0; i < moveCount; i++) {
        const color = orderedColors[i];
        const mInfo = this.board.makeMove(player, color);
        let val;

        if (currentDepth === 1) {
          val = this.alphaBeta(searchDepth, -Infinity, Infinity, false, player);
        } else if (i === 0) {
          val = this.alphaBetaAspiration(searchDepth, this.rootMoveScores[color], false, player);
        } else {
          val = this.alphaBeta(
            searchDepth,
            bestValCurrentDepth,
            bestValCurrentDepth + PVS_NULL_DELTA,
            false,
            player
          );
          if (val !== null && val > bestValCurrentDepth) {
            val = this.alphaBetaAspiration(searchDepth, val, false, player);
          }
        }

        this.board.unmakeMove(
          player,
          mInfo.oldColor,
          mInfo.startUndoPtr,
          mInfo.newlyCapturedCount
        );

        if (this.timeOut || val === null) break;

        this.rootMoveScores[color] = val;

        const captures = mInfo.newlyCapturedCount;
        if (
          val > bestValCurrentDepth ||
          (val === bestValCurrentDepth && captures > bestCaptureCurrentDepth)
        ) {
          bestValCurrentDepth = val;
          bestCaptureCurrentDepth = captures;
          bestMoveCurrentDepth = color;
        }
      }

      if (this.timeOut || bestMoveCurrentDepth < 0) break;

      bestMove = bestMoveCurrentDepth;
      bestVal = bestValCurrentDepth;
      reachedDepth = currentDepth;

      if (bestVal > WIN_SCORE - 1000) break;
    }

    const moveScores = [];
    for (let i = 0; i < moveCount; i++) {
      const color = rootColors[i];
      moveScores.push({
        rootMove: color,
        score: this.rootMoveScores[color],
      });
    }

    return { bestMove, depthReached: reachedDepth, nodes: this.nodeCount, moveScores };
  }
}
