// A helper thread of the multi-threaded search (see wasm-engine.ts): its
// own instance of the engine module over the main thread's shared memory,
// searching the main thread's position on request. helper-node.ts and
// helper-browser.ts connect it to their worker APIs.

import { CELLS, P1, P2, type Player, type Position } from './board.ts';
import { startThread, readResult, type SearchResult } from './wasm-engine.ts';

export type ToHelper =
  | { type: 'init'; module: WebAssembly.Module; memory: WebAssembly.Memory; gridPtr: number; shared: number }
  | { type: 'search'; id: number; position: Position; timeMs: number; maxDepth: number; multiPv: boolean; endOn?: Player };

export type FromHelper =
  | { type: 'ready' }
  | { type: 'done'; id: number; result: SearchResult | null };

export function serveHelper(post: (msg: FromHelper) => void, onMessage: (cb: (msg: ToHelper) => void) => void): void {
  let search: ((msg: Extract<ToHelper, { type: 'search' }>) => SearchResult | null) | null = null;
  onMessage((msg) => {
    if (msg.type === 'init') {
      const { memory } = msg;
      const x = startThread(msg.module, memory, { ownStack: true });
      const engine = x.engine_new(msg.gridPtr, msg.shared, 1, 0);
      const ownerPtr = x.areabot_alloc(CELLS);
      search = ({ position: { owner, active, toMove }, timeMs, maxDepth, multiPv, endOn }) => {
        new Uint8Array(memory.buffer, ownerPtr, CELLS).set(owner);
        x.engine_set_position(engine, ownerPtr, active[P1], active[P2], toMove);
        return readResult(memory, x.engine_think(engine, timeMs, maxDepth, 0, multiPv ? 1 : 0, endOn ?? 0));
      };
      post({ type: 'ready' });
    } else if (search) {
      post({ type: 'done', id: msg.id, result: search(msg) });
    }
  });
}
