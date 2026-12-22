// Search helper thread for browsers (a Web Worker started from the engine
// worker). See wasm-engine.ts.
import { serveHelper } from './helper-core.ts';

serveHelper((msg) => self.postMessage(msg), (cb) => { self.onmessage = (e) => cb(e.data); });
