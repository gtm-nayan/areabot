import { createBoardState } from '../src/engine/board.js';
import { decodeRecord, decodeMoves } from '../src/engine/game-record.js';
import { AreaEngine } from '../src/engine/area-engine.js';
import { INT_TO_CHAR } from '../src/engine/config.js';
import { readFileSync } from 'fs';

const record = decodeRecord(readFileSync('test-cases/test-2.json', 'utf8'));
const moveColors = decodeMoves(record.moves);

function replayTo(turn) {
  const board = createBoardState();
  board.initBoard(record.init ?? 'random', record.grid);
  let player = 1;
  for (let t = 0; t < turn; t++) {
    board.makeMoveSimple(player, moveColors[t]);
    player = 3 - player;
  }
  return board;
}

function searchMove(board, player, rootColor, maxDepth, timeMs) {
  const engine = new AreaEngine(board);
  engine.beginSearch(timeMs);
  const t0 = performance.now();
  const res = engine.searchRootMove(player, rootColor, maxDepth);
  const elapsed = performance.now() - t0;
  return { ...res, elapsed, timedOut: engine.timeOut };
}

const board = replayTo(19);
const moves = new Int8Array(3);
board.getValidMoves(moves);

for (const ms of [500, 1000, 2000, 5000]) {
  console.log(`\n--- ${ms}ms budget (depth 14 like UI default) ---`);
  for (let i = 0; i < 3; i++) {
    const color = moves[i];
    const r = searchMove(board, 2, color, 14, ms);
    console.log(
      `${INT_TO_CHAR[color]}: score=${r.score.toFixed(0)} depth=${r.depthReached} nodes=${r.nodes} ` +
        `elapsed=${r.elapsed.toFixed(0)}ms timeout=${r.timedOut}`
    );
  }
}
