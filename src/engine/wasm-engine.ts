// The Rust engine (engine-rs), compiled to WebAssembly, behind a small
// interface: setPosition, isOver, think, close.
//
// Multi-threaded search (Lazy SMP + ABDADA, see engine-rs/src/lib.rs) runs
// one instance of the module per thread, each in its own worker, over one
// shared memory that holds the transposition table and stop flag. Rust
// can't start threads in WebAssembly, so this file does: the main thread
// searches in the caller's thread, helpers in workers started by `spawn`
// (see spawn-node.ts for Node, worker.ts for browsers). Each instance gets
// its own stack and thread-local storage carved out of the shared memory.
// When the main search ends it raises the stop flag, and the deepest
// completed result among the threads is used.
//
// Without shared memory (a page that isn't cross-origin isolated) the
// single-threaded build runs instead, on ordinary memory.

import { CELLS, P1, P2, type Color, type Player, type Position } from './board.ts';
import type { FromHelper, ToHelper } from './helper-core.ts';
import type { WorkerHandle } from './worker-handle.ts';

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

/** One move's exact score and expected continuation (which starts with it). */
export interface Line {
  move: Color;
  score: number; // for the side to move, see score.ts
  pv: Color[];
}

/** What one thread's search found. */
export interface SearchResult extends Line {
  depth: number; // full turns
  plies: number;
  toMove: Player;
  partial: boolean;
  nodes: number;
  ms: number;
  lines: Line[]; // with multiPv: every legal move, best first
}

export interface ThinkResult extends SearchResult {
  threads: number;
  mainDepth?: number;
}

export interface ThinkOptions {
  timeMs?: number | null; // null: no limit
  maxDepth?: number; // full turns
  onProgress?: ((r: ThinkResult) => void) | null;
  /** Score every legal move exactly; `lines` then holds them (otherwise it is empty). */
  multiPv?: boolean;
  /**
   * End every search with this player to move (default: the side to move), so
   * that neighboring moves of a game share stored results. See toOwnTurn in
   * score.ts for the scores.
   */
  endOn?: Player;
  /** Polled every 1024 nodes: once true, the search stops at its last complete depth. */
  cancelled?: (() => boolean) | null;
}

/** What the module exports (engine-rs/src/wasm.rs); pointers are byte offsets into its memory. */
interface EngineExports {
  areabot_alloc(bytes: number): number;
  engine_new(grid: number, shared: number, thread: number, ttBits: number): number;
  engine_set_position(engine: number, owner: number, a1: Color, a2: Color, toMove: Player): void;
  engine_is_over(engine: number): number;
  engine_think(engine: number, timeMs: number, maxDepth: number, progress: 0 | 1, multiPv: 0 | 1, endOn: Player | 0): number;
  shared_new(ttBits: number): number;
  shared_set_stop(shared: number, stop: 0 | 1): void;
  // The threaded build only:
  __stack_pointer: WebAssembly.Global;
  __wasm_init_tls?(base: number): void;
  __tls_size: WebAssembly.Global;
  __tls_align: WebAssembly.Global;
}

/** Read a result block (engine-rs/src/wasm.rs) into the result object. */
export function readResult(memory: WebAssembly.Memory, ptr: number): SearchResult | null {
  const f = new Float64Array(memory.buffer, ptr, RESULT_LEN);
  if (!f[0]) return null;
  const lines: Line[] = [];
  for (let i = 0; i < f[LINES_AT]; i++) {
    const b = LINES_AT + 1 + i * LINE_LEN;
    lines.push({ move: f[b], score: f[b + 1], pv: Array.from(f.subarray(b + 3, b + 3 + f[b + 2])) });
  }
  return {
    move: f[1],
    score: f[2],
    depth: f[3],
    plies: f[4],
    toMove: f[5] as Player,
    partial: f[6] === 1,
    nodes: f[7],
    ms: f[8],
    pv: Array.from(f.subarray(10, 10 + f[9])),
    lines,
  };
}

interface ThreadOptions {
  ownStack?: boolean;
  onProgress?: ((r: SearchResult | null) => void) | null;
  cancelled?: (() => boolean) | null;
}

/**
 * Instantiate the module for one thread. Every thread but the first needs
 * its own stack (the first uses the module's own); every thread of the
 * shared-memory build needs its own thread-local storage, set up before any
 * Rust code runs.
 */
export function startThread(
  module: WebAssembly.Module,
  memory: WebAssembly.Memory,
  { ownStack = false, onProgress = null, cancelled = null }: ThreadOptions = {},
): EngineExports {
  const env = {
    memory,
    host_now: () => performance.now(),
    host_progress: (ptr: number) => onProgress?.(readResult(memory, ptr)),
    host_cancelled: () => (cancelled?.() ? 1 : 0),
    host_log: (ptr: number, len: number) => console.error(`areabot engine: ${
      new TextDecoder().decode(new Uint8Array(memory.buffer, ptr, len).slice())}`),
  };
  const x = new WebAssembly.Instance(module, { env }).exports as unknown as EngineExports;
  if (ownStack) x.__stack_pointer.value = (memory.grow(STACK_PAGES) + STACK_PAGES) * PAGE;
  if (x.__wasm_init_tls) {
    const align: number = x.__tls_align.value;
    const pages = Math.ceil((x.__tls_size.value + align) / PAGE);
    const base = memory.grow(pages) * PAGE;
    x.__wasm_init_tls(Math.ceil(base / align) * align);
  }
  return x;
}

export interface EngineOptions {
  threads?: number;
  /** Starts one helper worker, which runs serveHelper from helper-core.ts. */
  spawn?: (() => WorkerHandle<ToHelper, FromHelper>) | null;
  ttBits?: number;
}

interface Helper {
  handle: WorkerHandle<ToHelper, FromHelper>;
  resolve: ((r: SearchResult | null) => void) | null; // while a search waits for it
}

export class WasmEngine {
  readonly ttBits: number;
  readonly threads: number;
  private readonly memory: WebAssembly.Memory;
  private readonly x: EngineExports;
  private readonly ownerPtr: number;
  private readonly main: number;
  private readonly shared: number = 0;
  private readonly ready: Promise<unknown>;
  private helpers: Helper[] = [];
  private searchId = 0;
  private position: Position | null = null;
  private onProgress: ((r: SearchResult) => void) | null = null;
  private cancelled: (() => boolean) | null = null;

  /**
   * @param module areabot.wasm (threads) or areabot-single.wasm
   * @param grid color index per cell
   * @param opts threads > 1 needs the threaded module and `spawn`. Throws if
   *   the table doesn't fit in memory; openEngine falls back to a smaller one.
   */
  constructor(module: WebAssembly.Module, grid: Uint8Array, { threads = 1, spawn = null, ttBits = DEFAULT_TT_BITS }: EngineOptions = {}) {
    this.ttBits = ttBits;
    const threaded = WebAssembly.Module.imports(module).some((i) => i.kind === 'memory')
      && WebAssembly.Module.exports(module).some((e) => e.name === '__wasm_init_tls');
    this.threads = threaded && spawn ? Math.max(1, threads) : 1;
    this.memory = new WebAssembly.Memory({ initial: INITIAL_PAGES, maximum: MAX_PAGES, shared: threaded });
    this.x = startThread(module, this.memory, {
      onProgress: (r) => { if (r) this.onProgress?.(r); },
      cancelled: () => this.cancelled?.() ?? false,
    });
    const x = this.x;
    const gridPtr = x.areabot_alloc(CELLS);
    new Uint8Array(this.memory.buffer, gridPtr, CELLS).set(grid);
    this.ownerPtr = x.areabot_alloc(CELLS);

    if (this.threads === 1 || !spawn) {
      this.main = x.engine_new(gridPtr, 0, 0, ttBits);
      this.ready = Promise.resolve();
      return;
    }
    this.shared = x.shared_new(ttBits);
    this.main = x.engine_new(gridPtr, this.shared, 0, 0);
    const readies: Promise<void>[] = [];
    for (let t = 1; t < this.threads; t++) {
      const handle = spawn();
      const helper: Helper = { handle, resolve: null };
      readies.push(new Promise((ready) => {
        handle.onMessage((msg) => {
          if (msg.type === 'ready') ready();
          else if (msg.id === this.searchId && helper.resolve) {
            const { resolve } = helper;
            helper.resolve = null;
            resolve(msg.result);
          }
        });
      }));
      handle.post({ type: 'init', module, memory: this.memory, gridPtr, shared: this.shared });
      this.helpers.push(helper);
    }
    // Helpers take a moment to start; searches wait for them.
    this.ready = Promise.all(readies);
  }

  setPosition({ owner, active, toMove }: Position): void {
    new Uint8Array(this.memory.buffer, this.ownerPtr, CELLS).set(owner);
    this.x.engine_set_position(this.main, this.ownerPtr, active[P1], active[P2], toMove);
    this.position = {
      owner: Uint8Array.from(owner),
      active: { [P1]: active[P1], [P2]: active[P2] },
      toMove,
    };
  }

  isOver(): boolean {
    return this.x.engine_is_over(this.main) === 1;
  }

  /**
   * Iterative-deepening search for up to timeMs and maxDepth full turns.
   * Resolves to null if the game is over; onProgress gets the result so far
   * after each completed depth (main thread). With several threads `nodes`
   * counts all of them.
   */
  async think({ timeMs = 1000, maxDepth = 63, onProgress = null, multiPv = false, endOn, cancelled = null }: ThinkOptions = {}): Promise<ThinkResult | null> {
    if (this.isOver() || !this.position) return null;
    await this.ready;
    const time = timeMs ?? -1;
    const run = () => {
      this.onProgress = onProgress && ((r) => onProgress({ ...r, threads: this.threads }));
      this.cancelled = cancelled;
      const r = readResult(this.memory, this.x.engine_think(this.main, time, maxDepth, onProgress ? 1 : 0, multiPv ? 1 : 0, endOn ?? 0));
      this.onProgress = null;
      this.cancelled = null;
      return r;
    };
    if (this.threads === 1) {
      const r = run();
      return r && { ...r, threads: 1 };
    }

    const id = ++this.searchId;
    this.x.shared_set_stop(this.shared, 0);
    const waits = this.helpers.map((helper) => new Promise<SearchResult | null>((resolve) => { helper.resolve = resolve; }));
    for (const { handle } of this.helpers) {
      handle.post({ type: 'search', id, position: this.position, timeMs: time, maxDepth, multiPv, endOn });
    }
    // The main search runs synchronously here, the helpers in their workers.
    const main = run();
    this.x.shared_set_stop(this.shared, 1);
    const others = await Promise.all(waits);
    if (!main) return null;

    let best = main;
    let { nodes } = main;
    for (const r of others) {
      if (!r) continue;
      nodes += r.nodes;
      if (r.depth > best.depth && !r.partial) best = r;
    }
    return { ...best, nodes, ms: main.ms, threads: this.threads, mainDepth: main.depth };
  }

  close(): void {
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
export function openEngine(module: WebAssembly.Module, grid: Uint8Array, opts: EngineOptions = {}): WasmEngine {
  try {
    return new WasmEngine(module, grid, opts);
  } catch (e) {
    if (!(opts.ttBits && opts.ttBits > DEFAULT_TT_BITS)) throw e;
    return new WasmEngine(module, grid, { ...opts, ttBits: DEFAULT_TT_BITS });
  }
}
