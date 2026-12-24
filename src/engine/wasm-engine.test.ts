// The engine as the app runs it: the Rust engine compiled to WebAssembly
// (pnpm build:wasm), driven through wasm-engine.ts, with helper threads
// in worker_threads. The search itself is tested in Rust (cargo test).

import { describe, it, expect } from 'vitest';
import { TARGET_WIN, generateGrid, createGame, applyMove, legalMoves, previewGain, type GameState } from './board.ts';
import { createEngine } from './spawn-node.ts';
import { MATE, describeScore } from './score.ts';
import type { ThinkOptions, ThinkResult } from './wasm-engine.ts';
import { rng } from './rng.ts';

/** A mostly greedy random game on board.ts, yielding the state before each move. */
function* randomGame(seed: number) {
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

/** The search's result; null only if the game is over. */
async function thinkOrNull(state: GameState, threads: number, opts: ThinkOptions, build: { threaded?: boolean } = {}) {
  const engine = createEngine(state.grid, threads, build);
  try {
    engine.setPosition(state);
    return await engine.think(opts);
  } finally {
    engine.close();
  }
}

function found(r: ThinkResult | null): ThinkResult {
  if (!r) throw new Error('the search returned nothing');
  return r;
}

const think = async (...args: Parameters<typeof thinkOrNull>) => found(await thinkOrNull(...args));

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
    const depths: number[] = [];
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
        const r = found(await engine.think({ timeMs: 60 }));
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
    const [{ s }] = [...randomGame(8)]; // one state, played to the end
    expect(s.result).not.toBe(null);
    expect(await thinkOrNull(s, 1, {})).toBe(null);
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

  it('ends every search on the player asked for, on one thread and on four', async () => {
    const s = createGame(generateGrid('random', rng(18)));
    for (const toMove of [1, 2] as const) {
      for (const threads of [1, 4]) {
        const r = await think({ ...s, toMove }, threads, { timeMs: null, maxDepth: 5, endOn: 1 });
        expect([r.depth, r.plies]).toEqual([5, toMove === 1 ? 10 : 11]);
      }
    }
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
    for (const [threads, threaded] of [[1, false], [1, true], [4, true]] as const) {
      // 2^22 entries (48 MB) fit; 2^26 (768 MB) is over the 512 MB memory limit.
      for (const [asked, got] of [[22, 22], [26, 20]]) {
        const engine = createEngine(s.grid, threads, { threaded, ttBits: asked });
        try {
          expect(engine.ttBits).toBe(got);
          engine.setPosition(s);
          const r = found(await engine.think({ timeMs: null, maxDepth: 5, multiPv: true }));
          expect(r.lines.map((l) => l.move).sort()).toEqual(legalMoves(s));
        } finally {
          engine.close();
        }
      }
    }
  });
});
