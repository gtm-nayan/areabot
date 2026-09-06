import { getGameResult } from './game-result.js';
import {
  LOSE_MATE_BASE,
  MAX_EVAL,
  WIN_MATE_BASE,
  displayScore,
  isLossScore,
  isWinScore,
  matePliesFromScore,
  packEval,
  packLoss,
  packWin,
} from './score-encoding.js';

export const DEFAULT_MAX_DEPTH = 16;
export const MAX_DEPTH = DEFAULT_MAX_DEPTH;
const CELL_WEIGHT = 10;

// When a proven loss exists, cap optimistic horizon scores so they cannot
// look better than the known loss. Do not clamp on the minimizer side: a
// non-mate score may refute a sibling's faster mate (see flip.json).
function clampHorizonValue(value, bound, forMaximizer) {
  if (bound === null || !forMaximizer) return value;
  if (isLossScore(bound) && !isLossScore(value)) {
    return Math.min(value, bound);
  }
  return value;
}

function moveOrderCompare(a, b) {
  if (a.wins !== b.wins) return Number(b.wins) - Number(a.wins);
  if (a.captures !== b.captures) return b.captures - a.captures;
  return b.oppDenied - a.oppDenied;
}

export class GreedyEngine {
  constructor(board) {
    this.board = board;
    this._moveOrder = Array.from({ length: 3 }, () => ({
      color: 0,
      captures: 0,
      oppDenied: 0,
      wins: false,
    }));
  }

  getOppDenied(playerToMove, color) {
    const opp = 3 - playerToMove;
    const oppOffset = opp === 1 ? 0 : 5;
    return this.board.frontierColorCounts[oppOffset + color];
  }

  orderMoves(playerToMove, moves, moveCount) {
    const order = this._moveOrder;

    for (let i = 0; i < moveCount; i++) {
      const color = moves[i];
      const oppDenied = this.getOppDenied(playerToMove, color);
      const mInfo = this.board.makeMove(playerToMove, color);
      const captures = mInfo.newlyCapturedCount;
      const result = getGameResult(this.board);
      const wins = result?.status === 'win' && result.winner === playerToMove;
      this.board.unmakeMove(playerToMove, mInfo.oldColor, mInfo.startUndoPtr, captures);

      const entry = order[i];
      entry.color = color;
      entry.captures = captures;
      entry.oppDenied = oppDenied;
      entry.wins = wins;
    }

    for (let i = 1; i < moveCount; i++) {
      const current = order[i];
      let j = i - 1;
      while (j >= 0 && moveOrderCompare(order[j], current) > 0) {
        order[j + 1] = order[j];
        j--;
      }
      order[j + 1] = current;
    }

    for (let i = 0; i < moveCount; i++) {
      moves[i] = order[i].color;
    }
  }

  evaluatePosition(rootPlayer, ply) {
    const result = getGameResult(this.board);
    if (result?.status === 'win') {
      return result.winner === rootPlayer ? packWin(ply, 0, 0) : packLoss(ply, 0, 0);
    }
    if (result?.status === 'draw') return 0;

    const myCount = rootPlayer === 1 ? this.board.p1Count : this.board.p2Count;
    const oppCount = rootPlayer === 1 ? this.board.p2Count : this.board.p1Count;
    return packEval((myCount - oppCount) * CELL_WEIGHT);
  }

  terminalScore(rootPlayer, ply, captures, oppDenied) {
    const result = getGameResult(this.board);
    if (result?.status === 'win') {
      return result.winner === rootPlayer
        ? packWin(ply, captures, oppDenied)
        : packLoss(ply, captures, oppDenied);
    }
    return null;
  }

  scoreAfterMove(playerToMove, rootPlayer, depth, ply, captures, oppDenied, alpha, beta, nodes) {
    const terminal = this.terminalScore(rootPlayer, ply, captures, oppDenied);
    if (terminal !== null) return terminal;
    if (depth <= 1) return this.evaluatePosition(rootPlayer, ply);
    return this.search(3 - playerToMove, rootPlayer, depth - 1, ply + 1, alpha, beta, nodes);
  }

  search(playerToMove, rootPlayer, depth, ply, alpha, beta, nodes) {
    const result = getGameResult(this.board);
    if (result?.status === 'win') {
      return result.winner === rootPlayer ? packWin(ply, 0, 0) : packLoss(ply, 0, 0);
    }
    if (result?.status === 'draw') return 0;
    if (depth === 0) return this.evaluatePosition(rootPlayer, ply);

    const moves = new Int8Array(3);
    const moveCount = this.board.getValidMoves(moves);
    if (moveCount === 0) return this.evaluatePosition(rootPlayer, ply);

    this.orderMoves(playerToMove, moves, moveCount);

    if (playerToMove === rootPlayer) {
      let best = -Infinity;
      let lossBound = isLossScore(beta) ? beta : null;

      for (let i = 0; i < moveCount; i++) {
        const color = moves[i];
        const oppDenied = this.getOppDenied(playerToMove, color);
        const mInfo = this.board.makeMove(playerToMove, color);
        nodes.count++;
        const captures = mInfo.newlyCapturedCount;
        const value = this.scoreAfterMove(
          playerToMove,
          rootPlayer,
          depth,
          ply + 1,
          captures,
          oppDenied,
          alpha,
          beta,
          nodes
        );
        this.board.unmakeMove(playerToMove, mInfo.oldColor, mInfo.startUndoPtr, captures);

        const clamped = clampHorizonValue(value, lossBound, true);
        best = Math.max(best, clamped);
        if (isLossScore(clamped)) {
          lossBound = best;
        }
        alpha = Math.max(alpha, best);
        if (beta <= alpha) break;
      }
      return best;
    }

    let worst = Infinity;

    for (let i = 0; i < moveCount; i++) {
      const color = moves[i];
      const oppDenied = this.getOppDenied(playerToMove, color);
      const mInfo = this.board.makeMove(playerToMove, color);
      nodes.count++;
      const captures = mInfo.newlyCapturedCount;
      const value = this.scoreAfterMove(
        playerToMove,
        rootPlayer,
        depth,
        ply + 1,
        captures,
        oppDenied,
        alpha,
        beta,
        nodes
      );
      this.board.unmakeMove(playerToMove, mInfo.oldColor, mInfo.startUndoPtr, captures);

      worst = Math.min(worst, value);

      beta = Math.min(beta, worst);
      if (beta <= alpha) break;
    }
    return worst;
  }

  getValidMoveColors() {
    const moves = new Int8Array(3);
    const moveCount = this.board.getValidMoves(moves);
    return Array.from(moves.subarray(0, moveCount));
  }

  evaluateRootMove(player, color, depth = DEFAULT_MAX_DEPTH, gamePly = 0) {
    const oppDenied = this.getOppDenied(player, color);
    const mInfo = this.board.makeMove(player, color);
    const captures = mInfo.newlyCapturedCount;
    const nodes = { count: 0 };
    const ply = gamePly + 1;

    const value = this.scoreAfterMove(
      player,
      player,
      depth,
      ply,
      captures,
      oppDenied,
      LOSE_MATE_BASE - MAX_EVAL,
      WIN_MATE_BASE + MAX_EVAL,
      nodes
    );

    this.board.unmakeMove(player, mInfo.oldColor, mInfo.startUndoPtr, captures);

    return {
      color,
      value,
      score: displayScore(value),
      matePlies: matePliesFromScore(value, gamePly),
      captures,
      oppDenied,
      nodes: nodes.count,
    };
  }

  getBestMove(player, depth = DEFAULT_MAX_DEPTH, gamePly = 0) {
    const colors = this.getValidMoveColors();

    if (colors.length === 0) {
      return { bestMove: -1, captures: 0, oppDenied: 0, depth, nodes: 0, evaluations: [] };
    }

    const evaluations = colors.map((color) => this.evaluateRootMove(player, color, depth, gamePly));

    let best = evaluations[0];
    for (const evaluation of evaluations) {
      if (evaluation.value > best.value) best = evaluation;
    }

    return {
      bestMove: best.color,
      captures: best.captures,
      oppDenied: best.oppDenied,
      depth,
      nodes: evaluations.reduce((sum, evaluation) => sum + evaluation.nodes, 0),
      evaluations: evaluations.map(({ color, score, matePlies, captures, oppDenied }) => ({
        color,
        score,
        matePlies,
        captures,
        oppDenied,
      })),
    };
  }
}
