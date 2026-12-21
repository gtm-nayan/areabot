// Flamegraph from macOS `sample` output, without root (dtrace, which
// `cargo flamegraph` uses on macOS, needs it).
//
//   sample <pid> <seconds> -f trace.txt     (or: sample <cmd> ...)
//   node engine-rs/scripts/flamegraph.mjs trace.txt out.svg [--thread main]
//
// Reads the "Call graph" section: each line is `<count> <function> ...`,
// nested by indentation. Writes an SVG flamegraph (hover for counts) and
// prints the functions with the most self time.

import { readFileSync, writeFileSync } from 'node:fs';

const [input, output = 'flamegraph.svg'] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const text = readFileSync(input, 'utf8');
const lines = text.slice(text.indexOf('Call graph:'), text.indexOf('Total number in stack')).split('\n').slice(1);

// Function names: drop Rust hashes, generic noise and "(in binary)" tails.
const clean = (s) =>
  s
    .replace(/\s+\(in [^)]*\).*$/, '')
    .replace(/\s+\+ \d+.*$/, '')
    .replace(/::h[0-9a-f]{16}$/, '')
    .replace(/^_?<?areabot_engine::/, '')
    .replace(/^bench::/, '')
    .trim();

// Build the tree from indentation (the column where the count starts).
const root = { name: 'all', count: 0, children: new Map(), depth: -1 };
const stack = [root];
for (const line of lines) {
  const m = line.match(/^([\s+!:|]*)(\d+)\s+(.*)$/);
  if (!m) continue;
  const indent = m[1].length;
  const count = Number(m[2]);
  const name = clean(m[3]);
  if (!name || name.startsWith('Thread_') || name.startsWith('DispatchQueue')) {
    // A thread header: its frames go straight under the root.
    stack.length = 1;
    root.depth = indent;
    continue;
  }
  while (stack.length > 1 && stack[stack.length - 1].depth >= indent) stack.pop();
  const parent = stack[stack.length - 1];
  const key = name;
  let node = parent.children.get(key);
  if (!node) {
    node = { name, count: 0, children: new Map(), depth: indent };
    parent.children.set(key, node);
  }
  node.count += count;
  node.depth = indent;
  stack.push(node);
}
// Merge thread subtrees into the root.
function merge(into, from) {
  for (const [k, c] of from.children) {
    let n = into.children.get(k);
    if (!n) into.children.set(k, (n = { name: c.name, count: 0, children: new Map() }));
    n.count += c.count;
    merge(n, c);
  }
}
const top = { name: 'all', count: 0, children: new Map() };
for (const s of [root]) merge(top, s);
top.count = [...top.children.values()].reduce((a, c) => a + c.count, 0);

// Self time per function (count minus children), summed over the tree.
const selfTime = new Map();
const inclusive = new Map();
(function walk(n, onPath) {
  const kids = [...n.children.values()].reduce((a, c) => a + c.count, 0);
  const self = Math.max(0, n.count - kids);
  selfTime.set(n.name, (selfTime.get(n.name) ?? 0) + self);
  // Inclusive time counted once per sample (skip recursive repeats).
  if (!onPath.has(n.name)) inclusive.set(n.name, (inclusive.get(n.name) ?? 0) + n.count);
  const next = new Set(onPath).add(n.name);
  for (const c of n.children.values()) walk(c, next);
})(top, new Set());

const total = top.count;
const pct = (x) => ((100 * x) / total).toFixed(1).padStart(5) + '%';
console.log(`${total} samples`);
console.log('self time:');
for (const [k, v] of [...selfTime].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`  ${pct(v)}  ${k}`);
console.log('inclusive (outermost call only):');
for (const [k, v] of [...inclusive].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`  ${pct(v)}  ${k}`);

// Recursive `search` frames make the graph very tall; fold consecutive
// repeats of the same function into one frame so the shape stays readable.
function fold(n) {
  const out = { name: n.name, count: n.count, children: new Map() };
  const add = (c) => {
    if (c.name === n.name) {
      for (const g of c.children.values()) add(g);
      return;
    }
    const f = fold(c);
    const e = out.children.get(f.name);
    if (!e) out.children.set(f.name, f);
    else {
      e.count += f.count;
      merge(e, f);
    }
  };
  for (const c of n.children.values()) add(c);
  return out;
}
const folded = fold(top);

// SVG.
const W = 1400, ROW = 18, FONT = 11;
let maxDepth = 0;
const rects = [];
(function layout(n, x, depth) {
  maxDepth = Math.max(maxDepth, depth);
  rects.push({ n, x, w: (n.count / total) * W, depth });
  let cx = x;
  for (const c of [...n.children.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    layout(c, cx, depth + 1);
    cx += (c.count / total) * W;
  }
})(folded, 0, 0);
const H = (maxDepth + 1) * ROW + 40;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const color = (name) => {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${10 + (h % 40)}, ${70 + (h % 20)}%, ${55 + (h % 15)}%)`;
};
const body = rects
  .filter((r) => r.w >= 0.5)
  .map((r) => {
    const y = H - 20 - (r.depth + 1) * ROW;
    const label = r.w > 30 ? esc(r.n.name.slice(0, Math.floor(r.w / 6.5))) : '';
    return `<g><title>${esc(r.n.name)}: ${r.n.count} samples (${((100 * r.n.count) / total).toFixed(1)}%)</title>`
      + `<rect x="${r.x.toFixed(1)}" y="${y}" width="${Math.max(0.5, r.w - 0.5).toFixed(1)}" height="${ROW - 1}" fill="${color(r.n.name)}" rx="2"/>`
      + (label ? `<text x="${(r.x + 3).toFixed(1)}" y="${y + ROW - 5}">${label}</text>` : '')
      + '</g>';
  })
  .join('\n');
writeFileSync(
  output,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" font-family="Menlo, monospace" font-size="${FONT}">
<rect width="100%" height="100%" fill="#fdfaf5"/>
<text x="6" y="16" font-size="13">Areabot Rust engine: ${total} samples (recursive search frames folded; hover for counts)</text>
${body}
</svg>
`,
);
console.log(`wrote ${output}`);
