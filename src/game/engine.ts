// The engine, in a worker, for the pages.

import { EngineClient } from '../engine/engine-client.ts';
import type { SearchLimits, SearchRequest } from '../engine/search-server.ts';
import { handleOf } from '../engine/worker-handle.ts';
import { gridToString, type GameState } from '../engine/board.ts';

/**
 * ttBits: the engine's table holds 2^ttBits positions of 12 bytes (default
 * 20 = 12 MB; falls back to that if a bigger table doesn't fit in memory).
 */
export const createEngine = (ttBits?: number): EngineClient => new EngineClient(() => {
  const worker = new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module' });
  // Every worker the client starts (it restarts them on pages without
  // shared memory) gets the size before its first search.
  if (ttBits) worker.postMessage({ type: 'config', ttBits });
  return handleOf(worker);
}, window.crossOriginIsolated === true);

export const searchRequest = ({ grid, owner, active, toMove }: GameState, limits: SearchLimits): SearchRequest => ({
  grid: gridToString(grid), owner, active, toMove, ...limits,
});
