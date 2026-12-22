// The engine worker (search-server.ts) in Node's worker_threads, for tests.
// workerData.threads sets the search threads.
import { parentPort, workerData } from 'node:worker_threads';
import { serveSearches } from './search-server.ts';
import { createEngine } from './spawn-node.ts';

const port = parentPort!; // only ever run as a worker
serveSearches(
  (msg) => port.postMessage(msg),
  (cb) => port.on('message', cb),
  (grid, ttBits) => createEngine(grid, workerData?.threads ?? 1, { ttBits }),
);
