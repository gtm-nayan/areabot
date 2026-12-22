// The game as a tree of moves. A node's first child continues the main
// line, the others start variations. Every node keeps its position, so
// moving around the tree replays nothing. Pure logic, no DOM.

import {
  P1, P2, COLORS, createGame, cloneState, applyMove, generateGrid, gridToString, gridFromString,
  type BoardInit, type Color, type GameState, type Player,
} from '../engine/board.ts';
import type { ThinkResult } from '../engine/wasm-engine.ts';

interface BaseNode {
  children: MoveNode[];
  gained: number; // cells the move captured
  ply: number;
  state: GameState; // the position after the move
  eval?: ThinkResult; // live analysis of the position
  review?: ThinkResult; // game analysis of it
}

/** The starting position. */
export interface RootNode extends BaseNode {
  parent: null;
  move: null;
  player: null;
}

export interface MoveNode extends BaseNode {
  parent: TreeNode;
  move: Color; // played to reach this node
  player: Player; // who played it
}

export type TreeNode = RootNode | MoveNode;

export function createTree(state: GameState): RootNode {
  return { parent: null, children: [], move: null, player: null, gained: 0, ply: 0, state: cloneState(state) };
}

/** A new board, with either player to move first. */
export const randomGame = (board?: BoardInit | null): RootNode => createTree(createGame(generateGrid(board ?? 'random'), Math.random() < 0.5 ? P1 : P2));

/**
 * The child of `parent` reached by playing `color`: the existing one if it
 * was played before, else a new last child (a variation, if there were
 * others). Throws if the move is illegal.
 */
export function play(parent: TreeNode, color: Color): MoveNode {
  const existing = parent.children.find((c) => c.move === color);
  if (existing) return existing;
  const state = cloneState(parent.state);
  const player = state.toMove;
  const gained = applyMove(state, color);
  const child: MoveNode = { parent, children: [], move: color, player, gained, ply: parent.ply + 1, state };
  parent.children.push(child);
  return child;
}

/** Root first. */
export function pathTo(n: TreeNode): TreeNode[] {
  const path: TreeNode[] = [];
  for (let at: TreeNode | null = n; at; at = at.parent) path.push(at);
  return path.reverse();
}

/** The moves after `n`, along first children, to the end of its line. */
export function movesAfter(n: TreeNode): MoveNode[] {
  const line: MoveNode[] = [];
  for (let at: MoveNode | undefined = n.children[0]; at; at = at.children[0]) line.push(at);
  return line;
}

/** The node and the first children after it, to the end of its line. */
export const mainline = (n: TreeNode): TreeNode[] => [n, ...movesAfter(n)];

/** The end of that line. */
export const lastOf = (n: TreeNode): TreeNode => mainline(n).at(-1)!;

export function isMainline(n: TreeNode): boolean {
  for (let at = n; at.parent; at = at.parent) if (at.parent.children[0] !== at) return false;
  return true;
}

/** Make the path to `n` the main line, keeping the old one as a variation. */
export function makeMainline(n: TreeNode): void {
  for (let at = n; at.parent; at = at.parent) {
    const siblings = at.parent.children;
    siblings.splice(siblings.indexOf(at), 1);
    siblings.unshift(at);
  }
}

/** Delete `n` and everything after it; returns its parent. */
export function remove(n: MoveNode): TreeNode {
  const siblings = n.parent.children;
  siblings.splice(siblings.indexOf(n), 1);
  return n.parent;
}

/** Turn number of the move leading to `n` (both players move once a turn). */
export const turnOf = (n: TreeNode): number => Math.ceil(n.ply / 2);

/** Whether the move leading to `n` was the first of its turn. */
export const opensTurn = (n: TreeNode): boolean => n.ply % 2 === 1;

// ---------- records ----------
// The format of test-cases/*.json: { v: 1, grid, first, moves }, with the
// grid and moves as color letters (moves: the main line).

export interface GameRecord {
  v?: number;
  grid: string;
  first?: number;
  moves?: string;
}

const letter = (c: Color) => COLORS[c].letter;
const colorOf = (ch: string): Color => {
  const c = COLORS.findIndex((col) => col.letter === ch);
  if (c < 0) throw new Error(`unknown color letter: ${ch}`);
  return c;
};

export function toRecord(root: TreeNode): Required<GameRecord> {
  return {
    v: 1,
    grid: gridToString(root.state.grid),
    first: root.state.toMove,
    moves: movesAfter(root).map((n) => letter(n.move)).join(''),
  };
}

/**
 * A tree with the record's moves as its main line. Without `first`, the
 * first mover is whichever player makes every move legal (P1 if both).
 * Throws on a malformed record or an illegal move.
 */
export function fromRecord(record: GameRecord | string): RootNode {
  const rec: GameRecord | null = typeof record === 'string' ? JSON.parse(record) : record;
  if (!rec || typeof rec.grid !== 'string') throw new Error('a record needs a "grid" string');
  const grid = gridFromString(rec.grid.trim());
  const moves = Array.from((rec.moves ?? '').replace(/\s/g, ''), colorOf);
  const firsts = rec.first ? [Number(rec.first)] : [P1, P2];
  let lastError: unknown = null;
  for (const first of firsts) {
    if (first !== P1 && first !== P2) throw new Error('"first" must be 1 or 2');
    try {
      const root = createTree(createGame(grid, first));
      let n: TreeNode = root;
      for (const m of moves) n = play(n, m);
      return root;
    } catch (e) {
      lastError = e;
    }
  }
  throw new Error(`the moves are not legal from this board (${(lastError as Error).message})`);
}
