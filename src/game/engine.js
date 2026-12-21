// The engine, in a worker, for the pages.

import { EngineClient } from '../engine/engine-client.js';
import { gridToString } from '../engine/board.js';

export const createEngine = () => new EngineClient(() => {
  const worker = new Worker(new URL('../engine/worker.js', import.meta.url), { type: 'module' });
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
