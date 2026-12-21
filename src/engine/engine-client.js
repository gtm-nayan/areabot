// The page's side of the engine worker (search-server.js): one search at a
// time; starting a new one, or cancel(), stops the one in progress.
//
// With shared memory (a cross-origin isolated page) a search is stopped
// through a shared counter the worker's search polls, so the worker and its
// transposition table survive. Without it the worker has to be terminated
// and the next search starts a fresh one.

export class EngineClient {
  /**
   * @param {() => { post(msg), onMessage(cb), terminate() }} spawn starts an engine worker
   * @param {boolean} canShare whether a SharedArrayBuffer can be sent to it
   */
  constructor(spawn, canShare) {
    this.spawn = spawn;
    this.control = canShare ? new Int32Array(new SharedArrayBuffer(4)) : null;
    this.worker = null;
    this.id = 0;
    this.current = null; // { id, onProgress, resolve, reject }
  }

  get busy() {
    return this.current !== null;
  }

  /**
   * Search a position, stopping any search in progress (whose promise then
   * resolves to null). request: { grid (string form), owner, active, toMove,
   * timeMs, maxDepth, multiPv }. Resolves to the result, or null if the game
   * is over or the search was cancelled; onProgress gets each depth.
   */
  search(request, onProgress = null) {
    this.cancel();
    const id = ++this.id;
    this.want(id);
    return new Promise((resolve, reject) => {
      this.current = { id, onProgress, resolve, reject };
      this.ensureWorker().post({ type: 'search', id, ...request });
    });
  }

  /** Stop the search in progress, if any. */
  cancel() {
    const cur = this.current;
    if (!cur) return;
    this.current = null;
    if (this.control) {
      this.want(++this.id);
    } else {
      this.worker.terminate();
      this.worker = null;
    }
    cur.resolve(null);
  }

  close() {
    this.cancel();
    this.worker?.terminate();
    this.worker = null;
  }

  /** Searches with lower ids are stale (see search-server.js). */
  want(id) {
    if (this.control) Atomics.store(this.control, 0, id);
  }

  ensureWorker() {
    if (!this.worker) {
      this.worker = this.spawn();
      this.worker.onMessage((msg) => this.receive(msg));
      if (this.control) this.worker.post({ type: 'control', buffer: this.control.buffer });
    }
    return this.worker;
  }

  receive(msg) {
    const cur = this.current;
    if (!cur || msg.id !== cur.id) return; // from a search since cancelled
    if (msg.type === 'progress') {
      cur.onProgress?.(msg);
    } else if (msg.type === 'done') {
      this.current = null;
      cur.resolve(msg.move === undefined ? null : msg);
    } else if (msg.type === 'error') {
      this.current = null;
      cur.reject(new Error(msg.message));
    }
  }
}
