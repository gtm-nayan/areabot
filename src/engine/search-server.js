// The engine worker's message loop: one search at a time, in the order the
// page asked for them, skipping or stopping the ones it no longer wants.
// worker.js runs it in the browser, worker-node.js in Node (tests).
//
// Page → worker:
//   { type: 'control', buffer }  a SharedArrayBuffer whose first Int32 is
//     the id of the newest search the page wants. A search with a lower id
//     is stale: skipped if it hasn't started, stopped if it is running.
//     Needs a cross-origin isolated page; without it the page has to
//     terminate the worker to stop a search.
//   { type: 'config', ttBits }  table size (2^ttBits entries) for the
//     engines created after it; sent once, before any search.
//   { type: 'search', id, grid, owner, active, toMove, timeMs, maxDepth, multiPv }
//     ids increase; grid is the board's string form (board.js).
// Worker → page:
//   { id, type: 'progress', ...result } after each depth, then
//   { id, type: 'done', ...result }, without result fields if the game is
//   over or the search was skipped; { id, type: 'error', message } on failure.

import { gridFromString } from './board.js';

/** createEngine(grid: Uint8Array, { ttBits }) → a WasmEngine (or a promise of one). */
export function serveSearches(post, onMessage, createEngine) {
  let control = null;
  let config = {};
  let engine = null;
  let engineGrid = null;
  let queue = Promise.resolve();
  const stale = (id) => control !== null && Atomics.load(control, 0) > id;

  async function search({ id, grid, owner, active, toMove, timeMs, maxDepth, multiPv }) {
    if (stale(id)) {
      post({ id, type: 'done', skipped: true });
      return;
    }
    if (engineGrid !== grid) {
      // One engine per board, so its table carries over between positions.
      engine?.close();
      engine = null;
      engine = await createEngine(gridFromString(grid), config);
      engineGrid = grid;
    }
    engine.setPosition({ owner, active, toMove });
    const result = await engine.think({
      timeMs,
      maxDepth,
      multiPv,
      cancelled: () => stale(id),
      onProgress: (info) => post({ id, type: 'progress', ...info }),
    });
    post({ id, type: 'done', ...result });
  }

  onMessage((data) => {
    if (data.type === 'control') {
      control = new Int32Array(data.buffer);
      return;
    }
    if (data.type === 'config') {
      config = { ttBits: data.ttBits };
      return;
    }
    queue = queue
      .then(() => search(data))
      .catch((e) => post({ id: data.id, type: 'error', message: e?.message ?? String(e) }));
  });
}
