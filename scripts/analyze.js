// Run the engine on a position from the command line: the WebAssembly build,
// as the app runs it (npm run build:wasm first).
//
//   node scripts/analyze.js [record.json] [--ply N] [--time MS] [--depth D] [--first 1|2] [--seed S] [--threads T]
//
// record.json is a game record like test-cases/*.json ({ grid, moves }).
// Moves are replayed up to --ply (default: all); the first mover is inferred
// from move legality unless --first is given. Without a record, a random
// board (--seed) is analyzed from the opening.
//
// --depth counts full turns: depth 1 is the position right before the side
// to move plays again (its move + the reply). With --depth and no --time the
// search runs to exactly that depth.

import { readFileSync } from 'node:fs';
import {
  createGame, applyMove, legalMoves, previewGain, generateGrid, gridFromString, COLORS, P1, P2,
} from '../src/engine/board.js';
import { describeScore } from '../src/engine/score.js';
import { createEngine } from '../src/engine/spawn-node.js';

const args = process.argv.slice(2);
const flag = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const file = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const maxDepth = flag('depth', 63);
const timeMs = args.includes('--depth') && !args.includes('--time') ? null : flag('time', 1000);
const letter = (ch) => COLORS.findIndex((c) => c.letter === ch);
const name = (c) => COLORS[c].name;

function replay(grid, moves, first, upto) {
  const s = createGame(grid, first);
  for (let i = 0; i < upto; i++) {
    if (s.result || !legalMoves(s).includes(moves[i])) return null;
    applyMove(s, moves[i]);
  }
  return s;
}

let state;
if (file) {
  const rec = JSON.parse(readFileSync(file, 'utf8'));
  const grid = gridFromString(rec.grid);
  const moves = [...(rec.moves ?? '')].map(letter);
  const upto = Math.min(flag('ply', moves.length), moves.length);
  // --first, else the record's own `first`, else whichever makes the moves legal.
  const firsts = flag('first', 0) ? [flag('first', 0)] : rec.first ? [rec.first] : [P1, P2];
  for (const f of firsts) {
    state = replay(grid, moves, f, upto);
    if (state) {
      console.log(`${file}: ${upto}/${moves.length} moves replayed, P${f} moved first`);
      break;
    }
  }
  if (!state) {
    console.error('moves are not legal from either first player');
    process.exit(1);
  }
} else {
  let seed = flag('seed', 1);
  const rng = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  state = createGame(generateGrid('random', rng), P1);
  console.log(`random board (seed ${flag('seed', 1)}), opening position`);
}

console.log(`P1 ${state.counts[P1]} (${name(state.active[P1])})  P2 ${state.counts[P2]} (${name(state.active[P2])})  P${state.toMove} to move`);
if (state.result) {
  console.log('game is over:', state.result);
  process.exit(0);
}

console.log(`moves: ${legalMoves(state).map((c) => `${name(c)} +${previewGain(state, c)}`).join(', ')}\n`);

// Expected line grouped by turn: "my move/their reply".
const turns = (pv) => {
  const out = [];
  for (let i = 0; i < pv.length; i += 2) out.push(pv.slice(i, i + 2).map(name).join('/'));
  return out.join('  ');
};

console.log(`depth = full turns (P${state.toMove}'s move + P${3 - state.toMove}'s reply); line shows P${state.toMove}/P${3 - state.toMove} per turn`);
// --threads N: parallel search; progress lines then show the main thread.
const threads = flag('threads', 1);
const searcher = createEngine(state.grid, threads);
searcher.setPosition(state);
const res = await searcher.think({
  timeMs,
  maxDepth,
  onProgress: (r) => {
    const s = describeScore(r.score, r.toMove).text;
    console.log(`depth ${String(r.depth).padStart(2)}  ${s.padEnd(28)} ${String(r.nodes).padStart(9)} nodes ${String(Math.round(r.ms)).padStart(5)}ms  ${turns(r.pv)}`);
  },
});
searcher.close();
console.log(`\nbest: ${name(res.move)}  (${describeScore(res.score, res.toMove).text}, depth ${res.depth}, `
  + `${Math.round(res.nodes / Math.max(1, res.ms))}k nodes/s${threads > 1 ? ` on ${threads} threads` : ''})`);
