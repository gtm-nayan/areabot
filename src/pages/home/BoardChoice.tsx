import { For } from 'solid-js';
import type { BoardInit } from '../../engine/board.ts';
import { live } from '../../components/live.ts';
import { loadJson } from '../../game/dom.ts';
import { boardParam } from '../../game/links.ts';

const STORE = 'areabot.options';
const CHOICES: [value: BoardInit, text: string][] = [['random', 'Random'], ['half-rotate', 'Half + rotate 180°']];

/** The kind of board the tiles start games with, remembered by the browser. */
export const board = live<BoardInit>(boardParam(loadJson(localStorage, STORE)?.board) ?? 'random');

export function BoardChoice() {
  const choose = (value: BoardInit) => {
    board.set(value);
    localStorage.setItem(STORE, JSON.stringify({ board: value }));
  };
  return (
    <div class="option">
      <span>Board</span>
      <div class="segmented" role="group" aria-label="Board">
        <For each={CHOICES}>
          {([value, text]) => (
            <button type="button" aria-pressed={board() === value ? 'true' : 'false'} onClick={() => choose(value)}>{text}</button>
          )}
        </For>
      </div>
    </div>
  );
}
