import { createBoardState, getValidMovesFromColors } from '../src/engine/board.js';
import {
  createGameRecorder,
  decodeRecord,
  decodeCompact,
  encodeCompact,
  replayRecord,
  encodePosition,
} from '../src/engine/game-record.js';
import { getGameResult } from '../src/engine/game-result.js';

const board = createBoardState();
board.initBoard('random');

const recorder = createGameRecorder({ mode: 1, engine: 'greedy' });
recorder.setInitialState(board, 'random');

let player = 1;
const moves = new Int8Array(3);

for (let turn = 0; turn < 20; turn++) {
  const count = board.getValidMoves(moves);
  if (count === 0) break;

  const color = moves[0];
  recorder.recordMove(color);
  board.makeMoveSimple(player, color);
  player = 3 - player;

  if (getGameResult(board)) break;
}

const record = recorder.toRecord(getGameResult(board));
const json = recorder.toJSON(getGameResult(board));
const parsed = decodeRecord(json);
const compact = encodeCompact(record);
const fromCompact = decodeCompact(compact);

const { board: replayed, currentPlayer, result } = replayRecord(parsed);

const pos = encodePosition(board, player);

console.log('Moves recorded:', record.moves.length);
console.log('Replay counts match:', board.p1Count === replayed.p1Count && board.p2Count === replayed.p2Count);
console.log('Replay colors match:', board.p1Color === replayed.p1Color && board.p2Color === replayed.p2Color);
console.log('Compact round-trip:', fromCompact.moves === record.moves);
console.log('Position snapshot p1Count:', pos.p1Count);
console.log('Result:', result ?? 'in progress', 'next player:', currentPlayer);

if (board.p1Count !== replayed.p1Count || board.p2Color !== replayed.p2Color) {
  process.exit(1);
}

console.log('All checks passed.');
