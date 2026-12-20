import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import {
  CELLS, WIDTH, START, P1, P2, NONE, TARGET_WIN,
  generateGrid, createGame, legalMoves, applyMove, previewGain, gridFromString, gridToString,
} from './board.js';

// Deterministic PRNG (mulberry32).
function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const countOwned = (s, p) => s.owner.reduce((n, o) => n + (o === p), 0);

describe('generateGrid', () => {
  it('forces distinct corner colors', () => {
    for (let seed = 0; seed < 200; seed++) {
      const g = generateGrid('random', rng(seed));
      expect(g[START[P1]]).not.toBe(g[START[P2]]);
    }
  });

  it('half-rotate mirrors by 180° except P2 corner', () => {
    const g = generateGrid('half-rotate', rng(7));
    for (let i = 0; i < CELLS; i++) {
      if (i === START[P2] || i === START[P1]) continue;
      expect(g[i]).toBe(g[CELLS - 1 - i]);
    }
    expect(g[START[P1]]).not.toBe(g[START[P2]]);
  });
});

describe('createGame', () => {
  it('flood-fills each corner with its color', () => {
    const g = new Uint8Array(CELLS).fill(2);
    // P1 corner region: bottom row all blue (0); P2 corner yellow (1).
    for (let x = 0; x < WIDTH; x++) g[START[P1] + x] = 0;
    g[START[P2]] = 1;
    const s = createGame(g);
    expect(s.counts[P1]).toBe(WIDTH);
    expect(s.counts[P2]).toBe(1);
    expect(s.active).toEqual({ [P1]: 0, [P2]: 1 });
  });
});

describe('moves', () => {
  it('always offers exactly 3 legal colors', () => {
    const s = createGame(generateGrid('random', rng(1)));
    for (let k = 0; k < 40 && !s.result; k++) {
      const moves = legalMoves(s);
      expect(moves).toHaveLength(3);
      expect(moves).not.toContain(s.active[P1]);
      expect(moves).not.toContain(s.active[P2]);
      applyMove(s, moves[k % 3]);
      expect(s.active[P1]).not.toBe(s.active[P2]);
    }
  });

  it('rejects illegal moves', () => {
    const s = createGame(generateGrid('random', rng(2)));
    expect(() => applyMove(s, s.active[P1])).toThrow();
    expect(() => applyMove(s, s.active[P2])).toThrow();
  });

  it('captures chain through same-colored cells and counts stay in sync', () => {
    const s = createGame(generateGrid('random', rng(3)));
    for (let k = 0; k < 30 && !s.result; k++) {
      const c = legalMoves(s)[0];
      const predicted = previewGain(s, c);
      const mover = s.toMove;
      const before = s.counts[mover];
      expect(applyMove(s, c)).toBe(predicted);
      expect(s.counts[mover]).toBe(before + predicted);
      expect(countOwned(s, P1)).toBe(s.counts[P1]);
      expect(countOwned(s, P2)).toBe(s.counts[P2]);
    }
  });

  it('plays a full game to a result', () => {
    const r = rng(9);
    const s = createGame(generateGrid('random', r));
    let n = 0;
    while (!s.result && n++ < 5000) {
      const moves = legalMoves(s);
      // Greedy-ish random play so the game terminates.
      const best = moves.reduce((a, b) => (previewGain(s, b) > previewGain(s, a) ? b : a));
      applyMove(s, r() < 0.8 ? best : moves[Math.floor(r() * 3)]);
    }
    expect(s.result).not.toBeNull();
    if (s.result.winner) expect(s.counts[s.result.winner]).toBeGreaterThanOrEqual(TARGET_WIN);
    expect(legalMoves(s)).toEqual([]);
  });
});

describe('test-case records', () => {
  const dir = new URL('../../test-cases/', import.meta.url);
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    it(`loads and replays ${f}`, () => {
      const rec = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
      const grid = gridFromString(rec.grid);
      expect(gridToString(grid)).toBe(rec.grid);
      const s = createGame(grid);
      expect(s.owner.filter((o) => o !== NONE).length).toBe(s.counts[P1] + s.counts[P2]);
    });
  }
});
