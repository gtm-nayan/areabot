import {
  WIDTH, HEIGHT, CELLS, TARGET_WIN, COLORS, P1, P2, NONE,
  generateGrid, createGame, cloneState, applyMove, legalMoves, previewGain, gridToString,
} from '../engine/board.js';
import { formatEval, displayScore, p1Chances, judgeMove } from '../engine/score.js';
import { EngineClient } from '../engine/engine-client.js';
import {
  createRoot, play, lineFrom, mainline, isMainline, makeMainline, remove, findById,
  turnOf, opensTurn, toRecord, fromRecord,
} from './tree.js';

const $ = (id) => document.getElementById(id);
const canvas = $('boardCanvas');
const ctx = canvas.getContext('2d');
const MARKER = { [P1]: '#ffffff', [P2]: '#111111' };
const MIN_AI_DELAY = 350; // ms, so engine moves are visible
const JUDGEMENT_COLOR = { inaccuracy: '#56b4e9', mistake: '#e69f00', blunder: '#df5353' };

// ---------- state ----------

let root; // the game tree (tree.js); the main line is the game
let current; // the node on the board
let gridKey; // the board as a string, identifies it to the engine
let hoverColor = null; // color button under the pointer: rings what it captures
let preview = null; // { state, label } while the pointer is on an engine line
let menuNode = null; // the move a context menu is open for

const SETTINGS_KEY = 'areabot.analysis';
const settings = {
  engineOn: false,
  lines: 3,
  analysisTime: 30000, // 0: no limit
  showBest: true,
  reviewTime: 500,
  ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}'),
};
const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));

// ---------- players ----------

const mode = () => $('modeSelect').value; // 'hva' | 'hvh' | 'ava' | 'analysis'
const analysisMode = () => mode() === 'analysis';
const isAI = (p) => mode() === 'ava' || (mode() === 'hva' && p === P2);
const hasHuman = () => mode() !== 'ava';
const playerName = (p) => `Player ${p}${isAI(p) ? ' (AI)' : ''}`;
const thinkTime = () => Number($('timeSelect').value);
/** In a game against the AI, it moves only at the end of the game so far. */
const aiToMove = () => !analysisMode() && !current.state.result && isAI(current.state.toMove) && !current.children.length;

// ---------- engine ----------
// One search at a time: the AI's move, or analysis of the position on the
// board (live). Game analysis runs its own searches and pauses both.

const client = new EngineClient(() => {
  const worker = new Worker(new URL('../engine/worker.js', import.meta.url), { type: 'module' });
  return {
    post: (msg) => worker.postMessage(msg),
    onMessage: (cb) => { worker.onmessage = (e) => cb(e.data); },
    terminate: () => worker.terminate(),
  };
}, window.crossOriginIsolated === true);

const search = { kind: null, node: null, running: false, startedAt: 0, timer: 0, depth: 0 };
let review = null; // { running, done, total } while or after analysing the game
let threads = 1; // as the engine last reported

const request = (state, extra) => ({
  grid: gridKey, owner: state.owner, active: state.active, toMove: state.toMove, maxDepth: 63, ...extra,
});

/** What a node keeps of a search result. */
const keep = (r) => ({
  move: r.move, score: r.score, depth: r.depth, toMove: r.toMove, pv: r.pv, lines: r.lines ?? [], nodes: r.nodes, ms: r.ms,
});

/** The node's live analysis, replaced by a deeper one (or one with lines, if wanted). */
function cacheEval(node, r) {
  threads = r.threads ?? threads;
  const old = node.eval;
  const wantLines = settings.lines > 1;
  if (!old || r.depth >= old.depth || (wantLines && r.lines?.length && !old.lines.length)) node.eval = keep(r);
}

/** The best analysis known for a node: the deeper of live analysis and game analysis. */
function analysisOf(node) {
  const a = settings.engineOn ? node.eval : null;
  const b = node.review;
  if (!a || !b) return a ?? b ?? null;
  return b.depth > a.depth ? b : a;
}

function cancelSearch() {
  clearTimeout(search.timer);
  if (!review?.running) client.cancel();
  Object.assign(search, { kind: null, node: null, running: false, depth: 0 });
}

function startSearch(kind, node, extra) {
  Object.assign(search, { kind, node, running: true, startedAt: performance.now(), depth: 0 });
  const mine = () => search.node === node && search.kind === kind;
  return client.search(request(node.state, extra), (info) => {
    if (!mine()) return;
    search.depth = info.depth;
    cacheEval(node, info);
    renderLive();
  }).then((r) => {
    if (!mine()) return null;
    search.running = false;
    if (r) cacheEval(node, r);
    renderLive();
    return r;
  }, showError);
}

function maybeStartEngine() {
  if (review?.running || current.state.result) return;
  if (aiToMove()) {
    const node = current;
    startSearch('ai', node, { timeMs: thinkTime() }).then((r) => {
      if (!r) return;
      const wait = Math.max(0, MIN_AI_DELAY - (performance.now() - search.startedAt));
      search.timer = setTimeout(() => {
        if (current === node && aiToMove()) commitMove(r.move);
      }, wait);
    });
  } else if (settings.engineOn) {
    startSearch('live', current, { timeMs: settings.analysisTime || null, multiPv: settings.lines > 1 });
  }
}

// ---------- game analysis ----------

async function analyzeGame() {
  if (review?.running) return;
  if (!analysisMode()) $('modeSelect').value = 'analysis';
  const nodes = mainline(root).filter((n) => !n.state.result && !n.review);
  const job = { running: true, done: 0, total: nodes.length };
  cancelSearch();
  review = job;
  render();
  for (const n of nodes) {
    const r = await client.search(request(n.state, { timeMs: settings.reviewTime, multiPv: true }));
    if (review !== job || !job.running) return;
    if (r) {
      n.review = keep(r);
      threads = r.threads ?? threads;
    }
    job.done++;
    renderReviewProgress();
    renderTree();
    renderLive();
  }
  job.running = false;
  refresh();
}

function stopReview() {
  if (!review?.running) return;
  review.running = false;
  client.cancel();
  refresh();
}

// ---------- game flow ----------

/** Re-render and (re)start whatever the engine should be doing now. */
function refresh() {
  cancelSearch();
  hoverColor = null;
  setPreview(null);
  render();
  maybeStartEngine();
}

function startGame(newRoot) {
  if (review) review.running = false;
  review = null;
  client.cancel();
  root = newRoot;
  current = root;
  gridKey = gridToString(root.state.grid);
  refresh();
}

function newGame() {
  const grid = generateGrid($('initSelect').value);
  startGame(createRoot(createGame(grid, Math.random() < 0.5 ? P1 : P2)));
}

/**
 * Play `color` from the current position. On the analysis board a new move
 * starts a variation; in a game it replaces whatever followed.
 */
function commitMove(color) {
  if (!legalMoves(current.state).includes(color)) return;
  if (!analysisMode() && !current.children.some((c) => c.move === color)) current.children.length = 0;
  current = play(current, color);
  refresh();
}

/** A move from the color buttons or keys. Ignored while the AI owns the turn. */
function humanMove(color) {
  if (!analysisMode() && isAI(current.state.toMove)) return;
  commitMove(color);
}

function goTo(node) {
  if (!node || node === current) return;
  current = node;
  refresh();
}

/** Ctrl+Z: back to the previous position where a human is to move. */
function takeback() {
  let n = current.parent;
  while (n?.parent && !analysisMode() && hasHuman() && isAI(n.state.toMove)) n = n.parent;
  goTo(n);
}

/** Ctrl+Shift+Z: forward, past the AI's replies. */
function takeforward() {
  let n = current.children[0];
  while (n?.children.length && !analysisMode() && hasHuman() && isAI(n.state.toMove)) n = n.children[0];
  goTo(n);
}

/** In a game, viewing an earlier position: let the AI play on from here. */
function resume() {
  current.children.length = 0;
  refresh();
}

/** Play an engine line up to and including move `idx`. */
function playLine(line, idx) {
  if (!analysisMode()) return;
  let n = current;
  for (const m of line.pv.slice(0, idx + 1)) n = play(n, m);
  goTo(n);
}

function promote(node) {
  makeMainline(node);
  render();
}

function deleteFrom(node) {
  if (!node.parent) return;
  let onPath = false;
  for (let n = current; n; n = n.parent) if (n === node) onPath = true;
  const parent = remove(node);
  if (onPath) current = parent;
  refresh();
}

function showError(e) {
  console.error(e);
  const banner = $('statusBanner');
  banner.textContent = `Engine error: ${e.message ?? e}`;
  banner.className = 'status-banner over';
}

// ---------- small helpers ----------

/** Black or white text, whichever reads better on `hex`. */
function textOn(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#000' : '#fff';
}

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((x) => x != null && x !== false));
  return el;
}

const chip = (c) => h('span', {
  class: 'chip', style: `--c:${COLORS[c].hex};color:${textOn(COLORS[c].hex)}`, title: COLORS[c].name,
}, COLORS[c].letter);

const moveNumber = (ply) => `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '…'}`;
const formatCount = (n) => (n < 1000 ? `${n}` : n < 1e6 ? `${Math.round(n / 1000)}k` : `${(n / 1e6).toFixed(1)}M`);
const leaderClass = (score, toMove) => {
  const v = (toMove === P1 ? 1 : -1) * displayScore(score);
  return v > 0 ? 'lead-p1' : v < 0 ? 'lead-p2' : '';
};

const finalText = ({ result }) => (result.draw ? 'Draw' : `P${result.winner} wins`);

/** P1's winning chances in [−1, 1] at a node, if known. */
function chancesAt(n) {
  const { result } = n.state;
  if (result) return result.draw ? 0 : result.winner === P1 ? 1 : -1;
  const a = analysisOf(n);
  return a ? p1Chances(a.score, a.toMove) : null;
}

/** The engine's opinion of the move leading to `n`, from the game analysis of its parent. */
function judgementOf(n) {
  const rv = n.parent?.review;
  if (!rv || rv.lines.length < 2) return null;
  const line = rv.lines.find((l) => l.move === n.move);
  if (!line) return null;
  return { ...judgeMove(rv.lines[0].score, line.score), best: rv.lines[0], line, toMove: rv.toMove };
}

/**
 * Score after the move leading to `n`, for the move list: { text, cls } or
 * null. Like lichess, the position's own analysis, so the list, the eval bar
 * and the graph agree; failing that, the move's line in its parent's
 * analysis (one move shallower, so it can miss a proof the position's own
 * search finds).
 */
function evalAfter(n) {
  if (n.state.result) {
    const d = n.state.counts[P1] - n.state.counts[P2];
    return { text: `${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d)}`, cls: `final ${d > 0 ? 'lead-p1' : d < 0 ? 'lead-p2' : ''}` };
  }
  const a = analysisOf(n);
  if (a) return { text: formatEval(a.score, a.toMove), cls: leaderClass(a.score, a.toMove) };
  const j = judgementOf(n);
  return j ? { text: formatEval(j.line.score, j.toMove), cls: leaderClass(j.line.score, j.toMove) } : null;
}

// ---------- board ----------

function resizeCanvas() {
  const cssWidth = canvas.parentElement.clientWidth - 16; // container padding
  const cssHeight = (cssWidth * HEIGHT) / WIDTH;
  const dpr = window.devicePixelRatio || 1;
  canvas.style.height = `${cssHeight}px`;
  canvas.width = Math.round(cssWidth * dpr);
  canvas.height = Math.round(cssHeight * dpr);
  drawBoard();
}

/** Cells `color` would capture for the side to move. */
function captured(state, color) {
  const next = cloneState(state);
  applyMove(next, color);
  return next.owner.map((o, i) => (o !== state.owner[i] ? 1 : 0));
}

/** Path along the outer edges of the marked cells. */
function outline(cells, cell) {
  ctx.beginPath();
  for (let i = 0; i < CELLS; i++) {
    if (!cells[i]) continue;
    const col = i % WIDTH;
    const x = col * cell;
    const y = Math.floor(i / WIDTH) * cell;
    if (i < WIDTH || !cells[i - WIDTH]) { ctx.moveTo(x, y); ctx.lineTo(x + cell, y); }
    if (i >= CELLS - WIDTH || !cells[i + WIDTH]) { ctx.moveTo(x, y + cell); ctx.lineTo(x + cell, y + cell); }
    if (col === 0 || !cells[i - 1]) { ctx.moveTo(x, y); ctx.lineTo(x, y + cell); }
    if (col === WIDTH - 1 || !cells[i + 1]) { ctx.moveTo(x + cell, y); ctx.lineTo(x + cell, y + cell); }
  }
}

function drawBoard() {
  if (!current) return;
  const state = preview?.state ?? current.state;
  const cell = canvas.width / WIDTH;
  const { grid, owner, active } = state;

  // Rings: cells the hovered color would capture for the side to move.
  let rings = null;
  if (!preview && hoverColor !== null && legalMoves(state).includes(hoverColor)) {
    const next = cloneState(state);
    applyMove(next, hoverColor);
    rings = next.owner;
  }

  const colorOf = (i) => (owner[i] === NONE ? grid[i] : active[owner[i]]);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < CELLS; i++) {
    ctx.fillStyle = COLORS[colorOf(i)].hex;
    ctx.fillRect((i % WIDTH) * cell, Math.floor(i / WIDTH) * cell, cell + 0.5, cell + 0.5);
  }

  // Territory borders: an edge wherever ownership changes.
  ctx.strokeStyle = '#000';
  ctx.lineWidth = Math.max(1, cell * 0.12);
  ctx.beginPath();
  for (let i = 0; i < CELLS; i++) {
    const x = (i % WIDTH) * cell;
    const y = Math.floor(i / WIDTH) * cell;
    if (i % WIDTH < WIDTH - 1 && owner[i] !== owner[i + 1] && (owner[i] || owner[i + 1])) {
      ctx.moveTo(x + cell, y);
      ctx.lineTo(x + cell, y + cell);
    }
    if (i < CELLS - WIDTH && owner[i] !== owner[i + WIDTH] && (owner[i] || owner[i + WIDTH])) {
      ctx.moveTo(x, y + cell);
      ctx.lineTo(x + cell, y + cell);
    }
  }
  ctx.stroke();

  // Ownership markers, and the hover rings.
  const r = cell * 0.14;
  for (let i = 0; i < CELLS; i++) {
    const cx = (i % WIDTH) * cell + cell / 2;
    const cy = Math.floor(i / WIDTH) * cell + cell / 2;
    if (owner[i] !== NONE) {
      ctx.fillStyle = MARKER[owner[i]];
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    } else if (rings && rings[i] !== NONE) {
      ctx.strokeStyle = MARKER[rings[i]];
      ctx.lineWidth = Math.max(1, cell * 0.09);
      ctx.beginPath();
      ctx.arc(cx, cy, cell * 0.26, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // The engine's best move: an outline around what it captures (lichess's arrow).
  const best = bestMove();
  if (!preview && hoverColor === null && best !== null) {
    const cells = captured(state, best);
    ctx.lineJoin = 'round';
    outline(cells, cell);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
    ctx.lineWidth = Math.max(2, cell * 0.3);
    ctx.stroke();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = Math.max(1, cell * 0.12);
    ctx.setLineDash([cell * 0.45, cell * 0.3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

/** The engine's suggestion for the position on the board, when it should be shown. */
function bestMove() {
  if (!settings.engineOn || !settings.showBest || current.state.result) return null;
  if (search.kind === 'ai' && search.node === current) return null; // the AI's own thinking
  const a = analysisOf(current);
  return a && legalMoves(current.state).includes(a.move) ? a.move : null;
}

function setPreview(p) {
  preview = p;
  const badge = $('previewBadge');
  badge.hidden = !p;
  if (p) badge.textContent = p.label;
  if (current) {
    drawBoard();
    renderScores();
  }
}

// ---------- rendering ----------

function renderScores() {
  const state = preview?.state ?? current.state;
  for (const p of [P1, P2]) {
    const n = state.counts[p];
    const k = p === P1 ? 'p1' : 'p2';
    $(`${k}Name`).textContent = analysisMode() ? `Player ${p}` : playerName(p);
    $(`${k}Swatch`).style.background = COLORS[state.active[p]].hex;
    $(`${k}Swatch`).title = COLORS[state.active[p]].name;
    $(`${k}Progress`).style.width = `${(n / CELLS) * 100}%`;
    $(`${k}Progress`).style.background = COLORS[state.active[p]].hex;
    $(`${k}Territory`).textContent = `${n} ${n === 1 ? 'cell' : 'cells'} · ${Math.max(0, TARGET_WIN - n)} to win`;
    $(`${k}Percent`).textContent = `${((n / CELLS) * 100).toFixed(1)}%`;
    const card = $(`${k}Card`);
    card.classList.toggle('to-move', !state.result && state.toMove === p);
    card.classList.toggle('winner', state.result?.winner === p);
  }
}

function renderStatus() {
  const banner = $('statusBanner');
  const { result, counts, toMove } = current.state;
  banner.className = 'status-banner';
  const viewing = !analysisMode() && current.children.length > 0;
  if (result?.winner) {
    const w = result.winner;
    banner.textContent = `${analysisMode() ? `Player ${w}` : playerName(w)} wins, ${counts[w]} – ${counts[w === P1 ? P2 : P1]}`;
    banner.classList.add('over');
  } else if (result?.draw) {
    banner.textContent = `Draw, ${counts[P1]} – ${counts[P2]}`;
    banner.classList.add('over');
  } else if (analysisMode()) {
    banner.textContent = `Analysis board · Player ${toMove} to move${current.ply === 0 ? ' (chosen at random)' : ''}`;
  } else if (viewing) {
    banner.textContent = `Viewing turn ${turnOf(current) || 0} · ${playerName(toMove)} to move · ⏭ returns to the game`;
    banner.classList.add('viewing');
  } else {
    const opening = current.ply === 0 ? ' (chosen at random)' : '';
    banner.textContent = `${playerName(toMove)} ${isAI(toMove) ? 'is thinking…' : 'to move'}${opening}`;
  }
}

function renderPicker() {
  const picker = $('colorPicker');
  const state = current.state;
  const legal = legalMoves(state);
  const a = state.result ? null : analysisOf(current);
  const best = bestMove();
  picker.replaceChildren();
  picker.classList.toggle('locked', !state.result && !analysisMode() && isAI(state.toMove));
  COLORS.forEach((col, c) => {
    const holder = [P1, P2].find((p) => state.active[p] === c);
    const line = a?.lines.find((l) => l.move === c) ?? (a?.move === c ? a : null);
    const btn = h('button', {
      type: 'button',
      class: `color-btn${c === best ? ' best' : ''}`,
      style: `--c:${col.hex};color:${textOn(col.hex)}`,
      disabled: !legal.includes(c),
      title: holder ? `Player ${holder}'s color` : `${col.name} (key ${c + 1})`,
    },
    h('span', { class: 'key' }, `${c + 1}`),
    h('span', { class: 'name' }, col.name),
    h('span', { class: 'gain' }, holder ? `P${holder}` : legal.includes(c) ? `+${previewGain(state, c)}` : ''),
    line && legal.includes(c) ? h('span', { class: 'btn-eval' }, formatEval(line.score, a.toMove)) : null);
    btn.addEventListener('click', () => humanMove(c));
    const on = () => { hoverColor = c; drawBoard(); };
    const off = () => { hoverColor = null; drawBoard(); };
    btn.addEventListener('mouseenter', on);
    btn.addEventListener('mouseleave', off);
    btn.addEventListener('focus', on);
    btn.addEventListener('blur', off);
    picker.append(btn);
  });
}

function renderEvalBar() {
  const bar = $('evalBar');
  const fill = $('evalBarFill');
  const text = $('evalBarText');
  const shown = settings.engineOn || current.review || current.state.result;
  bar.classList.toggle('off', !shown);
  const c = shown ? chancesAt(current) : null;
  const f = c === null ? 0.5 : (c + 1) / 2;
  fill.style.height = `${f * 100}%`;
  const a = current.state.result ? null : analysisOf(current);
  text.textContent = current.state.result ? (current.state.result.draw ? '½' : '') : a && shown ? formatEval(a.score, a.toMove) : '';
  text.className = `eval-bar-text ${f >= 0.5 ? 'at-p1' : 'at-p2'}`;
  bar.title = c === null ? 'Winning chances' : `P1's winning chances: ${Math.round(f * 100)}%`;
}

let shownLines = [];

function renderEngine() {
  const state = current.state;
  const a = state.result ? null : analysisOf(current);
  const evalEl = $('engineEval');
  const info = $('engineInfo');
  $('engineToggle').checked = settings.engineOn;
  $('engineName').textContent = `Areabot${threads > 1 ? ` · ${threads} threads` : ''}`;

  if (state.result) {
    evalEl.textContent = finalText(state);
    evalEl.className = `engine-eval small ${state.result.winner === P1 ? 'lead-p1' : state.result.winner === P2 ? 'lead-p2' : ''}`;
  } else if (a) {
    evalEl.textContent = formatEval(a.score, a.toMove);
    evalEl.className = `engine-eval ${leaderClass(a.score, a.toMove)}`;
  } else {
    evalEl.textContent = '–';
    evalEl.className = 'engine-eval';
  }

  const thinking = search.running && search.node === current;
  const rate = a?.ms > 0 ? ` · ${formatCount(Math.round((a.nodes / a.ms) * 1000))} nodes/s` : '';
  let status;
  if (review?.running) status = `Analyzing the game: ${review.done}/${review.total}`;
  else if (thinking && search.kind === 'ai') status = `${playerName(state.toMove)} thinking · depth ${search.depth}`;
  else if (state.result) status = `Final: ${state.counts[P1]} – ${state.counts[P2]}`;
  else if (!settings.engineOn && a) status = `Game analysis · depth ${a.depth}`;
  else if (!settings.engineOn) status = 'Analysis off · press L';
  else if (a) status = `Depth ${a.depth}${rate}${thinking ? '' : ' · done'}`;
  else status = 'Starting…';
  info.replaceChildren(thinking && settings.engineOn ? h('span', { class: 'pulse' }) : '', status);

  // Lines: every legal move with its score and expected continuation.
  const box = $('engineLines');
  shownLines = a ? (a.lines.length ? a.lines : [{ move: a.move, score: a.score, pv: a.pv }]).slice(0, settings.lines) : [];
  box.replaceChildren(...shownLines.map((line, i) => {
    const moves = h('div', { class: 'pv-moves' });
    line.pv.forEach((m, j) => {
      const ply = current.ply + j + 1;
      if (ply % 2 === 1 || j === 0) moves.append(h('span', { class: 'pv-num' }, moveNumber(ply)));
      moves.append(h('span', { class: 'pv-move', dataset: { line: i, idx: j } }, chip(m)));
    });
    return h('div', { class: 'pv-line' },
      h('span', { class: `pv-eval ${leaderClass(line.score, a.toMove)}` }, formatEval(line.score, a.toMove)),
      moves);
  }));
  box.hidden = !shownLines.length;
}

/** The parts that change while the engine is searching. */
function renderLive() {
  renderEngine();
  renderEvalBar();
  renderPicker();
  drawBoard();
  if (isMainline(current)) renderGraph();
}

// ---------- move list ----------

function moveCell(n) {
  const j = judgementOf(n);
  const e = evalAfter(n);
  return h('button', {
    type: 'button',
    class: `move-cell${n === current ? ' current' : ''}`,
    dataset: { id: n.id },
    title: `${playerName(n.player)}: ${COLORS[n.move].name}, +${n.gained} cells${j?.kind ? ` · ${j.kind}` : ''}`,
  },
  chip(n.move),
  h('span', { class: 'mc-name' }, COLORS[n.move].name),
  h('span', { class: 'mc-gain' }, `+${n.gained}`),
  j?.mark ? h('span', { class: `mark ${j.kind}` }, j.mark) : null,
  e ? h('span', { class: `mc-eval ${e.cls}` }, e.text) : null);
}

const emptyCell = (text = '') => h('span', { class: 'move-cell empty' }, text);

function inlineMove(n, numbered) {
  const j = judgementOf(n);
  return h('button', {
    type: 'button',
    class: `inline-move${n === current ? ' current' : ''}`,
    dataset: { id: n.id },
    title: `${COLORS[n.move].name}, +${n.gained}`,
  },
  numbered ? h('span', { class: 'num' }, moveNumber(n.ply)) : null,
  chip(n.move),
  j?.mark ? h('span', { class: `mark ${j.kind}` }, j.mark) : null);
}

/**
 * A variation starting at `n`, inline: each move is followed by the
 * alternatives to it, in parentheses, and numbering restarts after them.
 */
function inlineLine(n, out) {
  let numbered = true;
  for (let first = true; n; first = false, n = n.children[0]) {
    out.append(inlineMove(n, numbered || opensTurn(n)));
    numbered = false;
    const siblings = n.parent.children;
    if (!first && siblings.length > 1 && siblings[0] === n) {
      for (const alt of siblings.slice(1)) {
        const paren = h('span', { class: 'paren' });
        inlineLine(alt, paren);
        out.append(paren);
      }
      numbered = true;
    }
  }
}

function variationsOf(mainChild) {
  const alts = mainChild.parent.children.slice(1);
  if (mainChild.parent.children[0] !== mainChild || !alts.length) return null;
  return h('div', { class: 'variations' }, alts.map((alt) => {
    const line = h('div', { class: 'variation' });
    inlineLine(alt, line);
    return line;
  }));
}

/** After a mistake: what the game analysis preferred, playable. */
function commentOf(n) {
  const j = judgementOf(n);
  if (!j?.kind) return null;
  const label = j.kind[0].toUpperCase() + j.kind.slice(1);
  const best = h('span', { class: 'comment-line' });
  j.best.pv.slice(0, 8).forEach((m, k) => {
    const ply = n.ply + k;
    if (k === 0 || ply % 2 === 1) best.append(h('span', { class: 'num' }, moveNumber(ply)));
    best.append(h('span', { class: 'pv-move', dataset: { from: n.parent.id, idx: k } }, chip(m)));
  });
  return h('div', { class: `comment ${j.kind}` },
    h('span', {}, `${label}: ${formatEval(j.line.score, j.toMove)} instead of ${formatEval(j.best.score, j.toMove)}. Best was `),
    best);
}

function renderTree() {
  const el = $('moveTree');
  const line = mainline(root);
  const rows = [];
  const first = root.state.toMove;
  rows.push(h('div', { class: 'tree-head' },
    h('span', {}, ''),
    h('span', {}, h('span', { class: `marker marker-p${first}` }), ` P${first}`),
    h('span', {}, h('span', { class: `marker marker-p${3 - first}` }), ` P${3 - first}`)));
  for (let i = 1; i < line.length; i += 2) {
    const a = line[i];
    const b = line[i + 1];
    const aVars = variationsOf(a);
    if (aVars && b) {
      rows.push(h('div', { class: 'move-row' }, h('span', { class: 'turn' }, turnOf(a)), moveCell(a), emptyCell('…')));
      rows.push(commentOf(a), aVars);
      rows.push(h('div', { class: 'move-row' }, h('span', { class: 'turn' }, turnOf(b)), emptyCell('…'), moveCell(b)));
      rows.push(commentOf(b), variationsOf(b));
    } else {
      rows.push(h('div', { class: 'move-row' }, h('span', { class: 'turn' }, turnOf(a)), moveCell(a), b ? moveCell(b) : emptyCell()));
      rows.push(commentOf(a), aVars, b ? commentOf(b) : null, b ? variationsOf(b) : null);
    }
  }
  if (line.length === 1) rows.push(h('div', { class: 'tree-empty' }, 'No moves yet'));
  if (current.state.result && isMainline(current)) rows.push(h('div', { class: 'tree-result' }, `${finalText(current.state)}, ${current.state.counts[P1]} – ${current.state.counts[P2]}`));
  el.replaceChildren(...rows.filter(Boolean));

  // Keep the current move in view, scrolling only the list (the list is the
  // moves' offsetParent; its header row sticks to the top).
  const cur = el.querySelector('.current');
  if (cur) {
    const header = el.querySelector('.tree-head')?.offsetHeight ?? 0;
    const top = cur.offsetTop;
    if (top - header < el.scrollTop) el.scrollTop = top - header - 4;
    else if (top + cur.offsetHeight > el.scrollTop + el.clientHeight) el.scrollTop = top + cur.offsetHeight - el.clientHeight + 4;
  } else if (current === lineFrom(root).at(-1)) {
    el.scrollTop = el.scrollHeight;
  }
}

function renderActions() {
  const game = !analysisMode();
  const unreviewed = mainline(root).some((n) => !n.state.result && !n.review);
  $('analyzeBtn').hidden = review?.running || !unreviewed || mainline(root).length < 2;
  $('analyzeBtn').textContent = review && !review.running ? 'Analyze new moves' : 'Analyze game';
  $('resumeBtn').hidden = !(game && current.children.length && !current.state.result && isAI(current.state.toMove));
  $('promoteBtn').hidden = !(analysisMode() && !isMainline(current));
  $('deleteBtn').hidden = !(analysisMode() && current.parent);
  $('firstBtn').disabled = $('prevBtn').disabled = !current.parent;
  $('nextBtn').disabled = $('lastBtn').disabled = !current.children.length;
  $('aiTimeGroup').hidden = analysisMode();
  renderReviewProgress();
}

function renderReviewProgress() {
  const box = $('reviewProgress');
  box.hidden = !review?.running;
  if (!review?.running) return;
  $('reviewProgressFill').style.width = `${(review.done / Math.max(1, review.total)) * 100}%`;
  $('reviewProgressText').textContent = `Analyzing ${review.done}/${review.total}`;
}

// ---------- game graph and summary ----------

function renderSummary() {
  const box = $('reviewSummary');
  const line = mainline(root).slice(1);
  const judged = line.map((n) => ({ n, j: judgementOf(n) })).filter((x) => x.j);
  if (!judged.length) {
    box.replaceChildren();
    return;
  }
  box.replaceChildren(...[P1, P2].map((p) => {
    const mine = judged.filter((x) => x.n.player === p);
    const acc = mine.length ? mine.reduce((s, x) => s + x.j.accuracy, 0) / mine.length : null;
    const counts = ['inaccuracy', 'mistake', 'blunder'].map((kind) => {
      const of = mine.filter((x) => x.j.kind === kind).map((x) => x.n);
      const mark = { inaccuracy: '?!', mistake: '?', blunder: '??' }[kind];
      const btn = h('button', {
        type: 'button', class: `count ${kind}`, disabled: !of.length, title: `${of.length} ${kind}${of.length === 1 ? '' : kind === 'inaccuracy' ? '' : 's'}: next`,
      }, `${of.length}`, h('span', { class: `mark ${kind}` }, mark));
      btn.addEventListener('click', () => goTo(of.find((n) => n.ply > current.ply) ?? of[0]));
      return btn;
    });
    return h('div', { class: 'summary-row' },
      h('span', { class: `marker marker-p${p}` }),
      h('span', { class: 'summary-name' }, `P${p}`),
      h('span', { class: 'summary-acc', title: 'Average per-move accuracy (lichess formula)' }, acc === null ? '–' : `${Math.round(acc)}% accuracy`),
      counts);
  }));
}

let graphPoints = [];

function renderGraph() {
  const panel = $('reviewPanel');
  const line = mainline(root);
  graphPoints = line.map((n) => ({ n, c: chancesAt(n) }));
  const known = graphPoints.filter((p) => p.c !== null);
  panel.hidden = known.length < 2 && !review;
  if (panel.hidden) return;
  renderSummary();

  const svg = $('evalGraph');
  const W = Math.max(200, $('graphWrap').clientWidth);
  const H = 120;
  const pad = { l: 26, r: 8, t: 8, b: 8 };
  const n = Math.max(1, line.length - 1);
  const x = (k) => pad.l + (k / n) * (W - pad.l - pad.r);
  const y = (c) => pad.t + ((1 - c) / 2) * (H - pad.t - pad.b);
  const mid = y(0);
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('width', W);
  svg.setAttribute('height', H);

  const pts = known.map((p) => [x(p.n.ply), y(p.c)]);
  const path = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join('');
  const area = pts.length ? `M${pts[0][0]},${mid}${pts.map(([px, py]) => `L${px.toFixed(1)},${py.toFixed(1)}`).join('')}L${pts.at(-1)[0]},${mid}Z` : '';
  const dots = graphPoints.map((p) => {
    const j = judgementOf(p.n);
    if (!j?.kind || p.c === null) return '';
    return `<circle cx="${x(p.n.ply)}" cy="${y(p.c)}" r="4" fill="${JUDGEMENT_COLOR[j.kind]}" class="g-dot"/>`;
  }).join('');
  const curC = chancesAt(current);
  const cur = isMainline(current)
    ? `<line class="g-current" x1="${x(current.ply)}" x2="${x(current.ply)}" y1="${pad.t}" y2="${H - pad.b}"/>${curC !== null ? `<circle class="g-current-dot" cx="${x(current.ply)}" cy="${y(curC)}" r="4"/>` : ''}`
    : '';
  svg.innerHTML = `
    <defs>
      <clipPath id="gTop"><rect x="0" y="0" width="${W}" height="${mid}"/></clipPath>
      <clipPath id="gBottom"><rect x="0" y="${mid}" width="${W}" height="${H - mid}"/></clipPath>
    </defs>
    <path class="g-area-p1" d="${area}" clip-path="url(#gTop)"/>
    <path class="g-area-p2" d="${area}" clip-path="url(#gBottom)"/>
    <line class="g-mid" x1="${pad.l}" x2="${W - pad.r}" y1="${mid}" y2="${mid}"/>
    <text class="g-label" x="2" y="${pad.t + 8}">P1</text>
    <text class="g-label" x="2" y="${mid + 4}">50%</text>
    <text class="g-label" x="2" y="${H - pad.b}">P2</text>
    <path class="g-line" d="${path}"/>
    ${cur}${dots}
    <line class="g-cross" id="gCross" x1="0" x2="0" y1="${pad.t}" y2="${H - pad.b}" visibility="hidden"/>`;
  svg.dataset.geom = JSON.stringify({ W, n, l: pad.l, r: pad.r });
}

function graphIndexAt(evt) {
  const svg = $('evalGraph');
  const g = JSON.parse(svg.dataset.geom ?? 'null');
  if (!g) return -1;
  const rect = svg.getBoundingClientRect();
  const px = ((evt.clientX - rect.left) / rect.width) * g.W;
  return Math.max(0, Math.min(g.n, Math.round(((px - g.l) / (g.W - g.l - g.r)) * g.n)));
}

function onGraphMove(evt) {
  const k = graphIndexAt(evt);
  const p = graphPoints[k];
  const tip = $('graphTip');
  const cross = $('gCross');
  if (!p || !cross) return;
  const g = JSON.parse($('evalGraph').dataset.geom);
  const cx = g.l + (k / g.n) * (g.W - g.l - g.r);
  cross.setAttribute('x1', cx);
  cross.setAttribute('x2', cx);
  cross.setAttribute('visibility', 'visible');
  const value = p.c === null ? 'not analysed' : `${Math.round(((p.c + 1) / 2) * 100)}% P1`;
  const e = p.n.parent ? evalAfter(p.n) : null;
  const j = judgementOf(p.n);
  const what = p.n.parent ? `${moveNumber(p.n.ply)} ${COLORS[p.n.move].name} (P${p.n.player})${j?.kind ? ` · ${j.kind}` : ''}` : 'Start';
  tip.replaceChildren(h('strong', {}, `${value}${e ? `  ${e.text}` : ''}`), h('div', {}, what));
  tip.hidden = false;
  const wrap = $('graphWrap').getBoundingClientRect();
  const left = Math.min(Math.max(0, cx - 60), wrap.width - 130);
  tip.style.left = `${left}px`;
}

function hideGraphTip() {
  $('graphTip').hidden = true;
  $('gCross')?.setAttribute('visibility', 'hidden');
}

function render() {
  renderScores();
  renderStatus();
  renderPicker();
  renderEngine();
  renderEvalBar();
  renderTree();
  renderActions();
  renderGraph();
  drawBoard();
}

// ---------- context menu ----------

function openMenu(node, evt) {
  if (!analysisMode() || !node) return;
  evt.preventDefault();
  menuNode = node;
  const menu = $('contextMenu');
  menu.querySelector('[data-action="promote"]').hidden = isMainline(node);
  menu.hidden = false;
  menu.style.left = `${Math.min(evt.clientX, window.innerWidth - 180)}px`;
  menu.style.top = `${evt.clientY}px`;
}

const closeMenu = () => { $('contextMenu').hidden = true; menuNode = null; };

// ---------- records ----------

function setRecordMsg(text, ok = true) {
  const el = $('recordMsg');
  el.textContent = text;
  el.className = `record-msg ${ok ? 'ok' : 'err'}`;
}

function copyRecord() {
  const text = JSON.stringify(toRecord(root));
  const area = $('recordText');
  area.value = text;
  area.select();
  navigator.clipboard?.writeText(text).then(
    () => setRecordMsg('Copied the main line.'),
    () => setRecordMsg('Select the text above and copy it.'),
  ) ?? setRecordMsg('Select the text above and copy it.');
}

function loadRecord(text) {
  try {
    const newRoot = fromRecord(text);
    $('modeSelect').value = 'analysis';
    startGame(newRoot);
    goTo(lineFrom(root).at(-1));
    setRecordMsg(`Loaded ${mainline(root).length - 1} moves; Player ${root.state.toMove} moved first.`);
  } catch (e) {
    setRecordMsg(e.message, false);
  }
}

// ---------- wiring ----------

$('restartBtn').addEventListener('click', newGame);
$('initSelect').addEventListener('change', newGame);
$('modeSelect').addEventListener('change', () => {
  // A game continues along the path to the position on the board.
  if (!analysisMode()) makeMainline(current);
  refresh();
});
$('timeSelect').addEventListener('change', refresh);

$('engineToggle').addEventListener('change', (e) => {
  settings.engineOn = e.target.checked;
  saveSettings();
  refresh();
});
$('engineSettingsBtn').addEventListener('click', () => {
  const box = $('engineSettings');
  box.hidden = !box.hidden;
  $('engineSettingsBtn').setAttribute('aria-expanded', String(!box.hidden));
});
$('linesSelect').value = String(settings.lines);
$('analysisTimeSelect').value = String(settings.analysisTime);
$('showBestToggle').checked = settings.showBest;
$('reviewTimeSelect').value = String(settings.reviewTime);
$('linesSelect').addEventListener('change', (e) => { settings.lines = Number(e.target.value); saveSettings(); refresh(); });
$('analysisTimeSelect').addEventListener('change', (e) => { settings.analysisTime = Number(e.target.value); saveSettings(); refresh(); });
$('showBestToggle').addEventListener('change', (e) => { settings.showBest = e.target.checked; saveSettings(); renderLive(); });
$('reviewTimeSelect').addEventListener('change', (e) => { settings.reviewTime = Number(e.target.value); saveSettings(); });

// Engine lines: hover previews the position, click plays the line there.
$('engineLines').addEventListener('mouseover', (e) => {
  const mv = e.target.closest('.pv-move');
  if (!mv) return;
  const line = shownLines[Number(mv.dataset.line)];
  const idx = Number(mv.dataset.idx);
  if (!line) return;
  const state = cloneState(current.state);
  for (const m of line.pv.slice(0, idx + 1)) applyMove(state, m);
  const ply = current.ply + idx + 1;
  setPreview({ state, label: `Line ${Number(mv.dataset.line) + 1} · after ${moveNumber(ply)} ${COLORS[line.pv[idx]].name}` });
});
$('engineLines').addEventListener('mouseleave', () => setPreview(null));
$('engineLines').addEventListener('click', (e) => {
  const mv = e.target.closest('.pv-move');
  if (!mv) return;
  playLine(shownLines[Number(mv.dataset.line)], Number(mv.dataset.idx));
});

// Move list: click to go there; right-click for variation actions.
$('moveTree').addEventListener('click', (e) => {
  const suggested = e.target.closest('.comment .pv-move');
  if (suggested) {
    // The line the game analysis preferred: play it from before the mistake.
    if (!analysisMode()) $('modeSelect').value = 'analysis';
    let n = findById(root, Number(suggested.dataset.from));
    for (const m of (n?.review?.lines[0]?.pv ?? []).slice(0, Number(suggested.dataset.idx) + 1)) n = play(n, m);
    goTo(n);
    return;
  }
  const btn = e.target.closest('[data-id]');
  if (btn) goTo(findById(root, Number(btn.dataset.id)));
});
$('moveTree').addEventListener('contextmenu', (e) => {
  const btn = e.target.closest('[data-id]');
  if (btn) openMenu(findById(root, Number(btn.dataset.id)), e);
});
$('contextMenu').addEventListener('click', (e) => {
  const action = e.target.closest('[data-action]')?.dataset.action;
  const node = menuNode;
  closeMenu();
  if (!node) return;
  if (action === 'promote') promote(node);
  if (action === 'delete') deleteFrom(node);
});
window.addEventListener('click', (e) => { if (!e.target.closest('#contextMenu')) closeMenu(); });

$('analyzeBtn').addEventListener('click', analyzeGame);
$('reviewCancelBtn').addEventListener('click', stopReview);
$('resumeBtn').addEventListener('click', resume);
$('promoteBtn').addEventListener('click', () => promote(current));
$('deleteBtn').addEventListener('click', () => deleteFrom(current));
$('firstBtn').addEventListener('click', () => goTo(root));
$('prevBtn').addEventListener('click', () => goTo(current.parent));
$('nextBtn').addEventListener('click', () => goTo(current.children[0]));
$('lastBtn').addEventListener('click', () => goTo(lineFrom(current).at(-1)));
$('recordBtn').addEventListener('click', () => {
  $('recordPanel').hidden = !$('recordPanel').hidden;
  setRecordMsg('');
});
$('copyRecordBtn').addEventListener('click', copyRecord);
$('loadRecordBtn').addEventListener('click', () => loadRecord($('recordText').value));
$('recordFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const text = await file.text();
  $('recordText').value = text;
  loadRecord(text);
  e.target.value = '';
});

const graph = $('evalGraph');
graph.addEventListener('pointermove', onGraphMove);
graph.addEventListener('pointerleave', hideGraphTip);
graph.addEventListener('click', (e) => {
  const p = graphPoints[graphIndexAt(e)];
  if (p) goTo(p.n);
});

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    e.shiftKey ? takeforward() : takeback();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const keys = {
    ArrowLeft: () => goTo(current.parent),
    ArrowRight: () => goTo(current.children[0]),
    ArrowUp: () => goTo(root),
    Home: () => goTo(root),
    ArrowDown: () => goTo(lineFrom(current).at(-1)),
    End: () => goTo(lineFrom(current).at(-1)),
    ' ': () => { const best = bestMove(); if (best !== null) humanMove(best); },
    l: () => { settings.engineOn = !settings.engineOn; saveSettings(); refresh(); },
    Escape: () => { closeMenu(); setPreview(null); },
  };
  if (keys[e.key]) {
    e.preventDefault();
    keys[e.key]();
    return;
  }
  const n = Number(e.key);
  if (n >= 1 && n <= COLORS.length) humanMove(n - 1);
});

new ResizeObserver(resizeCanvas).observe(canvas.parentElement);
new ResizeObserver(() => { if (root) renderGraph(); }).observe($('graphWrap'));
newGame();
resizeCanvas();
