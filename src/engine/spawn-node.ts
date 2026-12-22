// The WebAssembly engine in Node, for the tests and command-line scripts:
// loads the module from disk and starts helper threads with worker_threads.
import { Worker } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import type { FromHelper, ToHelper } from './helper-core.ts';
import { openEngine, type WasmEngine } from './wasm-engine.ts';
import { handleOf } from './worker-handle.ts';

const modules: Record<string, WebAssembly.Module> = {};

/** The compiled module: threaded (shared memory) or single-threaded. */
function loadModule(threaded: boolean): WebAssembly.Module {
  const file = threaded ? 'areabot.wasm' : 'areabot-single.wasm';
  modules[file] ??= new WebAssembly.Module(readFileSync(new URL(`./${file}`, import.meta.url)));
  return modules[file];
}

/**
 * An engine on `threads` threads (1 = this one), with 2^ttBits table
 * entries if they fit in memory (see openEngine). close() ends its helpers.
 */
export function createEngine(
  grid: Uint8Array,
  threads = 1,
  { threaded = true, ttBits }: { threaded?: boolean; ttBits?: number } = {},
): WasmEngine {
  const spawn = () => handleOf<ToHelper, FromHelper>(new Worker(new URL('./helper-node.ts', import.meta.url)));
  return openEngine(loadModule(threaded), grid, { threads, spawn, ttBits });
}
