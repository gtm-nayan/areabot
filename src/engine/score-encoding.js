import { TOTAL_CELLS } from './config.js';

// Signed int32 score layout:
//   Mate win:  WIN_MATE_BASE - (totalMatePly << MATE_PLY_SHIFT) - tiebreak
//   Mate loss: LOSE_MATE_BASE + (totalMatePly << MATE_PLY_SHIFT) + tiebreak
//   Eval:      small integer heuristic, disjoint from mate bands
//
// totalMatePly is the absolute half-move number when the game ends, not plies
// remaining from the current node. Mate scores propagate unchanged up the tree.
//
// Low MATE_PLY_SHIFT bits are tiebreakers within the same mate distance.

export const MATE_PLY_SHIFT = 12;
export const MATE_PLY_STEP = 1 << MATE_PLY_SHIFT;
export const MATE_TIEBREAK_MASK = MATE_PLY_STEP - 1;
export const MAX_MATE_PLY = TOTAL_CELLS;

const CELL_WEIGHT = 10;
export const MAX_EVAL = TOTAL_CELLS * CELL_WEIGHT * 2;

export const WIN_MATE_BASE = 5_000_000;
export const LOSE_MATE_BASE = -WIN_MATE_BASE;

const WIN_MATE_FLOOR = WIN_MATE_BASE - (MAX_MATE_PLY << MATE_PLY_SHIFT) - MATE_TIEBREAK_MASK;
const LOSS_MATE_CEIL = LOSE_MATE_BASE + (MAX_MATE_PLY << MATE_PLY_SHIFT) + MATE_TIEBREAK_MASK;

function mateTiebreak(captures, oppDenied) {
  return Math.min(MATE_TIEBREAK_MASK, captures + oppDenied);
}

export function packWin(totalMatePly, captures, oppDenied) {
  const tiebreak = mateTiebreak(captures, oppDenied);
  return WIN_MATE_BASE - (totalMatePly << MATE_PLY_SHIFT) - (MATE_TIEBREAK_MASK - tiebreak);
}

export function packLoss(totalMatePly, captures, oppDenied) {
  const tiebreak = mateTiebreak(captures, oppDenied);
  return LOSE_MATE_BASE + (totalMatePly << MATE_PLY_SHIFT) + tiebreak;
}

export function packEval(heuristic) {
  return Math.max(-MAX_EVAL, Math.min(MAX_EVAL, heuristic | 0));
}

export function isWinScore(score) {
  return score >= WIN_MATE_FLOOR;
}

export function isLossScore(score) {
  return score <= LOSS_MATE_CEIL;
}

export function displayScore(value) {
  if (isWinScore(value)) return WIN_MATE_BASE;
  if (isLossScore(value)) return LOSE_MATE_BASE;
  return value;
}

export function totalMatePlyFromScore(value) {
  if (isWinScore(value)) {
    return (WIN_MATE_BASE - value) >> MATE_PLY_SHIFT;
  }
  if (isLossScore(value)) {
    return (value - LOSE_MATE_BASE) >> MATE_PLY_SHIFT;
  }
  return null;
}

export function matePliesFromScore(value, currentPly = 0) {
  const totalMatePly = totalMatePlyFromScore(value);
  if (totalMatePly === null) return null;
  return Math.max(1, totalMatePly - currentPly);
}
