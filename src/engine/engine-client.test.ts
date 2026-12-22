// The page's engine client against the real engine worker loop
// (search-server.ts), run in a Node worker thread.

import { describe, it, expect, afterEach } from 'vitest';
import { Worker } from 'node:worker_threads';
import { generateGrid, createGame, applyMove, legalMoves, previewGain, gridToString, type GameState } from './board.ts';
import { EngineClient } from './engine-client.ts';
import type { SearchRequest } from './search-server.ts';
import { rng } from './rng.ts';
import { handleOf } from './worker-handle.ts';

let spawned = 0;
function client(threads: number, canShare = true) {
  return new EngineClient(() => {
    spawned++;
    return handleOf(new Worker(new URL('./worker-node.ts', import.meta.url), { workerData: { threads } }));
  }, canShare);
}

const request = (s: GameState, extra: Pick<SearchRequest, 'timeMs' | 'maxDepth' | 'multiPv'>): SearchRequest => ({
  grid: gridToString(s.grid), owner: s.owner, active: s.active, toMove: s.toMove, ...extra,
});

let open: EngineClient[] = [];
afterEach(() => {
  open.forEach((c) => c.close());
  open = [];
});

describe('engine client', () => {
  for (const threads of [1, 4]) {
    it(`stops an unlimited search when a new one starts, keeping the worker (${threads} thread${threads > 1 ? 's' : ''})`, async () => {
      const c = client(threads);
      open.push(c);
      const before = spawned;
      const s = createGame(generateGrid('random', rng(3)));
      const first = c.search(request(s, { timeMs: null, maxDepth: 63 }));
      await new Promise((r) => setTimeout(r, 400));
      const next = structuredClone(s);
      applyMove(next, legalMoves(next)[0]);
      const t = performance.now();
      const second = c.search(request(next, { timeMs: 200, maxDepth: 63, multiPv: true }));
      expect(await first).toBe(null);
      const r = await second;
      expect(performance.now() - t).toBeLessThan(1500);
      expect(legalMoves(next)).toContain(r?.move);
      expect(r?.lines).toHaveLength(3);
      expect(r?.threads).toBe(threads);
      expect(spawned - before).toBe(1); // one worker throughout
    });
  }

  it('skips searches superseded before they start', async () => {
    const c = client(1);
    open.push(c);
    const s = createGame(generateGrid('random', rng(4)));
    const progress: number[] = [];
    const stale = [];
    for (let i = 0; i < 5; i++) stale.push(c.search(request(s, { timeMs: null, maxDepth: 63 }), () => progress.push(i)));
    const t = performance.now();
    const r = await c.search(request(s, { timeMs: 150, maxDepth: 63 }));
    expect(await Promise.all(stale)).toEqual([null, null, null, null, null]);
    expect(progress).toEqual([]);
    expect(performance.now() - t).toBeLessThan(2000);
    expect(legalMoves(s)).toContain(r?.move);
  });

  it('cancels by replacing the worker when memory cannot be shared', async () => {
    const c = client(1, false);
    open.push(c);
    const before = spawned;
    const s = createGame(generateGrid('random', rng(5)));
    const first = c.search(request(s, { timeMs: null, maxDepth: 63 }));
    await new Promise((r) => setTimeout(r, 200));
    c.cancel();
    expect(await first).toBe(null);
    const r = await c.search(request(s, { timeMs: 100, maxDepth: 63 }));
    expect(legalMoves(s)).toContain(r?.move);
    expect(spawned - before).toBe(2);
  });

  it('resolves to null for a finished game', async () => {
    const c = client(1);
    open.push(c);
    const s = createGame(generateGrid('random', rng(6)));
    for (let i = 0; i < 500 && !s.result; i++) {
      applyMove(s, legalMoves(s).reduce((a, b) => (previewGain(s, b) > previewGain(s, a) ? b : a)));
    }
    expect(s.result).not.toBe(null);
    expect(await c.search(request(s, { timeMs: 100, maxDepth: 63 }))).toBe(null);
  });
});
