// Core rules for Areabot: board setup, legal moves, move application, scoring.
// Pure logic, no DOM. See README.md for the rules this implements.

export const WIDTH = 40;
export const HEIGHT = 27;
export const CELLS = WIDTH * HEIGHT; // 1080
export const TARGET_WIN = Math.floor(CELLS / 2) + 1; // 541

export const COLORS = [
  // Palette sampled from area.png.
  { name: 'Blue', letter: 'B', hex: '#3c32ff' },
  { name: 'Yellow', letter: 'Y', hex: '#ecec01' },
  { name: 'Green', letter: 'G', hex: '#1ef02d' },
  { name: 'Purple', letter: 'P', hex: '#be0cf0' },
  { name: 'Red', letter: 'R', hex: '#ff1e1e' },
];
export const NUM_COLORS = COLORS.length;

export const P1 = 1;
export const P2 = 2;
export const NONE = 0;

// P1 bottom-left, P2 top-right.
export const START = {
  [P1]: (HEIGHT - 1) * WIDTH,
  [P2]: WIDTH - 1,
};

export const opponent = (p) => (p === P1 ? P2 : P1);

export function neighbors(i) {
  const x = i % WIDTH;
  const out = [];
  if (x > 0) out.push(i - 1);
  if (x < WIDTH - 1) out.push(i + 1);
  if (i >= WIDTH) out.push(i - WIDTH);
  if (i < CELLS - WIDTH) out.push(i + WIDTH);
  return out;
}

/** Generate a grid of color indices. `rng` returns floats in [0, 1). */
export function generateGrid(init = 'random', rng = Math.random) {
  const grid = new Uint8Array(CELLS);
  const pick = () => Math.floor(rng() * NUM_COLORS);
  if (init === 'half-rotate') {
    // Fill the first half, mirror it by 180° rotation (cell i <-> CELLS-1-i).
    for (let i = 0; i < CELLS / 2; i++) {
      grid[i] = pick();
      grid[CELLS - 1 - i] = grid[i];
    }
  } else {
    for (let i = 0; i < CELLS; i++) grid[i] = pick();
  }
  // Corner colors must differ. Rotation always makes them equal, so this
  // nudges P2's corner (the only asymmetric cell in half-rotate mode).
  if (grid[START[P1]] === grid[START[P2]]) {
    grid[START[P2]] = (grid[START[P2]] + 1 + Math.floor(rng() * (NUM_COLORS - 1))) % NUM_COLORS;
  }
  return grid;
}

/**
 * Capture every unowned cell connected to `player`'s territory through
 * cells of `color`. Mutates state.owner and state.counts; returns cells gained.
 */
function captureFrom(state, player, color, seeds) {
  const { grid, owner } = state;
  const queue = [];
  for (const s of seeds) {
    for (const n of neighbors(s)) {
      if (owner[n] === NONE && grid[n] === color) {
        owner[n] = player;
        queue.push(n);
      }
    }
  }
  for (let q = 0; q < queue.length; q++) {
    for (const n of neighbors(queue[q])) {
      if (owner[n] === NONE && grid[n] === color) {
        owner[n] = player;
        queue.push(n);
      }
    }
  }
  state.counts[player] += queue.length;
  return queue.length;
}

/** Create a new game state from a grid. `first` is the player to move first. */
export function createGame(grid, first = P1) {
  if (grid.length !== CELLS) throw new Error(`grid must have ${CELLS} cells`);
  const state = {
    grid: Uint8Array.from(grid),
    owner: new Uint8Array(CELLS),
    active: { [P1]: grid[START[P1]], [P2]: grid[START[P2]] },
    counts: { [P1]: 0, [P2]: 0 },
    toMove: first,
    result: null, // null | { winner: P1 | P2 } | { draw: true }
  };
  if (state.active[P1] === state.active[P2]) throw new Error('corner colors must differ');
  for (const p of [P1, P2]) {
    const s = START[p];
    state.owner[s] = p;
    state.counts[p] = 1;
    captureFrom(state, p, state.active[p], [s]);
  }
  state.result = evaluate(state);
  return state;
}

export function cloneState(state) {
  return {
    grid: state.grid, // immutable, shared
    owner: Uint8Array.from(state.owner),
    active: { ...state.active },
    counts: { ...state.counts },
    toMove: state.toMove,
    result: state.result,
  };
}

export function legalMoves(state) {
  if (state.result) return [];
  const { active } = state;
  const moves = [];
  for (let c = 0; c < NUM_COLORS; c++) {
    if (c !== active[P1] && c !== active[P2]) moves.push(c);
  }
  return moves;
}

export function isLegal(state, color) {
  return legalMoves(state).includes(color);
}

function evaluate(state) {
  const a = state.counts[P1];
  const b = state.counts[P2];
  if (a >= TARGET_WIN) return { winner: P1 };
  if (b >= TARGET_WIN) return { winner: P2 };
  if (a + b === CELLS) return { draw: true };
  return null;
}

/** Apply a move in place for the side to move. Returns cells gained. */
export function applyMove(state, color) {
  if (!isLegal(state, color)) throw new Error(`illegal move: ${color}`);
  const player = state.toMove;
  state.active[player] = color;
  const seeds = [];
  for (let i = 0; i < CELLS; i++) if (state.owner[i] === player) seeds.push(i);
  const gained = captureFrom(state, player, color, seeds);
  state.toMove = opponent(player);
  state.result = evaluate(state);
  return gained;
}

/** Cells `color` would capture for the side to move, without mutating. */
export function previewGain(state, color) {
  if (!isLegal(state, color)) return 0;
  return applyMove(cloneState(state), color);
}

export const gridToString = (grid) => Array.from(grid, (c) => COLORS[c].letter).join('');

export function gridFromString(str) {
  if (str.length !== CELLS) throw new Error(`grid string must have ${CELLS} characters`);
  return Uint8Array.from(str, (ch) => {
    const c = COLORS.findIndex((col) => col.letter === ch);
    if (c < 0) throw new Error(`unknown color letter: ${ch}`);
    return c;
  });
}
