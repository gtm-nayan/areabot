// Search helper thread for Node (worker_threads). See wasm-engine.ts.
import { parentPort } from 'node:worker_threads';
import { serveHelper } from './helper-core.ts';

const port = parentPort!; // only ever run as a worker
serveHelper((msg) => port.postMessage(msg), (cb) => port.on('message', cb));
