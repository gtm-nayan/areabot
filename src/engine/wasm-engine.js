// The Rust engine (engine-rs), compiled to WebAssembly, behind a small JS
// interface: setPosition, isOver, think, close.
//
// Multi-threaded search (Lazy SMP + ABDADA, see engine-rs/src/lib.rs) runs
// one instance of the module per thread, each in its own worker, over one
// shared memory that holds the transposition table and stop flag. Rust
// can't start threads in WebAssembly, so this file does: the main thread
// searches in the caller's thread, helpers in workers started by `spawn`
// (see spawn-node.js for Node, worker.js for browsers). Each instance gets
// its own stack and thread-local storage carved out of the shared memory.
// When the main search ends it raises the stop flag, and the deepest
// completed result among the threads is used.
//
// Without shared memory (a page that isn't cross-origin isolated) the
// single-threaded build runs instead, on ordinary memory.

import { CELLS, P1, P2 } from './board.js';

const PAGE = 65536;
// Must match scripts/build-wasm.sh.
const INITIAL_PAGES = 256;
const MAX_PAGES = 8192;
const STACK_PAGES = 16; // 1 MiB per helper thread
// Transposition table: 2^bits entries of 12 bytes. 20 = 12 MB.
export const DEFAULT_TT_BITS = 20;
// Result block layout, see engine-rs/src/wasm.rs.
const MAX_PV = 64;
const MAX_LINES = 3;
const LINE_LEN = 3 + MAX_PV;
const LINES_AT = 10 + MAX_PV;
const RESULT_LEN = LINES_AT + 1 + MAX_LINES * LINE_LEN;

export function createMemory(shared) {
  return new WebAssembly.Memory({ initial: INITIAL_PAGES, maximum: MAX_PAGES, shared });
}

/** Read a result block (engine-rs/src/wasm.rs) into the result object. */
export function readResult(memory, ptr) {
  const f = new Float64Array(memory.buffer, ptr, RESULT_LEN);
  if (!f[0]) return null;
  const lines = [];
  for (let i = 0; i < f[LINES_AT]; i++) {
    const b = LINES_AT + 1 + i * LINE_LEN;
    lines.push({ move: f[b], score: f[b + 1], pv: Array.from(f.subarray(b + 3, b + 3 + f[b + 2])) });
  }
  return {
    move: f[1],
    score: f[2],
    depth: f[3],
    plies: f[4],
    toMove: f[5],
    partial: f[6] === 1,
    nodes: f[7],
    ms: f[8],
    pv: Array.from(f.subarray(10, 10 + f[9])),
    lines,
  };
}

/**
 * Instantiate the module for one thread. Every thread but the first needs
 * its own stack (the first uses the module's own); every thread of the
 * shared-memory build needs its own thread-local storage, set up before any
 * Rust code runs.
 */
export function startThread(module, memory, { ownStack = false, onProgress = null, cancelled = null } = {}) {
  const env = {
    memory,
    host_now: () => performance.now(),
    host_progress: (ptr) => onProgress?.(readResult(memory, ptr)),
    host_cancelled: () => (cancelled?.() ? 1 : 0),
    host_log: (ptr, len) => console.error(`areabot engine: ${
      new TextDecoder().decode(new Uint8Array(memory.buffer, ptr, len).slice())}`),
  };
  const x = new WebAssembly.Instance(module, { env }).exports;
  if (ownStack) x.__stack_pointer.value = (memory.grow(STACK_PAGES) + STACK_PAGES) * PAGE;
  if (x.__wasm_init_tls) {
    const align = x.__tls_align.value;
    const pages = Math.ceil((x.__tls_size.value + align) / PAGE);
    const base = memory.grow(pages) * PAGE;
    x.__wasm_init_tls(Math.ceil(base / align) * align);
  }
  return x;
}

function writeOwner(memory, ptr, owner) {
  new Uint8Array(memory.buffer, ptr, CELLS).set(owner);
}

export class WasmEngine {
  /**
   * @param {WebAssembly.Module} module areabot.wasm (threads) or areabot-single.wasm
   * @param {Uint8Array} grid color index per cell
   * @param {{ threads?: number, spawn?: () => object, ttBits?: number }} opts
   *   threads > 1 needs the threaded module and `spawn`, which starts one
   *   helper worker and returns { post(msg), onMessage(cb), terminate() }
   *   (the worker runs serveHelper from helper-core.js). Throws if the
   *   table doesn't fit in memory; openEngine falls back to a smaller one.
   */
  constructor(module, grid, { threads = 1, spawn = null, ttBits = DEFAULT_TT_BITS } = {}) {
    this.ttBits = ttBits;
    const threaded = WebAssembly.Module.imports(module).some((i) => i.kind === 'memory')
      && WebAssembly.Module.exports(module).some((e) => e.name === '__wasm_init_tls');
    this.threads = threaded && spawn ? Math.max(1, threads) : 1;
    this.memory = createMemory(threaded);
    this.onProgress = null;
    this.cancelled = null;
    this.x = startThread(module, this.memory, {
      onProgress: (r) => this.onProgress?.(r),
      cancelled: () => this.cancelled?.(),
    });
    const x = this.x;
    this.gridPtr = x.areabot_alloc(CELLS);
    new Uint8Array(this.memory.buffer, this.gridPtr, CELLS).set(grid);
    this.ownerPtr = x.areabot_alloc(CELLS);

    this.helpers = [];
    this.searchId = 0;
    if (this.threads === 1) {
      this.shared = 0;
      this.main = x.engine_new(this.gridPtr, 0, 0, ttBits);
      this.ready = Promise.resolve();
      return;
    }
    this.shared = x.shared_new(ttBits);
    this.main = x.engine_new(this.gridPtr, this.shared, 0, 0);
    const readies = [];
    for (let t = 1; t < this.threads; t++) {
      const handle = spawn();
      const helper = { handle, resolve: null };
      readies.push(new Promise((resolve) => { helper.ready = resolve; }));
      handle.onMessage((msg) => {
        if (msg.type === 'ready') helper.ready();
        else if (msg.type === 'done' && msg.id === this.searchId && helper.resolve) {
          const resolve = helper.resolve;
          helper.resolve = null;
          resolve(msg.result);
        }
      });
      handle.post({ type: 'init', module, memory: this.memory, gridPtr: this.gridPtr, shared: this.shared });
      this.helpers.push(helper);
    }
    // Helpers take a moment to start; searches wait for them.
    this.ready = Promise.all(readies);
  }

  /** state: { owner: per-cell 0/1/2, active: { 1: color, 2: color }, toMove } */
  setPosition(state) {
    writeOwner(this.memory, this.ownerPtr, state.owner);
    this.x.engine_set_position(this.main, this.ownerPtr, state.active[P1], state.active[P2], state.toMove);
    this.position = {
      owner: Uint8Array.from(state.owner),
      active: { [P1]: state.active[P1], [P2]: state.active[P2] },
      toMove: state.toMove,
    };
  }

  isOver() {
    return this.x.engine_is_over(this.main) === 1;
  }

  /**
   * Iterative-deepening search for up to timeMs (null: no limit) and
   * maxDepth full turns. Resolves to { move, score, depth, plies, pv,
   * lines, nodes, ms, toMove, partial, threads }, or null if the game is
   * over; onProgress gets the same after each completed depth (main
   * thread). With several threads `nodes` counts all of them.
   *
   * multiPv: score every legal move exactly; `lines` then holds each
   * move's { move, score, pv }, best first (otherwise it is empty).
   * cancelled: polled during the search (every 1024 nodes); once it
   * returns true the search stops and resolves with its last complete depth.
   */
  async think({ timeMs = 1000, maxDepth = 63, onProgress = null, multiPv = false, cancelled = null } = {}) {
    if (this.isOver()) return null;
    await this.ready;
    const time = timeMs ?? -1;
    const run = () => {
      this.onProgress = onProgress && ((r) => onProgress({ ...r, threads: this.threads }));
      this.cancelled = cancelled;
      const r = readResult(this.memory, this.x.engine_think(this.main, time, maxDepth, onProgress ? 1 : 0, multiPv ? 1 : 0));
      this.onProgress = null;
      this.cancelled = null;
      return r;
    };
    if (this.threads === 1) return { ...run(), threads: 1 };

    const id = ++this.searchId;
    this.x.shared_set_stop(this.shared, 0);
    const waits = this.helpers.map((helper) => new Promise((resolve) => { helper.resolve = resolve; }));
    for (const { handle } of this.helpers) {
      handle.post({ type: 'search', id, position: this.position, timeMs: time, maxDepth, multiPv });
    }
    // The main search runs synchronously here, the helpers in their workers.
    const main = run();
    this.x.shared_set_stop(this.shared, 1);
    const others = await Promise.all(waits);

    let best = main;
    let nodes = main.nodes;
    for (const r of others) {
      if (!r) continue;
      nodes += r.nodes;
      if (r.depth > best.depth && !r.partial) best = r;
    }
    return { ...best, nodes, ms: main.ms, threads: this.threads, mainDepth: main.depth };
  }

  close() {
    for (const { handle } of this.helpers) handle.terminate();
    this.helpers = [];
  }
}

/**
 * A WasmEngine, falling back to the default table size when a bigger one
 * doesn't fit (a phone may refuse a 192 MB allocation; the module then
 * traps). The failed attempt's memory and instance are dropped, so the
 * fallback starts clean. engine.ttBits says which size it got.
 */
export function openEngine(module, grid, opts = {}) {
  try {
    return new WasmEngine(module, grid, opts);
  } catch (e) {
    if (!(opts.ttBits > DEFAULT_TT_BITS)) throw e;
    return new WasmEngine(module, grid, { ...opts, ttBits: DEFAULT_TT_BITS });
  }
}
