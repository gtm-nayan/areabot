// The engine, in a worker, for the pages.

import { EngineClient } from '../engine/engine-client.js';
import { gridToString } from '../engine/board.js';

/**
 * ttBits: the engine's table holds 2^ttBits positions of 12 bytes (default
 * 20 = 12 MB; falls back to that if a bigger table doesn't fit in memory).
 */
export const createEngine = ({ ttBits } = {}) => new EngineClient(() => {
  const worker = new Worker(new URL('../engine/worker.js', import.meta.url), { type: 'module' });
  // Every worker the client starts (it restarts them on pages without
  // shared memory) gets the size before its first search.
  if (ttBits) worker.postMessage({ type: 'config', ttBits });
  return {
    post: (msg) => worker.postMessage(msg),
    onMessage: (cb) => { worker.onmessage = (e) => cb(e.data); },
    terminate: () => worker.terminate(),
  };
}, window.crossOriginIsolated === true);

/** A search request for `state`; `extra`: timeMs, multiPv. */
export const searchRequest = (state, extra) => ({
  grid: gridToString(state.grid), owner: state.owner, active: state.active, toMove: state.toMove, maxDepth: 63, ...extra,
});
