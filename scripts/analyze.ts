// Run the engine on a position from the command line: the WebAssembly build,
// as the app runs it (pnpm build:wasm first).
//
//   node scripts/analyze.ts [record.json] [--ply N] [--time MS] [--depth D] [--first 1|2] [--seed S] [--threads T]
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
import { createGame, legalMoves, previewGain, generateGrid, opponent, COLORS, P1, P2, type Color, type GameState } from '../src/engine/board.ts';
import { rng } from '../src/engine/rng.ts';
import { describeScore } from '../src/engine/score.ts';
import { createEngine } from '../src/engine/spawn-node.ts';
import { fromRecord, mainline } from '../src/game/tree.ts';

const args = process.argv.slice(2);
const flag = (name: string, def: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const file = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const maxDepth = flag('depth', 63);
const timeMs = args.includes('--depth') && !args.includes('--time') ? null : flag('time', 1000);
const name = (c: Color) => COLORS[c].name;

let state: GameState;
if (file) {
  const record = JSON.parse(readFileSync(file, 'utf8'));
  const moves: string = (record.moves ?? '').slice(0, flag('ply', Infinity));
  // --first, else the record's own `first`, else whichever makes the moves legal.
  const line = mainline(fromRecord({ ...record, moves, first: flag('first', record.first) }));
  ({ state } = line[moves.length]);
  console.log(`${file}: ${moves.length}/${record.moves?.length ?? 0} moves replayed, P${line[0].state.toMove} moved first`);
} else {
  const seed = flag('seed', 1);
  state = createGame(generateGrid('random', rng(seed)), P1);
  console.log(`random board (seed ${seed}), opening position`);
}

console.log(`P1 ${state.counts[P1]} (${name(state.active[P1])})  P2 ${state.counts[P2]} (${name(state.active[P2])})  P${state.toMove} to move`);
if (state.result) {
  console.log('game is over:', state.result);
  process.exit(0);
}

const position = state;
console.log(`moves: ${legalMoves(position).map((c) => `${name(c)} +${previewGain(position, c)}`).join(', ')}\n`);

// Expected line grouped by turn: "my move/their reply".
const turns = (pv: Color[]) => {
  const out: string[] = [];
  for (let i = 0; i < pv.length; i += 2) out.push(pv.slice(i, i + 2).map(name).join('/'));
  return out.join('  ');
};

const [mover, other] = [state.toMove, opponent(state.toMove)];
console.log(`depth = full turns (P${mover}'s move + P${other}'s reply); line shows P${mover}/P${other} per turn`);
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
if (!res) throw new Error('the search returned nothing');
console.log(`\nbest: ${name(res.move)}  (${describeScore(res.score, res.toMove).text}, depth ${res.depth}, `
  + `${Math.round(res.nodes / Math.max(1, res.ms))}k nodes/s${threads > 1 ? ` on ${threads} threads` : ''})`);
