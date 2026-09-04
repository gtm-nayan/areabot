import { readFileSync } from 'fs';
import { createBoardState } from '../src/engine/board.js';
import { decodeRecord, decodeMoves } from '../src/engine/game-record.js';
import { AreaEngine } from '../src/engine/area-engine.js';
import { GreedyEngine } from '../src/engine/greedy-engine.js';
import { INT_TO_CHAR, TOTAL_CELLS } from '../src/engine/config.js';

const recordPath = process.argv[2] ?? 'test-cases/test-2.json';
const record = decodeRecord(readFileSync(recordPath, 'utf8'));
const moveColors = decodeMoves(record.moves);
const maxDepth = parseInt(process.argv[3] ?? '14', 10);
const timeMs = parseInt(process.argv[4] ?? '2000', 10);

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

function mobility(board, player) {
  const moves = new Int8Array(3);
  const count = board.getValidMoves(moves);
  let maxCap = 0;
  for (let i = 0; i < count; i++) {
    const m = board.makeMove(player, moves[i]);
    maxCap = Math.max(maxCap, m.newlyCapturedCount);
    board.unmakeMove(player, m.oldColor, m.startUndoPtr, m.newlyCapturedCount);
  }
  return maxCap;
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

  return { territory, mobility, frontier, suffocation, total: territory + mobility + frontier + suffocation };
}

console.log(
  `Analyzing ${recordPath} (${moveColors.length} moves, winner P${record.result?.winner}, depth ${maxDepth}, ${timeMs}ms)\n`
);

let player = 1;
const blunders = [];

for (let turn = 0; turn < moveColors.length; turn++) {
  const isP2 = player === 2;
  const board = replayTo(turn);
  const played = INT_TO_CHAR[moveColors[turn]];

  if (isP2) {
    const engine = new AreaEngine(board);
    const evalP2 = engine.evaluate(2, 0);
    const maxCap = mobility(board, 2);
    const oppCap = mobility(board, 1);
    const res = engine.getBestMoveIterative(2, maxDepth, timeMs);
    const best = INT_TO_CHAR[res.bestMove];
    const playedResult = res.moveScores.find((r) => r.rootMove === moveColors[turn]);
    const playedScore = playedResult?.score ?? -Infinity;
    const bestScore = res.moveScores.find((r) => r.rootMove === res.bestMove)?.score ?? -Infinity;
    const greedy = new GreedyEngine(board).getBestMove(2);

    const gap = bestScore - playedScore;
    const marker = best !== played ? (gap > 50 ? ' *** BLUNDER' : ' * suboptimal') : '';

    if (best !== played) {
      blunders.push({ turn, gap, played, best, bestScore, playedScore, counts: `${board.p1Count}-${board.p2Count}` });
    }

    const show = turn >= 20 || best !== played || Math.abs(evalP2) > 200;
    if (show) {
      const caps = res.moveScores.map((r) => {
        const m = board.makeMove(2, r.rootMove);
        board.unmakeMove(2, m.oldColor, m.startUndoPtr, m.newlyCapturedCount);
        return `${INT_TO_CHAR[r.rootMove]}(${m.newlyCapturedCount})=${r.score.toFixed(0)}`;
      });
      console.log(
        `T${turn} ${board.p1Count}-${board.p2Count} | eval=${evalP2.toFixed(0)} cap ${maxCap}/${oppCap} | ` +
          `played ${played} | engine ${best} d${res.depthReached}${marker}`
      );
      if (best !== played || turn >= 30) {
        console.log(`  scores: ${caps.join(', ')} | greedy ${INT_TO_CHAR[greedy.bestMove]}`);
      }
    }
  }

  player = 3 - player;
}

const final = replayTo(moveColors.length);
console.log(`\nFinal: ${final.p1Count}-${final.p2Count}`);
console.log(`\nTop disagreements:`);
blunders.sort((a, b) => b.gap - a.gap);
for (const b of blunders.slice(0, 10)) {
  console.log(
    `  T${b.turn} (${b.counts}): played ${b.played} (${b.playedScore.toFixed(0)}) vs ${b.best} (${b.bestScore.toFixed(0)})`
  );
}

if (blunders.length > 0) {
  const critical = blunders.find((b) => b.turn >= 20 && b.turn <= 50) ?? blunders[0];
  const board = replayTo(critical.turn);
  console.log(`\nEval breakdown T${critical.turn} (P2 view):`, evalBreakdown(board, 2));
}
