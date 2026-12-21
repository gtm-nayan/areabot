// The engine worker (search-server.js) in Node's worker_threads, for tests.
// workerData.threads sets the search threads.
import { parentPort, workerData } from 'node:worker_threads';
import { serveSearches } from './search-server.js';
import { createEngine } from './spawn-node.js';

serveSearches(
  (msg) => parentPort.postMessage(msg),
  (cb) => parentPort.on('message', cb),
  (grid, { ttBits }) => createEngine(grid, workerData?.threads ?? 1, { ttBits }),
);
