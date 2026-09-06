import { describe, expect, it } from 'vitest';
import {
  LOSE_MATE_BASE,
  MAX_EVAL,
  MAX_MATE_PLY,
  MATE_PLY_SHIFT,
  MATE_TIEBREAK_MASK,
  WIN_MATE_BASE,
  displayScore,
  isLossScore,
  isWinScore,
  matePliesFromScore,
  packEval,
  packLoss,
  packWin,
  totalMatePlyFromScore,
} from './score-encoding.js';

describe('score-encoding', () => {
  it('keeps heuristic scores outside mate bands', () => {
    expect(Math.abs(packEval(MAX_EVAL))).toBeLessThan(Math.abs(LOSE_MATE_BASE));
    expect(Math.abs(packEval(-MAX_EVAL))).toBeLessThan(Math.abs(LOSE_MATE_BASE));
    expect(isWinScore(packEval(MAX_EVAL))).toBe(false);
    expect(isLossScore(packEval(-MAX_EVAL))).toBe(false);
  });

  it('orders faster wins above slower wins', () => {
    expect(packWin(10, 0, 0)).toBeGreaterThan(packWin(20, 0, 0));
  });

  it('orders slower losses above faster losses', () => {
    expect(packLoss(20, 0, 0)).toBeGreaterThan(packLoss(10, 0, 0));
  });

  it('uses tiebreak bits only within the same mate ply', () => {
    const base = packWin(12, 0, 0);
    const better = packWin(12, 3, 2);
    expect(better).toBeGreaterThan(base);
    expect(totalMatePlyFromScore(base)).toBe(12);
    expect(totalMatePlyFromScore(better)).toBe(12);
  });

  it('round-trips absolute mate ply for wins and losses', () => {
    for (const totalMatePly of [1, 42, MAX_MATE_PLY]) {
      expect(totalMatePlyFromScore(packWin(totalMatePly, 1, 1))).toBe(totalMatePly);
      expect(totalMatePlyFromScore(packLoss(totalMatePly, 1, 1))).toBe(totalMatePly);
    }
  });

  it('derives remaining plies from current game ply', () => {
    const score = packWin(47, 0, 0);
    expect(matePliesFromScore(score, 42)).toBe(5);
    expect(matePliesFromScore(score, 47)).toBe(1);
  });

  it('normalizes display scores to mate bases', () => {
    expect(displayScore(packWin(9, 4, 2))).toBe(WIN_MATE_BASE);
    expect(displayScore(packLoss(9, 4, 2))).toBe(LOSE_MATE_BASE);
    expect(displayScore(packEval(120))).toBe(120);
  });

  it('stores mate distance in shifted bits', () => {
    const totalMatePly = 33;
    const score = packWin(totalMatePly, 0, 0);
    expect((WIN_MATE_BASE - score) >> MATE_PLY_SHIFT).toBe(totalMatePly);
    expect((WIN_MATE_BASE - score) & MATE_TIEBREAK_MASK).toBe(MATE_TIEBREAK_MASK);
  });
});
