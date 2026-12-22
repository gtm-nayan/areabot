// The page's side of the engine worker (search-server.ts): one search at a
// time; starting a new one, or cancel(), stops the one in progress.
//
// With shared memory (a cross-origin isolated page) a search is stopped
// through a shared counter the worker's search polls, so the worker and its
// transposition table survive. Without it the worker has to be terminated
// and the next search starts a fresh one.

import type { FromServer, SearchRequest, ToServer } from './search-server.ts';
import type { ThinkResult } from './wasm-engine.ts';
import type { WorkerHandle } from './worker-handle.ts';

type EngineWorker = WorkerHandle<ToServer, FromServer>;

interface CurrentSearch {
  id: number;
  onProgress?: (result: ThinkResult) => void;
  resolve: (result: ThinkResult | null) => void;
  reject: (error: Error) => void;
}

export class EngineClient {
  private readonly spawn: () => EngineWorker;
  private readonly control: Int32Array<SharedArrayBuffer> | null;
  private worker: EngineWorker | null = null;
  private id = 0;
  private current: CurrentSearch | null = null;

  /**
   * @param spawn starts an engine worker
   * @param canShare whether a SharedArrayBuffer can be sent to it
   */
  constructor(spawn: () => EngineWorker, canShare: boolean) {
    this.spawn = spawn;
    this.control = canShare ? new Int32Array(new SharedArrayBuffer(4)) : null;
  }

  /**
   * Search a position, stopping any search in progress (whose promise then
   * resolves to null). Resolves to the result, or null if the game is over
   * or the search was cancelled; onProgress gets each depth.
   */
  search(request: SearchRequest, onProgress?: (result: ThinkResult) => void): Promise<ThinkResult | null> {
    this.cancel();
    const id = ++this.id;
    this.want(id);
    return new Promise((resolve, reject) => {
      this.current = { id, onProgress, resolve, reject };
      this.ensureWorker().post({ type: 'search', id, ...request });
    });
  }

  /** Stop the search in progress, if any. */
  cancel(): void {
    const cur = this.current;
    if (!cur) return;
    this.current = null;
    if (this.control) {
      this.want(++this.id);
    } else {
      this.worker?.terminate();
      this.worker = null;
    }
    cur.resolve(null);
  }

  close(): void {
    this.cancel();
    this.worker?.terminate();
    this.worker = null;
  }

  /** Searches with lower ids are stale (see search-server.ts). */
  private want(id: number): void {
    if (this.control) Atomics.store(this.control, 0, id);
  }

  private ensureWorker(): EngineWorker {
    if (!this.worker) {
      this.worker = this.spawn();
      this.worker.onMessage((msg) => this.receive(msg));
      if (this.control) this.worker.post({ type: 'control', buffer: this.control.buffer });
    }
    return this.worker;
  }

  private receive(msg: FromServer): void {
    const cur = this.current;
    if (!cur || msg.id !== cur.id) return; // from a search since cancelled
    if (msg.type === 'progress') {
      cur.onProgress?.(msg.result);
    } else if (msg.type === 'done') {
      this.current = null;
      cur.resolve(msg.result);
    } else {
      this.current = null;
      cur.reject(new Error(msg.message));
    }
  }
}
