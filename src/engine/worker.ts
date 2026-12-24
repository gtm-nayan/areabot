// Runs searches off the page's thread, with the Rust engine compiled to
// WebAssembly (see wasm-engine.ts); the message loop is search-server.ts.
//
// When the page is cross-origin isolated (shared memory available) and this
// worker can start workers of its own, the search runs on several threads;
// otherwise the single-threaded build runs on this one.

import type { FromHelper, ToHelper } from './helper-core.ts';
import { serveSearches } from './search-server.ts';
import { openEngine } from './wasm-engine.ts';
import { handleOf } from './worker-handle.ts';
import threadedUrl from './areabot.wasm?url';
import singleUrl from './areabot-single.wasm?url';

// More than 8 threads mostly repeat each other's work. Two cores are left for
// the page and other programs where that still leaves four.
const threaded = self.crossOriginIsolated && typeof Worker !== 'undefined';
const cores = navigator.hardwareConcurrency || 1;
const threads = threaded ? Math.min(cores, Math.max(4, Math.min(8, cores - 2))) : 1;

const modulePromise = (async () => {
  const response = await fetch(threaded ? threadedUrl : singleUrl);
  return WebAssembly.compile(await response.arrayBuffer());
})();

const spawn = () => handleOf<ToHelper, FromHelper>(new Worker(new URL('./helper-browser.ts', import.meta.url), { type: 'module' }));

serveSearches(
  (msg) => self.postMessage(msg),
  (cb) => { self.onmessage = (e) => cb(e.data); },
  async (grid, ttBits) => openEngine(await modulePromise, grid, { threads, spawn, ttBits }),
);
