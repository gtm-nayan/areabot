// The engine as the app runs it: the Rust engine compiled to WebAssembly
// (pnpm build:wasm), driven through wasm-engine.js, with helper threads
// in worker_threads. The search itself is tested in Rust (cargo test).

import { describe, it, expect } from 'vitest';
import { TARGET_WIN, generateGrid, createGame, applyMove, legalMoves, previewGain } from './board.js';
import { createEngine } from './spawn-node.js';
import { MATE, describeScore } from './score.js';

function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A mostly greedy random game on board.js, yielding the state before each move. */
function* randomGame(seed) {
  const r = rng(seed);
  const s = createGame(generateGrid('random', r));
  while (!s.result) {
    const moves = legalMoves(s);
    const best = moves.reduce((a, b) => (previewGain(s, b) > previewGain(s, a) ? b : a));
    const m = r() < 0.7 ? best : moves[Math.floor(r() * 3)];
    yield { s, m };
    applyMove(s, m);
  }
}

async function think(state, threads, opts, build = {}) {
  const engine = createEngine(state.grid, threads, build);
  try {
    engine.setPosition(state);
    return await engine.think(opts);
  } finally {
    engine.close();
  }
}

describe('WebAssembly engine', () => {
  it('gives the same search from both builds on one thread', async () => {
    let checked = 0;
    for (const { s } of randomGame(31)) {
      if (checked++ % 7) continue;
      const { ms: _a, ...a } = await think(s, 1, { timeMs: null, maxDepth: 5 });
      const { ms: _b, ...b } = await think(s, 1, { timeMs: null, maxDepth: 5 }, { threaded: false });
      expect(b).toEqual(a);
      expect(legalMoves(s)).toContain(a.move);
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('returns a legal move within the time budget, reporting each depth', async () => {
    const s = createGame(generateGrid('random', rng(12)));
    const depths = [];
    const t = performance.now();
    const r = await think(s, 1, { timeMs: 300, onProgress: (p) => depths.push(p.depth) });
    expect(performance.now() - t).toBeLessThan(1000);
    expect(legalMoves(s)).toContain(r.move);
    expect(r.depth).toBeGreaterThan(3);
    expect(r.plies).toBe(2 * r.depth);
    expect(r.pv[0]).toBe(r.move);
    expect(depths).toEqual(Array.from({ length: r.depth }, (_, i) => i + 1));
  });

  it('finds an immediate win, on one thread and on four', async () => {
    for (const { s } of randomGame(11)) {
      const winning = legalMoves(s).filter((c) => s.counts[s.toMove] + previewGain(s, c) >= TARGET_WIN);
      if (!winning.length) continue;
      for (const threads of [1, 4]) {
        const r = await think(s, threads, { timeMs: 200 });
        expect(winning).toContain(r.move);
        expect(r.score).toBe(MATE - 1);
        expect(describeScore(r.score, s.toMove).text).toBe(`P${s.toMove} wins next turn`);
      }
      return;
    }
    throw new Error('no position with a winning move');
  });

  it('plays a game on four threads, stopping the helpers with each search', async () => {
    const s = createGame(generateGrid('random', rng(5)));
    const engine = createEngine(s.grid, 4);
    try {
      for (let ply = 0; ply < 16 && !s.result; ply++) {
        engine.setPosition(s);
        const t = performance.now();
        const r = await engine.think({ timeMs: 60 });
        expect(performance.now() - t).toBeLessThan(500);
        expect(r.threads).toBe(4);
        expect(legalMoves(s)).toContain(r.move);
        applyMove(s, r.move);
      }
    } finally {
      engine.close();
    }
  });

  it('returns null once the game is over', async () => {
    let s = null;
    for (const step of randomGame(8)) s = step.s; // one state, played to the end
    expect(s.result).not.toBe(null);
    expect(await think(s, 1, {})).toBe(null);
  });

  it('scores every legal move with multiPv, best first, on one thread and on four', async () => {
    let checked = 0;
    for (const { s } of randomGame(17)) {
      if (checked++ % 9) continue;
      for (const threads of [1, 4]) {
        const r = await think(s, threads, { timeMs: null, maxDepth: 6, multiPv: true });
        expect(r.lines.map((l) => l.move).sort()).toEqual(legalMoves(s));
        expect(r.lines.map((l) => l.score)).toEqual(r.lines.map((l) => l.score).sort((a, b) => b - a));
        expect([r.move, r.score, r.pv]).toEqual([r.lines[0].move, r.lines[0].score, r.lines[0].pv]);
        for (const line of r.lines) {
          expect(line.pv[0]).toBe(line.move);
          const t = structuredClone(s);
          for (const m of line.pv) applyMove(t, m); // throws if illegal
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('stops a search without a time limit once cancelled', async () => {
    const s = createGame(generateGrid('random', rng(40)));
    for (const threads of [1, 4]) {
      const t = performance.now();
      const r = await think(s, threads, { timeMs: null, cancelled: () => performance.now() - t > 150 });
      expect(performance.now() - t).toBeLessThan(600);
      expect(legalMoves(s)).toContain(r.move);
      expect(r.depth).toBeGreaterThan(3);
    }
  });

  it('takes a bigger table, and falls back to the default when it does not fit', async () => {
    const s = createGame(generateGrid('random', rng(41)));
    for (const [threads, threaded] of [[1, false], [1, true], [4, true]]) {
      // 2^22 entries (48 MB) fit; 2^26 (768 MB) is over the 512 MB memory limit.
      for (const [asked, got] of [[22, 22], [26, 20]]) {
        const engine = createEngine(s.grid, threads, { threaded, ttBits: asked });
        try {
          expect(engine.ttBits).toBe(got);
          engine.setPosition(s);
          const r = await engine.think({ timeMs: null, maxDepth: 5, multiPv: true });
          expect(r.lines.map((l) => l.move).sort()).toEqual(legalMoves(s));
        } finally {
          engine.close();
        }
      }
    }
  });
});
