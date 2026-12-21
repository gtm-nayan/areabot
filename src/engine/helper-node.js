// Search helper thread for Node (worker_threads). See wasm-engine.js.
import { parentPort } from 'node:worker_threads';
import { serveHelper } from './helper-core.js';

serveHelper((msg) => parentPort.postMessage(msg), (cb) => parentPort.on('message', cb));
