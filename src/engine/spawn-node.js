// The WebAssembly engine in Node, for the tests and command-line scripts:
// loads the module from disk and starts helper threads with worker_threads.
import { Worker } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import { openEngine } from './wasm-engine.js';

export function spawnNodeHelper() {
  const worker = new Worker(new URL('./helper-node.js', import.meta.url));
  return {
    post: (msg) => worker.postMessage(msg),
    onMessage: (cb) => worker.on('message', cb),
    terminate: () => worker.terminate(),
  };
}

const modules = {};

/** The compiled module: threaded (shared memory) or single-threaded. */
export function loadModule(threaded = true) {
  const file = threaded ? 'areabot.wasm' : 'areabot-single.wasm';
  modules[file] ??= new WebAssembly.Module(readFileSync(new URL(`./${file}`, import.meta.url)));
  return modules[file];
}

/**
 * An engine on `threads` threads (1 = this one), with 2^ttBits table
 * entries if they fit in memory (see openEngine). close() ends its helpers.
 */
export function createEngine(grid, threads = 1, { threaded = true, ttBits } = {}) {
  return openEngine(loadModule(threaded), grid, { threads, spawn: spawnNodeHelper, ttBits });
}
