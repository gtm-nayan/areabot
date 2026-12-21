// Runs searches off the page's thread, with the Rust engine compiled to
// WebAssembly (see wasm-engine.js); the message loop is search-server.js.
//
// When the page is cross-origin isolated (shared memory available) and this
// worker can start workers of its own, the search runs on several threads;
// otherwise the single-threaded build runs on this one.

import { serveSearches } from './search-server.js';
import { openEngine } from './wasm-engine.js';
import threadedUrl from './areabot.wasm?url';
import singleUrl from './areabot-single.wasm?url';

// More threads than performance cores slowed the search down in testing.
const MAX_THREADS = 4;
const threaded = self.crossOriginIsolated && typeof Worker !== 'undefined';
const threads = threaded ? Math.max(1, Math.min(MAX_THREADS, navigator.hardwareConcurrency || 1)) : 1;

const modulePromise = (async () => {
  const response = await fetch(threaded ? threadedUrl : singleUrl);
  return WebAssembly.compile(await response.arrayBuffer());
})();

function spawnBrowserHelper() {
  const worker = new Worker(new URL('./helper-browser.js', import.meta.url), { type: 'module' });
  return {
    post: (msg) => worker.postMessage(msg),
    onMessage: (cb) => { worker.onmessage = (e) => cb(e.data); },
    terminate: () => worker.terminate(),
  };
}

serveSearches(
  (msg) => self.postMessage(msg),
  (cb) => { self.onmessage = (e) => cb(e.data); },
  async (grid, { ttBits }) => openEngine(await modulePromise, grid, { threads, spawn: spawnBrowserHelper, ttBits }),
);
