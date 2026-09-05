import { getGameResult } from './game-result.js';

export const DEFAULT_MAX_DEPTH = 16;
export const MAX_DEPTH = DEFAULT_MAX_DEPTH;
const WIN_SCORE = 100000;
const LOSE_SCORE = -100000;
const MATE_BAND = 64;

function isWinScore(score) {
  return score >= WIN_SCORE - MATE_BAND;
}

function isLossScore(score) {
  return score <= LOSE_SCORE + MATE_BAND;
}

function packWin(matePlies, captures, oppDenied) {
  return WIN_SCORE - matePlies + captures * 0.01 + oppDenied * 0.006;
}

function packLoss(matePlies, captures, oppDenied) {
  return LOSE_SCORE + matePlies + captures * 0.01 + oppDenied * 0.006;
}

function bumpMateDistance(score) {
  if (isWinScore(score)) return score - 1;
  if (isLossScore(score)) return score + 1;
  return score;
}

function displayScore(value) {
  if (isWinScore(value)) return WIN_SCORE;
  if (isLossScore(value)) return LOSE_SCORE;
  return value;
}

function matePliesFromScore(value) {
  if (isWinScore(value)) return Math.max(1, Math.ceil(WIN_SCORE - value));
  if (isLossScore(value)) return Math.max(1, Math.ceil(value - LOSE_SCORE));
  return null;
}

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

  evaluatePosition(rootPlayer) {
    const result = getGameResult(this.board);
    if (result?.status === 'win') {
      return result.winner === rootPlayer ? packWin(0, 0, 0) : packLoss(0, 0, 0);
    }
    if (result?.status === 'draw') return 0;

    const myCount = rootPlayer === 1 ? this.board.p1Count : this.board.p2Count;
    const oppCount = rootPlayer === 1 ? this.board.p2Count : this.board.p1Count;
    return (myCount - oppCount) * 10;
  }

  terminalScore(rootPlayer, captures, oppDenied) {
    const result = getGameResult(this.board);
    if (result?.status === 'win') {
      return result.winner === rootPlayer
        ? packWin(0, captures, oppDenied)
        : packLoss(0, captures, oppDenied);
    }
    return null;
  }

  scoreAfterMove(playerToMove, rootPlayer, depth, captures, oppDenied, alpha, beta, nodes) {
    const terminal = this.terminalScore(rootPlayer, captures, oppDenied);
    if (terminal !== null) return terminal;
    if (depth <= 1) return this.evaluatePosition(rootPlayer);
    return this.search(3 - playerToMove, rootPlayer, depth - 1, alpha, beta, nodes);
  }

  search(playerToMove, rootPlayer, depth, alpha, beta, nodes) {
    const result = getGameResult(this.board);
    if (result?.status === 'win') {
      return result.winner === rootPlayer ? packWin(0, 0, 0) : packLoss(0, 0, 0);
    }
    if (result?.status === 'draw') return 0;
    if (depth === 0) return this.evaluatePosition(rootPlayer);

    const moves = new Int8Array(3);
    const moveCount = this.board.getValidMoves(moves);
    if (moveCount === 0) return this.evaluatePosition(rootPlayer);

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
        const rawValue = this.scoreAfterMove(
          playerToMove,
          rootPlayer,
          depth,
          captures,
          oppDenied,
          alpha,
          beta,
          nodes
        );
        this.board.unmakeMove(playerToMove, mInfo.oldColor, mInfo.startUndoPtr, captures);

        let value = bumpMateDistance(rawValue);
        value = clampHorizonValue(value, lossBound, true);
        best = Math.max(best, value);
        if (isLossScore(value)) {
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
      const rawValue = this.scoreAfterMove(
        playerToMove,
        rootPlayer,
        depth,
        captures,
        oppDenied,
        alpha,
        beta,
        nodes
      );
      this.board.unmakeMove(playerToMove, mInfo.oldColor, mInfo.startUndoPtr, captures);

      let value = bumpMateDistance(rawValue);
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

  evaluateRootMove(player, color, depth = DEFAULT_MAX_DEPTH) {
    const oppDenied = this.getOppDenied(player, color);
    const mInfo = this.board.makeMove(player, color);
    const captures = mInfo.newlyCapturedCount;
    const nodes = { count: 0 };

    const value = this.scoreAfterMove(
      player,
      player,
      depth,
      captures,
      oppDenied,
      LOSE_SCORE,
      WIN_SCORE + 1080,
      nodes
    );

    this.board.unmakeMove(player, mInfo.oldColor, mInfo.startUndoPtr, captures);

    return {
      color,
      value,
      score: displayScore(value),
      matePlies: matePliesFromScore(value),
      captures,
      oppDenied,
      nodes: nodes.count,
    };
  }

  getBestMove(player, depth = DEFAULT_MAX_DEPTH) {
    const colors = this.getValidMoveColors();

    if (colors.length === 0) {
      return { bestMove: -1, captures: 0, oppDenied: 0, depth, nodes: 0, evaluations: [] };
    }

    const evaluations = colors.map((color) => this.evaluateRootMove(player, color, depth));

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
