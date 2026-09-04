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

for (const turn of [19, 29, 31, 35]) {
  const board = replayTo(turn);
  const moves = new Int8Array(3);
  board.getValidMoves(moves);
  const caps = {};
  for (let i = 0; i < 3; i++) {
    if (moves[i] === undefined) continue;
    const m = board.makeMove(2, moves[i]);
    caps[moves[i]] = m.newlyCapturedCount;
    board.unmakeMove(2, m.oldColor, m.startUndoPtr, m.newlyCapturedCount);
  }

  const engine = new AreaEngine(board);
  const res = engine.getBestMoveIterative(2, 14, 2000);
  const played = INT_TO_CHAR[moveColors[turn]];
  const best = INT_TO_CHAR[res.bestMove];

  console.log(`T${turn} played ${played} | iterative picks ${best} (d${res.depthReached})`);
  for (const { rootMove, score } of res.moveScores) {
    console.log(`  ${INT_TO_CHAR[rootMove]} cap=${caps[rootMove]} score=${score.toFixed(0)}`);
  }
}
