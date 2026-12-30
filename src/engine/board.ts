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

export type Player = typeof P1 | typeof P2;
/** A color's index in COLORS. */
export type Color = number;
export type PerPlayer<T> = Record<Player, T>;
export type BoardInit = 'random' | 'half-rotate';
/** `resigned`: the loser gave up, which the board doesn't show (the pages set it, not the rules here). */
export type Result = { winner: Player; resigned?: true; draw?: never } | { draw: true; winner?: never; resigned?: never };

/** What the engine needs to know of a position on a given grid. */
export interface Position {
  owner: Uint8Array; // NONE, P1 or P2 per cell
  active: PerPlayer<Color>;
  toMove: Player;
}

export interface GameState extends Position {
  grid: Uint8Array; // color per cell, row by row
  width: number; // cells in a row (the home page's demos play on smaller boards)
  counts: PerPlayer<number>;
  result: Result | null;
}

/** Where the players start: P1 bottom-left, P2 top-right. */
const corners = (cells: number, width: number): PerPlayer<number> => ({ [P1]: cells - width, [P2]: width - 1 });
export const START = corners(CELLS, WIDTH);

export const opponent = (p: Player): Player => (p === P1 ? P2 : P1);

/** The result of a game that `loser` resigned. */
export const resignation = (loser: Player): Result => ({ winner: opponent(loser), resigned: true });

/** Generate a grid of color indices. `rng` returns floats in [0, 1). */
export function generateGrid(init: BoardInit = 'random', rng: () => number = Math.random, width = WIDTH, height = HEIGHT): Uint8Array {
  const cells = width * height;
  const grid = new Uint8Array(cells);
  const pick = () => Math.floor(rng() * NUM_COLORS);
  if (init === 'half-rotate') {
    // Fill the first half, mirror it by 180° rotation (cell i <-> cells-1-i).
    for (let i = 0; i < cells / 2; i++) {
      grid[i] = pick();
      grid[cells - 1 - i] = grid[i];
    }
  } else {
    for (let i = 0; i < cells; i++) grid[i] = pick();
  }
  // Corner colors must differ. Rotation always makes them equal, so this
  // nudges P2's corner (the only asymmetric cell in half-rotate mode).
  const start = corners(cells, width);
  if (grid[start[P1]] === grid[start[P2]]) {
    grid[start[P2]] = (grid[start[P2]] + 1 + Math.floor(rng() * (NUM_COLORS - 1))) % NUM_COLORS;
  }
  return grid;
}

/**
 * Capture every unowned cell connected to `player`'s territory through
 * cells of `color`. Mutates state.owner and state.counts; returns cells gained.
 */
function capture({ grid, width, owner, counts }: GameState, player: Player, color: Color): number {
  const queue: number[] = [];
  owner.forEach((o, i) => { if (o === player) queue.push(i); });
  const owned = queue.length;
  const visit = (n: number) => {
    if (owner[n] !== NONE || grid[n] !== color) return;
    owner[n] = player;
    queue.push(n);
  };
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    if (i % width > 0) visit(i - 1);
    if (i % width < width - 1) visit(i + 1);
    visit(i - width); // off the board, there is no owner
    visit(i + width);
  }
  counts[player] = queue.length;
  return queue.length - owned;
}

/** Create a new game state from a grid. `first` is the player to move first. */
export function createGame(grid: Uint8Array, first: Player = P1, width = WIDTH): GameState {
  if (width === WIDTH && grid.length !== CELLS) throw new Error(`grid must have ${CELLS} cells`);
  const start = corners(grid.length, width);
  const state: GameState = {
    grid: Uint8Array.from(grid),
    width,
    owner: new Uint8Array(grid.length),
    active: { [P1]: grid[start[P1]], [P2]: grid[start[P2]] },
    counts: { [P1]: 0, [P2]: 0 },
    toMove: first,
    result: null,
  };
  if (state.active[P1] === state.active[P2]) throw new Error('corner colors must differ');
  for (const p of [P1, P2] as const) {
    state.owner[start[p]] = p;
    capture(state, p, state.active[p]);
  }
  state.result = evaluate(state);
  return state;
}

export const cloneState = (state: GameState): GameState => ({
  ...state, // the grid never changes, so copies share it
  owner: Uint8Array.from(state.owner),
  active: { ...state.active },
  counts: { ...state.counts },
});

export const legalMoves = ({ active, result }: GameState): Color[] => (result
  ? []
  : COLORS.map((_, c) => c).filter((c) => c !== active[P1] && c !== active[P2]));

function evaluate({ counts, grid }: GameState): Result | null {
  const half = grid.length / 2;
  if (counts[P1] > half) return { winner: P1 };
  if (counts[P2] > half) return { winner: P2 };
  return counts[P1] + counts[P2] === grid.length ? { draw: true } : null;
}

/** Apply a move in place for the side to move. Returns cells gained. */
export function applyMove(state: GameState, color: Color): number {
  if (!legalMoves(state).includes(color)) throw new Error(`illegal move: ${color}`);
  const player = state.toMove;
  state.active[player] = color;
  const gained = capture(state, player, color);
  state.toMove = opponent(player);
  state.result = evaluate(state);
  return gained;
}

/** Cells `color` would capture for the side to move, without mutating. */
export const previewGain = (state: GameState, color: Color): number => (legalMoves(state).includes(color)
  ? applyMove(cloneState(state), color)
  : 0);

export const gridToString = (grid: Uint8Array): string => Array.from(grid, (c) => COLORS[c].letter).join('');

export function gridFromString(str: string): Uint8Array {
  if (str.length !== CELLS) throw new Error(`grid string must have ${CELLS} characters`);
  return Uint8Array.from([...str], (ch) => {
    const c = COLORS.findIndex((col) => col.letter === ch);
    if (c < 0) throw new Error(`unknown color letter: ${ch}`);
    return c;
  });
}
