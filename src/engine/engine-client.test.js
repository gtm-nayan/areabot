// The page's engine client against the real engine worker loop
// (search-server.js), run in a Node worker thread.

import { describe, it, expect, afterEach } from 'vitest';
import { Worker } from 'node:worker_threads';
import { generateGrid, createGame, applyMove, legalMoves, previewGain, gridToString } from './board.js';
import { EngineClient } from './engine-client.js';

function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let spawned = 0;
function client(threads, canShare = true) {
  return new EngineClient(() => {
    spawned++;
    const worker = new Worker(new URL('./worker-node.js', import.meta.url), { workerData: { threads } });
    return {
      post: (msg) => worker.postMessage(msg),
      onMessage: (cb) => worker.on('message', cb),
      terminate: () => worker.terminate(),
    };
  }, canShare);
}

const request = (s, extra) => ({
  grid: gridToString(s.grid), owner: s.owner, active: s.active, toMove: s.toMove, ...extra,
});

let open = [];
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
      expect(legalMoves(next)).toContain(r.move);
      expect(r.lines).toHaveLength(3);
      expect(r.threads).toBe(threads);
      expect(spawned - before).toBe(1); // one worker throughout
    });
  }

  it('skips searches superseded before they start', async () => {
    const c = client(1);
    open.push(c);
    const s = createGame(generateGrid('random', rng(4)));
    const progress = [];
    const stale = [];
    for (let i = 0; i < 5; i++) stale.push(c.search(request(s, { timeMs: null, maxDepth: 63 }), () => progress.push(i)));
    const t = performance.now();
    const r = await c.search(request(s, { timeMs: 150, maxDepth: 63 }));
    expect(await Promise.all(stale)).toEqual([null, null, null, null, null]);
    expect(progress).toEqual([]);
    expect(performance.now() - t).toBeLessThan(2000);
    expect(legalMoves(s)).toContain(r.move);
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
    expect(legalMoves(s)).toContain(r.move);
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
