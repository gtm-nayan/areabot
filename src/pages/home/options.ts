// The side and board the tiles start games with, remembered by the browser.

import type { BoardInit } from '../../engine/board.ts';
import { live } from '../../components/live.ts';
import { loadJson } from '../../game/dom.ts';
import { boardParam } from '../../game/links.ts';

export interface Options {
  side: 'random' | '1' | '2';
  board: BoardInit;
}

const STORE = 'areabot.options';
const saved = loadJson(localStorage, STORE);

export const options = live<Options>({
  side: saved?.side === '1' || saved?.side === '2' ? saved.side : 'random',
  board: boardParam(saved?.board) ?? 'random',
});

export function setOption<K extends keyof Options>(name: K, value: Options[K]): void {
  options.set({ ...options(), [name]: value });
  localStorage.setItem(STORE, JSON.stringify(options()));
}

export function optionsSummary({ side, board }: Options): string {
  const who = { random: 'Either side', 1: 'Player 1', 2: 'Player 2' }[side];
  return `${who} · ${board === 'random' ? 'random board' : 'half + rotate board'}`;
}
