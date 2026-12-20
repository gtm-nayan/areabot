import {
  WIDTH, HEIGHT, CELLS, TARGET_WIN, COLORS, P1, P2, NONE,
  generateGrid, createGame, cloneState, applyMove, legalMoves, previewGain,
} from '../engine/board.js';

const $ = (id) => document.getElementById(id);
const canvas = $('boardCanvas');
const ctx = canvas.getContext('2d');
const picker = $('colorPicker');
const PLAYER_NAME = { [P1]: 'Player 1', [P2]: 'Player 2' };
const MARKER = { [P1]: '#ffffff', [P2]: '#111111' };

// Game record: initial state + list of moves. Current state is derived from it.
let initial;          // state at move 0
let state;            // current state
let moves = [];       // [{ player, color, gained }]
let redoStack = [];   // moves undone, most recent last
let hoverColor = null;

function newGame() {
  const grid = generateGrid($('initSelect').value);
  const first = Math.random() < 0.5 ? P1 : P2;
  initial = createGame(grid, first);
  state = cloneState(initial);
  moves = [];
  redoStack = [];
  hoverColor = null;
  render();
}

function play(color, { keepRedo = false } = {}) {
  if (!legalMoves(state).includes(color)) return;
  const player = state.toMove;
  const gained = applyMove(state, color);
  moves.push({ player, color, gained });
  if (!keepRedo) redoStack = [];
  hoverColor = null;
  render();
}

function undo() {
  if (!moves.length) return;
  redoStack.push(moves.pop());
  state = cloneState(initial);
  for (const m of moves) applyMove(state, m.color);
  hoverColor = null;
  render();
}

function redo() {
  const m = redoStack.pop();
  if (m) play(m.color, { keepRedo: true });
}

// ---------- rendering ----------

/** Black or white text, whichever reads better on `hex`. */
function textOn(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#000' : '#fff';
}

function resizeCanvas() {
  const cssWidth = canvas.parentElement.clientWidth;
  const cssHeight = (cssWidth * HEIGHT) / WIDTH;
  const dpr = window.devicePixelRatio || 1;
  canvas.style.height = `${cssHeight}px`;
  canvas.width = Math.round(cssWidth * dpr);
  canvas.height = Math.round(cssHeight * dpr);
  drawBoard();
}

function drawBoard() {
  if (!state) return;
  const cell = canvas.width / WIDTH;
  const { grid, owner, active } = state;

  // Preview: cells the hovered color would capture for the side to move.
  let preview = null;
  if (hoverColor !== null && legalMoves(state).includes(hoverColor)) {
    const next = cloneState(state);
    applyMove(next, hoverColor);
    preview = next.owner;
  }

  const colorOf = (i) => (owner[i] === NONE ? grid[i] : active[owner[i]]);

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < CELLS; i++) {
    const x = (i % WIDTH) * cell;
    const y = Math.floor(i / WIDTH) * cell;
    ctx.fillStyle = COLORS[colorOf(i)].hex;
    ctx.fillRect(x, y, cell + 0.5, cell + 0.5);
  }

  // Territory borders: draw an edge wherever ownership changes.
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

  // Ownership markers (and hover preview rings).
  const r = cell * 0.14;
  for (let i = 0; i < CELLS; i++) {
    const cx = (i % WIDTH) * cell + cell / 2;
    const cy = Math.floor(i / WIDTH) * cell + cell / 2;
    if (owner[i] !== NONE) {
      ctx.fillStyle = MARKER[owner[i]];
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    } else if (preview && preview[i] !== NONE) {
      ctx.strokeStyle = MARKER[preview[i]];
      ctx.lineWidth = Math.max(1, cell * 0.09);
      ctx.beginPath();
      ctx.arc(cx, cy, cell * 0.26, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}

function renderScores() {
  for (const p of [P1, P2]) {
    const n = state.counts[p];
    const k = p === P1 ? 'p1' : 'p2';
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
  const { result, counts } = state;
  banner.className = 'status-banner';
  if (result?.winner) {
    const w = result.winner;
    const l = w === P1 ? P2 : P1;
    banner.textContent = `${PLAYER_NAME[w]} wins, ${counts[w]} – ${counts[l]}`;
    banner.classList.add('over');
  } else if (result?.draw) {
    banner.textContent = `Draw, ${counts[P1]} – ${counts[P2]}`;
    banner.classList.add('over');
  } else {
    const opening = moves.length === 0 ? ' (chosen at random)' : '';
    banner.textContent = `${PLAYER_NAME[state.toMove]} to move${opening}`;
    banner.classList.add(state.toMove === P1 ? 'turn-p1' : 'turn-p2');
  }
}

function renderPicker() {
  const legal = legalMoves(state);
  picker.replaceChildren();
  COLORS.forEach((col, c) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'color-btn';
    btn.style.setProperty('--c', col.hex);
    btn.style.color = textOn(col.hex);
    btn.disabled = !legal.includes(c);
    const holder = [P1, P2].find((p) => state.active[p] === c);
    const detail = holder
      ? (holder === P1 ? 'P1' : 'P2')
      : legal.includes(c) ? `+${previewGain(state, c)}` : '';
    btn.innerHTML = `<span class="key">${c + 1}</span><span class="name">${col.name}</span><span class="gain">${detail}</span>`;
    btn.title = holder ? `${PLAYER_NAME[holder]}'s active color` : `${col.name} (key ${c + 1})`;
    btn.addEventListener('click', () => play(c));
    btn.addEventListener('mouseenter', () => { hoverColor = c; drawBoard(); });
    btn.addEventListener('mouseleave', () => { hoverColor = null; drawBoard(); });
    btn.addEventListener('focus', () => { hoverColor = c; drawBoard(); });
    btn.addEventListener('blur', () => { hoverColor = null; drawBoard(); });
    picker.append(btn);
  });
}

function renderLog() {
  const log = $('moveLog');
  log.replaceChildren(...moves.map((m) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="marker marker-p${m.player}"></span>`
      + `<span class="log-player">P${m.player}</span>`
      + `<span class="log-swatch" style="background:${COLORS[m.color].hex}"></span>`
      + `<span class="log-color">${COLORS[m.color].name}</span>`
      + `<span class="log-gain">+${m.gained}</span>`;
    return li;
  }));
  if (!moves.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No moves yet';
    log.append(li);
  }
  log.scrollTop = log.scrollHeight;
  $('undoBtn').disabled = !moves.length;
  $('redoBtn').disabled = !redoStack.length;
}

function render() {
  renderScores();
  renderStatus();
  renderPicker();
  renderLog();
  drawBoard();
}

// ---------- wiring ----------

$('restartBtn').addEventListener('click', newGame);
$('initSelect').addEventListener('change', newGame);
$('undoBtn').addEventListener('click', undo);
$('redoBtn').addEventListener('click', redo);

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLSelectElement) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    e.shiftKey ? redo() : undo();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const n = Number(e.key);
  if (n >= 1 && n <= COLORS.length) play(n - 1);
});

new ResizeObserver(resizeCanvas).observe(canvas.parentElement);
newGame();
resizeCanvas();
