// The game as a tree of moves. A node's first child continues the main
// line, the others start variations. Every node keeps its position, so
// moving around the tree replays nothing. Pure logic, no DOM.

import {
  P1, P2, COLORS, createGame, cloneState, applyMove, gridToString, gridFromString,
} from '../engine/board.js';

let nextId = 1;

function node(parent, move, player, gained, state) {
  return {
    id: nextId++,
    parent,
    children: [],
    move, // color played to reach this node (null at the root)
    player, // who played it
    gained, // cells it captured
    ply: parent ? parent.ply + 1 : 0,
    state, // the position after the move
  };
}

export function createRoot(state) {
  return node(null, null, null, 0, cloneState(state));
}

/**
 * The child of `parent` reached by playing `color`: the existing one if it
 * was played before, else a new last child (a variation, if there were
 * others). Throws if the move is illegal.
 */
export function play(parent, color) {
  const existing = parent.children.find((c) => c.move === color);
  if (existing) return existing;
  const state = cloneState(parent.state);
  const player = state.toMove;
  const gained = applyMove(state, color);
  const child = node(parent, color, player, gained, state);
  parent.children.push(child);
  return child;
}

/** Root first. */
export function pathTo(n) {
  const path = [];
  for (; n; n = n.parent) path.push(n);
  return path.reverse();
}

export const rootOf = (n) => pathTo(n)[0];

/** The node and the first children after it, to the end of its line. */
export function lineFrom(n) {
  const line = [n];
  while (line.at(-1).children.length) line.push(line.at(-1).children[0]);
  return line;
}

export const mainline = (root) => lineFrom(root);

export function isMainline(n) {
  for (; n.parent; n = n.parent) if (n.parent.children[0] !== n) return false;
  return true;
}

/** Make the path to `n` the main line, keeping the old one as a variation. */
export function makeMainline(n) {
  for (; n.parent; n = n.parent) {
    const siblings = n.parent.children;
    siblings.splice(siblings.indexOf(n), 1);
    siblings.unshift(n);
  }
}

/** Delete `n` and everything after it; returns its parent. */
export function remove(n) {
  const siblings = n.parent.children;
  siblings.splice(siblings.indexOf(n), 1);
  return n.parent;
}

export function findById(root, id) {
  const stack = [root];
  while (stack.length) {
    const n = stack.pop();
    if (n.id === id) return n;
    stack.push(...n.children);
  }
  return null;
}

/** Turn number of the move leading to `n` (both players move once a turn). */
export const turnOf = (n) => Math.ceil(n.ply / 2);

/** Whether the move leading to `n` was the first of its turn. */
export const opensTurn = (n) => n.ply % 2 === 1;

// ---------- records ----------
// The format of test-cases/*.json: { v: 1, grid, first, moves }, with the
// grid and moves as color letters (moves: the main line).

const letter = (c) => COLORS[c].letter;
const colorOf = (ch) => {
  const c = COLORS.findIndex((col) => col.letter === ch);
  if (c < 0) throw new Error(`unknown color letter: ${ch}`);
  return c;
};

export function toRecord(root) {
  return {
    v: 1,
    grid: gridToString(root.state.grid),
    first: root.state.toMove,
    moves: mainline(root).slice(1).map((n) => letter(n.move)).join(''),
  };
}

/**
 * A tree with the record's moves as its main line. Without `first`, the
 * first mover is whichever player makes every move legal (P1 if both).
 * Throws on a malformed record or an illegal move.
 */
export function fromRecord(record) {
  const rec = typeof record === 'string' ? JSON.parse(record) : record;
  if (!rec || typeof rec.grid !== 'string') throw new Error('a record needs a "grid" string');
  const grid = gridFromString(rec.grid.trim());
  const moves = Array.from((rec.moves ?? '').replace(/\s/g, ''), colorOf);
  const firsts = rec.first ? [Number(rec.first)] : [P1, P2];
  let lastError = null;
  for (const first of firsts) {
    if (first !== P1 && first !== P2) throw new Error('"first" must be 1 or 2');
    try {
      const root = createRoot(createGame(grid, first));
      let n = root;
      for (const m of moves) n = play(n, m);
      return root;
    } catch (e) {
      lastError = e;
    }
  }
  throw new Error(`the moves are not legal from this board (${lastError.message})`);
}
