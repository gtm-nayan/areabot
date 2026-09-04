import { readFileSync } from 'fs';
import { createBoardState } from '../src/engine/board.js';
import { decodeRecord, decodeMoves } from '../src/engine/game-record.js';
import { AreaEngine } from '../src/engine/area-engine.js';
import { INT_TO_CHAR } from '../src/engine/config.js';

const record = decodeRecord(readFileSync('test-cases/close-off.json', 'utf8'));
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

function searchRoot(board, player, maxDepth = 6, timeMs = 3000) {
  const engine = new AreaEngine(board);
  const moves = new Int8Array(3);
  const moveCount = board.getValidMoves(moves);
  engine.beginSearch(timeMs);
  const results = [];
  for (let i = 0; i < moveCount; i++) {
    const color = moves[i];
    const res = engine.searchRootMove(player, color, maxDepth);
    results.push({ color, ...res });
  }
  results.sort((a, b) => b.score - a.score);
  return results;
}

console.log('P2 eval and engine picks at key turns:\n');

for (const turn of [41, 45, 51, 57, 59, 63]) {
  const board = replayTo(turn);
  const engine = new AreaEngine(board);
  const evalP2 = engine.evaluate(2, 0);
  const played = INT_TO_CHAR[moveColors[turn]];
  const results = searchRoot(board, 2, 6, 3000);
  const best = INT_TO_CHAR[results[0].color];
  const alts = results.map((r) => `${INT_TO_CHAR[r.color]}=${r.score.toFixed(0)}`).join(', ');

  console.log(
    `T${turn} ${board.p1Count}-${board.p2Count} | eval(P2)=${evalP2.toFixed(0)} | played ${played} | engine ${best} | ${alts}`
  );
}
