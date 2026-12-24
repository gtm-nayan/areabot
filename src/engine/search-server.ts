// The engine worker's message loop: one search at a time, in the order the
// page asked for them, skipping or stopping the ones it no longer wants.
// worker.ts runs it in the browser, worker-node.ts in Node (tests).

import { gridFromString, type Position } from './board.ts';
import type { ThinkOptions, ThinkResult, WasmEngine } from './wasm-engine.ts';

export type SearchLimits = Pick<ThinkOptions, 'timeMs' | 'maxDepth' | 'multiPv' | 'endOn'>;

/** A position to search, and how far. */
export interface SearchRequest extends Position, SearchLimits {
  grid: string; // the board's string form (board.ts)
}

export type ToServer =
  /**
   * A SharedArrayBuffer whose first Int32 is the id of the newest search the
   * page wants. A search with a lower id is stale: skipped if it hasn't
   * started, stopped if it is running. Needs a cross-origin isolated page;
   * without it the page has to terminate the worker to stop a search.
   */
  | { type: 'control'; buffer: SharedArrayBuffer }
  /** Table size (2^ttBits entries) for the engines created after it; sent once, before any search. */
  | { type: 'config'; ttBits?: number }
  /** Ids increase. */
  | ({ type: 'search'; id: number } & SearchRequest);

export type FromServer =
  /** After each depth. */
  | { type: 'progress'; id: number; result: ThinkResult }
  /** result is null if the game is over or the search was skipped. */
  | { type: 'done'; id: number; result: ThinkResult | null }
  | { type: 'error'; id: number; message: string };

export function serveSearches(
  post: (msg: FromServer) => void,
  onMessage: (cb: (msg: ToServer) => void) => void,
  createEngine: (grid: Uint8Array, ttBits?: number) => WasmEngine | Promise<WasmEngine>,
): void {
  let control: Int32Array | null = null;
  let ttBits: number | undefined;
  let engine: WasmEngine | null = null;
  let engineGrid: string | null = null;
  let queue = Promise.resolve();
  const stale = (id: number) => control !== null && Atomics.load(control, 0) > id;

  async function search({ id, grid, timeMs, maxDepth, multiPv, endOn, ...position }: { id: number } & SearchRequest) {
    if (stale(id)) {
      post({ id, type: 'done', result: null });
      return;
    }
    if (!engine || engineGrid !== grid) {
      // One engine per board, so its table carries over between positions.
      engine?.close();
      engine = null;
      engine = await createEngine(gridFromString(grid), ttBits);
      engineGrid = grid;
    }
    engine.setPosition(position);
    const result = await engine.think({
      timeMs,
      maxDepth,
      multiPv,
      endOn,
      cancelled: () => stale(id),
      onProgress: (result) => post({ id, type: 'progress', result }),
    });
    post({ id, type: 'done', result });
  }

  onMessage((data) => {
    if (data.type === 'control') {
      control = new Int32Array(data.buffer);
      return;
    }
    if (data.type === 'config') {
      ({ ttBits } = data);
      return;
    }
    queue = queue
      .then(() => search(data))
      .catch((e) => post({ id: data.id, type: 'error', message: e?.message ?? String(e) }));
  });
}
