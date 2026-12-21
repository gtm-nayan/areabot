// A helper thread of the multi-threaded search (see wasm-engine.js): its
// own instance of the engine module over the main thread's shared memory,
// searching the main thread's position on request. helper-node.js and
// helper-browser.js connect it to their worker APIs.

import { CELLS, P1, P2 } from './board.js';
import { startThread, readResult } from './wasm-engine.js';

export function serveHelper(post, onMessage) {
  let x = null;
  let memory = null;
  let engine = 0;
  let ownerPtr = 0;
  onMessage((msg) => {
    if (msg.type === 'init') {
      memory = msg.memory;
      x = startThread(msg.module, memory, { ownStack: true });
      engine = x.engine_new(msg.gridPtr, msg.shared, 1, 0);
      ownerPtr = x.areabot_alloc(CELLS);
      post({ type: 'ready' });
    } else if (msg.type === 'search') {
      const { owner, active, toMove } = msg.position;
      new Uint8Array(memory.buffer, ownerPtr, CELLS).set(owner);
      x.engine_set_position(engine, ownerPtr, active[P1], active[P2], toMove);
      const result = readResult(memory, x.engine_think(engine, msg.timeMs, msg.maxDepth, 0, msg.multiPv ? 1 : 0));
      post({ type: 'done', id: msg.id, result });
    }
  });
}
