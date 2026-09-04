import { createBoardState } from '../src/engine/board.js';
import { decodeRecord, decodeMoves } from '../src/engine/game-record.js';
import { AreaEngine } from '../src/engine/area-engine.js';
import { INT_TO_CHAR } from '../src/engine/config.js';
import { readFileSync } from 'fs';

const record = decodeRecord(readFileSync('test-cases/test-2.json', 'utf8'));
const moveColors = decodeMoves(record.moves);

const board = createBoardState();
board.initBoard(record.init ?? 'random', record.grid);
for (let t = 0; t < 19; t++) {
  board.makeMoveSimple(t % 2 === 0 ? 1 : 2, moveColors[t]);
}

const snap = board.getStateSnapshot();
const engine = new AreaEngine(board);

for (const depth of [1, 2, 3, 4, 5, 6]) {
  board.syncState(snap);
  try {
    const res = engine.getBestMoveIterative(2, depth, 5000);
    console.log(`depth cap ${depth}: best=${INT_TO_CHAR[res.bestMove]} reached=${res.depthReached}`);
  } catch (e) {
    console.log(`depth cap ${depth}: ERROR ${e.message}`);
  }
}
