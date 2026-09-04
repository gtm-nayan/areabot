import { readFileSync } from 'fs';
import { createBoardState } from '../src/engine/board.js';
import { decodeRecord, decodeMoves } from '../src/engine/game-record.js';
import { AreaEngine } from '../src/engine/area-engine.js';
import { INT_TO_CHAR, TOTAL_CELLS } from '../src/engine/config.js';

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

function moveDetails(board, player) {
  const moves = new Int8Array(3);
  const count = board.getValidMoves(moves);
  const out = [];
  for (let i = 0; i < count; i++) {
    const color = moves[i];
    const m = board.makeMove(player, color);
    out.push({ color: INT_TO_CHAR[color], captures: m.newlyCapturedCount });
    board.unmakeMove(player, m.oldColor, m.startUndoPtr, m.newlyCapturedCount);
  }
  out.sort((a, b) => b.captures - a.captures);
  return out;
}

function evalBreakdown(board, rootPlayer) {
  const engine = new AreaEngine(board);
  const { p1Count, p2Count, p1Color, p2Color, frontierColorCounts } = board;
  const myCount = rootPlayer === 1 ? p1Count : p2Count;
  const oppCount = rootPlayer === 1 ? p2Count : p1Count;
  const myOffset = rootPlayer === 1 ? 0 : 5;
  const oppOffset = rootPlayer === 1 ? 5 : 0;
  const oppPlayer = 3 - rootPlayer;

  const territory = (myCount - oppCount) * 5;
  const maxOpp = engine.maxCaptureForPlayer(oppPlayer);
  const maxMy = engine.maxCaptureForPlayer(rootPlayer);
  const mobility = (maxMy - maxOpp) * 30;

  let mySum = 0;
  let oppSum = 0;
  for (let c = 0; c < 5; c++) {
    if (c === p1Color || c === p2Color) continue;
    mySum += frontierColorCounts[myOffset + c];
    oppSum += frontierColorCounts[oppOffset + c];
  }
  const frontier = (mySum - oppSum) * 4;
  const unowned = TOTAL_CELLS - p1Count - p2Count;
  const suffocation = maxMy === 0 && unowned > 50 ? -80 : 0;

  return {
    counts: `${p1Count}-${p2Count}`,
    colors: `${INT_TO_CHAR[p1Color]}/${INT_TO_CHAR[p2Color]}`,
    territory,
    mobility,
    frontier,
    suffocation,
    total: territory + mobility + frontier + suffocation,
    eval: engine.evaluate(rootPlayer, 0),
  };
}

function searchAll(board, player, depth, ms) {
  const engine = new AreaEngine(board);
  const moves = new Int8Array(3);
  const n = board.getValidMoves(moves);
  engine.beginSearch(ms);
  const res = [];
  for (let i = 0; i < n; i++) {
    const r = engine.searchRootMove(player, moves[i], depth);
    res.push({ color: INT_TO_CHAR[moves[i]], ...r });
  }
  res.sort((a, b) => b.score - a.score);
  return res;
}

for (const turn of [19, 23, 29, 31, 35, 39, 41]) {
  const board = replayTo(turn);
  const played = INT_TO_CHAR[moveColors[turn]];
  console.log(`\n=== Turn ${turn} P2 to move | played ${played} ===`);
  console.log('Eval:', evalBreakdown(board, 2));
  console.log('Moves:', moveDetails(board, 2));
  const results = searchAll(board, 2, 6, 5000);
  console.log('Search (5s):', results.map((r) => `${r.color}=${r.score.toFixed(0)} d${r.depthReached} n${r.nodes}`).join(', '));
}

console.log('\n=== Move history around T29-35 ===');
for (let t = 26; t <= 36; t++) {
  const board = replayTo(t);
  const p = t % 2 === 0 ? 1 : 2;
  console.log(`T${t} P${p} -> ${INT_TO_CHAR[moveColors[t]]} | ${board.p1Count}-${board.p2Count}`);
}
