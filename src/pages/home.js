// Home page: quick-start tiles (with options for side and board), joining
// an online game, the pixel logo and the animated "how to play" steps.

import { $ } from '../game/dom.js';
import { BOARDS, newRoomCode, parseInvite, remoteUrl } from '../game/links.js';
import { COLORS } from '../engine/board.js';

const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const HEX = COLORS.map((c) => c.hex);

// ---------- options and tiles ----------

const STORE = 'areabot.options';
const options = { side: 'random', board: 'random' };
try {
  Object.assign(options, JSON.parse(localStorage.getItem(STORE)) ?? {});
} catch {
  // ignore a broken entry
}
if (!['random', '1', '2'].includes(options.side)) options.side = 'random';
if (!BOARDS.includes(options.board)) options.board = 'random';

function renderOptions() {
  for (const group of document.querySelectorAll('.segmented')) {
    for (const b of group.querySelectorAll('button')) {
      b.setAttribute('aria-pressed', String(b.dataset.value === options[group.dataset.option]));
    }
  }
  const side = { random: 'Either side', 1: 'Player 1', 2: 'Player 2' }[options.side];
  const board = options.board === 'random' ? 'random board' : 'half + rotate board';
  $('optionsSummary').textContent = `${side} · ${board}`;
  // Tiles are links, so they open in a new tab too; keep their URLs current.
  for (const tile of document.querySelectorAll('a.tile[data-mode]')) {
    const q = new URLSearchParams({ mode: tile.dataset.mode });
    if (tile.dataset.level) q.set('level', tile.dataset.level);
    if (tile.dataset.mode === 'ai') q.set('side', options.side);
    q.set('board', options.board);
    tile.href = `play.html?${q}`;
  }
}

for (const group of document.querySelectorAll('.segmented')) {
  group.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    options[group.dataset.option] = b.dataset.value;
    localStorage.setItem(STORE, JSON.stringify(options));
    renderOptions();
  });
}

$('optionsToggle').addEventListener('click', () => {
  const open = $('optionsPanel').hidden;
  $('optionsPanel').hidden = !open;
  $('optionsToggle').setAttribute('aria-expanded', String(open));
});

$('onlineTile').addEventListener('click', () => {
  location.href = remoteUrl(newRoomCode(), options.board);
});

$('joinForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const invite = parseInvite(String(new FormData(e.target).get('invite')));
  if (!invite) {
    $('joinMsg').textContent = 'That is not a game link or room code.';
    return;
  }
  location.href = remoteUrl(invite.room, invite.board);
});

renderOptions();

// ---------- the pixel logo ----------

// A 3×5 font, just the letters of the name.
const FONT = {
  A: ['.#.', '#.#', '###', '#.#', '#.#'],
  R: ['##.', '#.#', '##.', '#.#', '#.#'],
  E: ['###', '#..', '##.', '#..', '###'],
  B: ['##.', '#.#', '##.', '#.#', '##.'],
  O: ['###', '#.#', '#.#', '#.#', '###'],
  T: ['###', '.#.', '.#.', '.#.', '.#.'],
};

/** Size `canvas` to `w` × `h` CSS pixels at the screen's resolution; returns its context. */
function setup(canvas, w, h) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.aspectRatio = `${w} / ${h}`;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  return ctx;
}

function logo() {
  const canvas = $('logo');
  const word = 'AREABOT';
  const cols = word.length * 4 - 1;
  const rows = 5;
  const cell = 14;
  const gap = 2;
  const pad = 12;
  const w = pad * 2 + cols * cell + (cols - 1) * gap;
  const h = pad * 2 + rows * cell + (rows - 1) * gap;
  const ctx = setup(canvas, w, h);
  canvas.style.borderRadius = '10px';

  const lit = []; // { x, y, letter }
  [...word].forEach((ch, k) => {
    FONT[ch].forEach((line, y) => {
      [...line].forEach((px, x) => { if (px === '#') lit.push({ x: k * 4 + x, y, letter: k }); });
    });
  });
  const litAt = new Map(lit.map((p) => [`${p.x},${p.y}`, p]));

  let shift = 0; // which color each letter starts from; a click moves it on
  let start = 0;
  const STEP = 28; // ms per cell of distance from the bottom-left corner

  function frame(now) {
    const t = still ? Infinity : now - start;
    ctx.fillStyle = '#262421';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const p = litAt.get(`${x},${y}`);
        const reached = t >= (x + (rows - 1 - y)) * STEP;
        ctx.fillStyle = p && reached ? HEX[(p.letter + shift) % HEX.length] : '#36332f';
        const px = pad + x * (cell + gap);
        const py = pad + y * (cell + gap);
        ctx.beginPath();
        ctx.roundRect(px, py, cell, cell, 3);
        ctx.fill();
      }
    }
    if (t < (cols + rows) * STEP) requestAnimationFrame(frame);
  }
  const flood = () => {
    start = performance.now();
    requestAnimationFrame(frame);
  };
  canvas.addEventListener('click', () => {
    shift++;
    flood();
  });
  flood();
}

// ---------- small boards for "how to play" ----------

const MARKER = { 1: '#ffffff', 2: '#111111' };

/** A small game board: P1 floods from the bottom-left, P2 from the top-right. */
class Mini {
  constructor(canvas, w = 12, h = 8, cell = 20) {
    Object.assign(this, { canvas, w, h, cell });
    this.ctx = setup(canvas, w * cell, h * cell);
    this.reset();
  }

  reset() {
    const { w, h } = this;
    const n = w * h;
    this.grid = Array.from({ length: n }, () => Math.floor(Math.random() * 5));
    this.p1 = (h - 1) * w;
    this.p2 = w - 1;
    while (this.grid[this.p2] === this.grid[this.p1]) this.grid[this.p2] = Math.floor(Math.random() * 5);
    this.owner = new Array(n).fill(0);
    this.owner[this.p1] = 1;
    this.owner[this.p2] = 2;
    this.active = { 1: this.grid[this.p1], 2: this.grid[this.p2] };
    this.flood(1, this.active[1]);
    this.flood(2, this.active[2]);
  }

  neighbors(i) {
    const { w, h } = this;
    const x = i % w;
    const out = [];
    if (x > 0) out.push(i - 1);
    if (x < w - 1) out.push(i + 1);
    if (i >= w) out.push(i - w);
    if (i < (h - 1) * w) out.push(i + w);
    return out;
  }

  /** Cells `player` would take with `color`. */
  captures(player, color) {
    const taken = new Set();
    const queue = [];
    this.owner.forEach((o, i) => { if (o === player) queue.push(i); });
    while (queue.length) {
      const i = queue.pop();
      for (const j of this.neighbors(i)) {
        if (!this.owner[j] && this.grid[j] === color && !taken.has(j)) {
          taken.add(j);
          queue.push(j);
        }
      }
    }
    return taken;
  }

  flood(player, color) {
    this.active[player] = color;
    const taken = this.captures(player, color);
    for (const i of taken) this.owner[i] = player;
    return taken.size;
  }

  legal() {
    return [0, 1, 2, 3, 4].filter((c) => c !== this.active[1] && c !== this.active[2]);
  }

  /** The legal color that takes the most (ties at random). */
  greedy(player) {
    let best = [];
    let most = -1;
    for (const c of this.legal()) {
      const g = this.captures(player, c).size;
      if (g > most) { most = g; best = [c]; } else if (g === most) best.push(c);
    }
    return best[Math.floor(Math.random() * best.length)];
  }

  count(player) {
    return this.owner.filter((o) => o === player).length;
  }

  draw(rings = null) {
    const { ctx, w, h, cell, owner, grid, active } = this;
    for (let i = 0; i < w * h; i++) {
      ctx.fillStyle = HEX[owner[i] ? active[owner[i]] : grid[i]];
      ctx.fillRect((i % w) * cell, Math.floor(i / w) * cell, cell + 0.5, cell + 0.5);
    }
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < w * h; i++) {
      const x = (i % w) * cell;
      const y = Math.floor(i / w) * cell;
      if (i % w < w - 1 && owner[i] !== owner[i + 1] && (owner[i] || owner[i + 1])) {
        ctx.moveTo(x + cell, y);
        ctx.lineTo(x + cell, y + cell);
      }
      if (i < (h - 1) * w && owner[i] !== owner[i + w] && (owner[i] || owner[i + w])) {
        ctx.moveTo(x, y + cell);
        ctx.lineTo(x + cell, y + cell);
      }
    }
    ctx.stroke();
    for (let i = 0; i < w * h; i++) {
      const cx = (i % w) * cell + cell / 2;
      const cy = Math.floor(i / w) * cell + cell / 2;
      if (owner[i]) {
        ctx.fillStyle = MARKER[owner[i]];
        ctx.beginPath();
        ctx.arc(cx, cy, cell * 0.14, 0, Math.PI * 2);
        ctx.fill();
      } else if (rings?.has(i)) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx, cy, cell * 0.28, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }
}

/** Run `tick` every `ms` while the page is visible (once, if motion is reduced). */
function every(ms, tick) {
  tick();
  if (still) return;
  setInterval(() => { if (document.visibilityState === 'visible') tick(); }, ms);
}

// 1. Pick a color: the three legal colors take turns being "hovered".
function stepPick() {
  const board = new Mini($('step1'));
  const picks = $('step1Picks');
  const chips = HEX.map((hex) => {
    const s = document.createElement('span');
    s.style.setProperty('--c', hex);
    picks.append(s);
    return s;
  });
  // A few greedy turns in, so both territories have some shape.
  for (let k = 0; k < 3; k++) { board.flood(1, board.greedy(1)); board.flood(2, board.greedy(2)); }
  let k = 0;
  every(1300, () => {
    const legal = board.legal();
    const c = legal[k++ % legal.length];
    chips.forEach((chip, i) => {
      chip.className = legal.includes(i) ? (i === c ? 'pick' : '') : 'off';
    });
    board.draw(board.captures(1, c));
  });
}

// 2. Flood: P1 alone takes the best color, turn after turn.
function stepFlood() {
  const board = new Mini($('step2'));
  const score = $('step2Score');
  let pause = 0;
  board.draw();
  score.textContent = 'Your territory: bottom-left';
  every(950, () => {
    if (pause > 0) {
      if (--pause === 0) {
        board.reset();
        board.draw();
        score.textContent = 'Your territory: bottom-left';
      }
      return;
    }
    const c = board.greedy(1);
    const got = board.flood(1, c);
    board.draw();
    score.innerHTML = `${COLORS[c].name}: <strong>+${got}</strong> cells`;
    if (board.count(1) > board.owner.length * 0.6 || got === 0) pause = 3; // done, or boxed in
  });
}

// 3. Own more than half: both sides flood until one passes half.
function stepRace() {
  const board = new Mini($('step3'));
  const score = $('step3Score');
  const half = board.owner.length / 2;
  let turn = 1;
  let turns = 0;
  let pause = 0;
  const show = () => {
    score.innerHTML = `P1 <strong>${board.count(1)}</strong> · P2 <strong>${board.count(2)}</strong> of ${board.owner.length}`;
  };
  board.draw();
  show();
  every(600, () => {
    if (pause > 0) {
      if (--pause === 0) {
        board.reset();
        turn = 1;
        turns = 0;
        board.draw();
        show();
      }
      return;
    }
    board.flood(turn, board.greedy(turn));
    board.draw();
    show();
    for (const p of [1, 2]) {
      if (board.count(p) > half) {
        score.innerHTML = `<strong>Player ${p} wins</strong> with ${board.count(p)} of ${board.owner.length}`;
        pause = 4;
      }
    }
    if (!pause && !board.owner.includes(0)) {
      score.innerHTML = '<strong>A draw</strong>: half each';
      pause = 4;
    }
    if (!pause && ++turns > 80) pause = 1; // a safety net: start over
    turn = turn === 1 ? 2 : 1;
  });
}

logo();
stepPick();
stepFlood();
stepRace();
