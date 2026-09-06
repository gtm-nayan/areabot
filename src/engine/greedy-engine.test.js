import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { replayRecord } from './game-record.js';
import { GreedyEngine } from './greedy-engine.js';
import { LOSE_MATE_BASE, WIN_MATE_BASE, isLossScore, isWinScore } from './score-encoding.js';

const testCasesDir = join(dirname(fileURLToPath(import.meta.url)), '../../test-cases');

function loadCase(name) {
  const record = JSON.parse(readFileSync(join(testCasesDir, name), 'utf8'));
  const { board, currentPlayer } = replayRecord(record);
  return { record, board, currentPlayer, gamePly: record.moves.length };
}

function searchCase(name, depth = 16) {
  const { board, currentPlayer, gamePly } = loadCase(name);
  const engine = new GreedyEngine(board);
  return engine.getBestMove(currentPlayer, depth, gamePly);
}

describe('GreedyEngine', () => {
  it('prefers a refuting eval over a spurious forced loss (flip.json)', () => {
    const result = searchCase('flip.json');

    expect(result.bestMove).toBe(1);

    const chosen = result.evaluations.find((evaluation) => evaluation.color === 1);
    expect(chosen?.score).toBeGreaterThan(LOSE_MATE_BASE);
    expect(chosen?.matePlies).toBeNull();
  });

  it('reports mate distances relative to the current game ply', () => {
    const { record } = loadCase('flip.json');
    const result = searchCase('flip.json');
    const lossLine = result.evaluations.find((evaluation) => evaluation.color === 0);

    expect(lossLine?.score).toBeLessThanOrEqual(LOSE_MATE_BASE);
    expect(lossLine?.matePlies).toBeGreaterThan(0);
    expect(lossLine?.matePlies).toBeLessThanOrEqual(record.moves.length + 16);
  });

  it('finds immediate losses on close-off positions', () => {
    const result = searchCase('close-off.json');

    for (const evaluation of result.evaluations) {
      expect(isLossScore(evaluation.score) || evaluation.score <= LOSE_MATE_BASE).toBe(true);
      expect(evaluation.matePlies).toBe(1);
    }
  });

  it('chooses the slowest loss among forced-loss moves (slower-win.json)', () => {
    const result = searchCase('slower-win.json');
    const losses = result.evaluations.filter((evaluation) => isLossScore(evaluation.score));

    expect(losses.length).toBeGreaterThan(0);
    expect(result.bestMove).toBe(0);

    const bestLoss = result.evaluations.find((evaluation) => evaluation.color === result.bestMove);
    const alternative = result.evaluations.find((evaluation) => evaluation.color === 1);
    expect(bestLoss?.matePlies).toBeGreaterThan(alternative?.matePlies ?? 0);
  });

  it('returns only eval or mate display scores', () => {
    const result = searchCase('slower-win.json');

    for (const evaluation of result.evaluations) {
      const isMate = isWinScore(evaluation.score) || isLossScore(evaluation.score);
      if (isMate) {
        expect([WIN_MATE_BASE, LOSE_MATE_BASE]).toContain(evaluation.score);
      } else {
        expect(Math.abs(evaluation.score)).toBeLessThanOrEqual(LOSE_MATE_BASE);
      }
    }
  });

  it('reports forced win distance correctly after blue (wrong-win-score.json)', () => {
    const { board, currentPlayer, gamePly, record } = loadCase('wrong-win-score.json');
    const result = new GreedyEngine(board).getBestMove(currentPlayer, 17, gamePly);

    const blue = result.evaluations.find((evaluation) => evaluation.color === 0);
    expect(blue?.score).toBeGreaterThanOrEqual(WIN_MATE_BASE);
    expect(blue?.matePlies).toBe(3);

    const { board: afterBlueBoard } = replayRecord(record);
    afterBlueBoard.makeMoveSimple(2, 0);
    const p1Result = new GreedyEngine(afterBlueBoard).getBestMove(1, 17, gamePly + 1);
    for (const evaluation of p1Result.evaluations) {
      expect(evaluation.matePlies).toBe(2);
    }
  });
});
