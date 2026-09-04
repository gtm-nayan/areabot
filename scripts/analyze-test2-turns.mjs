import { readFileSync } from 'fs';
import { createBoardState } from '../src/engine/board.js';
import { decodeRecord, decodeMoves } from '../src/engine/game-record.js';
import { AreaEngine } from '../src/engine/area-engine.js';
import { INT_TO_CHAR } from '../src/engine/config.js';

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
  const res = engine.searchRootMove(player, rootColor, maxDepth);
  return { ...res, timedOut: engine.timeOut };
}

for (const turn of [29, 31, 35, 39]) {
  const board = replayTo(turn);
  const moves = new Int8Array(3);
  board.getValidMoves(moves);
  const caps = moves.map((c) => {
    const m = board.makeMove(2, c);
    board.unmakeMove(2, m.oldColor, m.startUndoPtr, m.newlyCapturedCount);
    return m.newlyCapturedCount;
  });
  console.log(`\nTurn ${turn} played ${INT_TO_CHAR[moveColors[turn]]} | 2s depth 14`);
  for (let i = 0; i < 3; i++) {
    const r = searchMove(board, 2, moves[i], 14, 2000);
    console.log(
      `  ${INT_TO_CHAR[moves[i]]} cap=${caps[i]} -> score=${r.score.toFixed(0)} d${r.depthReached} n${r.nodes} TO=${r.timedOut}`
    );
  }
}
