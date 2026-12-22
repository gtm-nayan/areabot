// Benchmark the WebAssembly build of the engine (as the app runs it) in Node,
// on the same positions and with the same output as the native benchmark
// (engine-rs/src/bin/bench.rs), so the two can be diffed:
//
//   node scripts/bench-wasm.ts [test-cases/bench-positions.txt] [--depth D] [--time MS] [--threads T] [--single] [--tt-bits B]
//
// --depth counts full turns (default 8; 63 with --time). --threads T runs
// T threads (helpers in worker_threads); --single uses the build for pages
// without shared memory; --tt-bits B gives the table 2^B entries of 12
// bytes (default 20). Times are wall-clock; with several threads, node
// counts are summed over the threads.

import { readFileSync } from 'node:fs';
import { COLORS, CELLS, gridFromString, type Player, type Position } from '../src/engine/board.ts';
import { createEngine } from '../src/engine/spawn-node.ts';
import { describeScore } from '../src/engine/score.ts';

const args = process.argv.slice(2).filter((a) => a !== '--'); // pnpm passes a bare "--" through
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const file = args[0] && !args[0].startsWith('--') ? args[0] : 'test-cases/bench-positions.txt';
const timeMs = flag('--time') !== undefined ? Number(flag('--time')) : null;
const depth = Number(flag('--depth') ?? (timeMs === null ? 8 : 63));
const threads = Number(flag('--threads') ?? 1);
const threaded = !args.includes('--single');
const ttBits = flag('--tt-bits') !== undefined ? Number(flag('--tt-bits')) : undefined;

const positions = readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((line) => {
  const [board, round, toMove, a1, a2, grid, owner] = line.trim().split(/\s+/);
  if (owner?.length !== CELLS) throw new Error(`bad position line: ${line}`);
  const state: Position = {
    owner: Uint8Array.from(owner, Number), active: { 1: Number(a1), 2: Number(a2) }, toMove: Number(toMove) as Player,
  };
  return { label: `board ${board} round ${round.padStart(2)}`, grid: gridFromString(grid), state };
});

const extra = threads > 1 ? `, ${threads} threads` : '';
console.log(timeMs === null ? `depth ${depth} (full turns), wasm${extra}` : `${timeMs / 1000} s per position, wasm${extra}`);
let totalNodes = 0;
let totalMs = 0;
for (const p of positions) {
  const engine = createEngine(p.grid, threads, { threaded, ttBits });
  engine.setPosition(p.state);
  const r = await engine.think({ timeMs, maxDepth: depth });
  engine.close();
  if (!r) throw new Error(`${p.label}: the game is over`);
  const ms = Math.round(r.ms);
  totalNodes += r.nodes;
  totalMs += r.ms;
  console.log(`${p.label}: ${String(r.nodes).padStart(9)} nodes ${String(ms).padStart(6)}ms  depth ${r.depth}  `
    + `${describeScore(r.score, r.toMove).text}  ${COLORS[r.move].name}`);
}
console.log(`total: ${totalNodes} nodes, ${Math.round(totalMs)}ms  (${Math.round(totalNodes / totalMs)}k nodes/s)`);
