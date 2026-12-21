// The scoreboard and the color buttons, shared by the game and analysis pages.

import { CELLS, TARGET_WIN, COLORS, P1, P2, legalMoves, previewGain } from '../engine/board.js';
import { $, h, textOn } from './dom.js';

/** Fill the two player cards (ids p1Name, p1Swatch, …) from `state`. */
export function renderScores(state, names) {
  for (const p of [P1, P2]) {
    const n = state.counts[p];
    const k = p === P1 ? 'p1' : 'p2';
    const color = COLORS[state.active[p]];
    $(`${k}Name`).textContent = names[p];
    $(`${k}Swatch`).style.background = color.hex;
    $(`${k}Swatch`).title = color.name;
    $(`${k}Progress`).style.width = `${(n / CELLS) * 100}%`;
    $(`${k}Progress`).style.background = color.hex;
    $(`${k}Territory`).textContent = `${n} ${n === 1 ? 'cell' : 'cells'} · ${Math.max(0, TARGET_WIN - n)} to win`;
    $(`${k}Percent`).textContent = `${((n / CELLS) * 100).toFixed(1)}%`;
    const card = $(`${k}Card`);
    card.classList.toggle('to-move', !state.result && state.toMove === p);
    card.classList.toggle('winner', state.result?.winner === p);
  }
}

/**
 * The five color buttons. Options: `locked` (the side to move is not the
 * user), `best` (a move to star), `gains` (show how many cells each move
 * captures), `evalOf(c)` (text to show under a move), `onPick(c)` and
 * `onHover(c or null)`.
 */
export function renderPicker(el, state, { locked = false, best = null, gains = true, evalOf = () => null, onPick, onHover }) {
  const legal = legalMoves(state);
  el.replaceChildren();
  el.classList.toggle('locked', locked);
  COLORS.forEach((col, c) => {
    const holder = [P1, P2].find((p) => state.active[p] === c);
    const ok = legal.includes(c);
    const shown = ok ? evalOf(c) : null;
    const btn = h('button', {
      type: 'button',
      class: `color-btn${c === best ? ' best' : ''}`,
      style: `--c:${col.hex};color:${textOn(col.hex)}`,
      disabled: !ok,
      title: holder ? `Player ${holder}'s color` : `${col.name} (key ${c + 1})`,
    },
    h('span', { class: 'key' }, `${c + 1}`),
    h('span', { class: 'name' }, col.name),
    h('span', { class: 'gain' }, holder ? `P${holder}` : ok && gains ? `+${previewGain(state, c)}` : ''),
    shown ? h('span', { class: 'btn-eval' }, shown) : null);
    btn.addEventListener('click', () => onPick(c));
    const on = () => onHover(c);
    const off = () => onHover(null);
    btn.addEventListener('mouseenter', on);
    btn.addEventListener('mouseleave', off);
    btn.addEventListener('focus', on);
    btn.addEventListener('blur', off);
    el.append(btn);
  });
}
