// Small display and browser helpers shared by the pages.

import { P1, P2, opponent, type GameState, type PerPlayer } from '../engine/board.ts';

/** Black or white text, whichever reads better on `hex`. */
export function textOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#000' : '#fff';
}

export const moveNumber = (ply: number): string => `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '…'}`;

export const formatCount = (n: number): string => (n < 1000 ? `${n}` : n < 1e6 ? `${Math.round(n / 1000)}k` : `${(n / 1e6).toFixed(1)}M`);

/** How a finished game ended, the winner's cells first. */
export function outcome({ result, counts }: GameState, names: PerPlayer<string>): string {
  const winner = result?.winner;
  if (!winner) return `Draw, ${counts[P1]} – ${counts[P2]}`;
  const wins = `${names[winner]} ${names[winner] === 'You' ? 'win' : 'wins'}`;
  return result.resigned ? `${wins} by resignation` : `${wins}, ${counts[winner]} – ${counts[opponent(winner)]}`;
}

/** The JSON kept under `key`, or null if there is none or it is broken. */
export function loadJson(store: Storage, key: string): any {
  try {
    return JSON.parse(store.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

/**
 * Scroll a move list so its `.current` move is in view, or to the end when
 * `atEnd` and nothing is current. Only the list scrolls (it is the moves'
 * offsetParent; its `.tree-head` row sticks to the top).
 */
export function keepInView(list: HTMLElement, atEnd: boolean): void {
  const cur = list.querySelector<HTMLElement>('.current');
  if (cur) {
    const header = list.querySelector<HTMLElement>('.tree-head')?.offsetHeight ?? 0;
    const top = cur.offsetTop;
    if (top - header < list.scrollTop) list.scrollTop = top - header - 4;
    else if (top + cur.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + cur.offsetHeight - list.clientHeight + 4;
  } else if (atEnd) {
    list.scrollTop = list.scrollHeight;
  }
}

/** True when a key press is meant for a form field, not the board. */
export const typing = (e: Event): boolean => e.target instanceof HTMLSelectElement
  || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;

export const PLAYER_NAMES: PerPlayer<string> = { [P1]: 'Player 1', [P2]: 'Player 2' };
