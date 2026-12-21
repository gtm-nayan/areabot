// Small DOM helpers shared by the pages.

import { COLORS } from '../engine/board.js';

export const $ = (id) => document.getElementById(id);

/** Black or white text, whichever reads better on `hex`. */
export function textOn(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#000' : '#fff';
}

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((x) => x != null && x !== false));
  return el;
}

export const chip = (c) => h('span', {
  class: 'chip', style: `--c:${COLORS[c].hex};color:${textOn(COLORS[c].hex)}`, title: COLORS[c].name,
}, COLORS[c].letter);

export const moveNumber = (ply) => `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '…'}`;

export const formatCount = (n) => (n < 1000 ? `${n}` : n < 1e6 ? `${Math.round(n / 1000)}k` : `${(n / 1e6).toFixed(1)}M`);

/**
 * Scroll a move list so its `.current` move is in view, or to the end when
 * `atEnd` and nothing is current. Only the list scrolls (it is the moves'
 * offsetParent; its `.tree-head` row sticks to the top).
 */
export function keepInView(list, atEnd) {
  const cur = list.querySelector('.current');
  if (cur) {
    const header = list.querySelector('.tree-head')?.offsetHeight ?? 0;
    const top = cur.offsetTop;
    if (top - header < list.scrollTop) list.scrollTop = top - header - 4;
    else if (top + cur.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + cur.offsetHeight - list.clientHeight + 4;
  } else if (atEnd) {
    list.scrollTop = list.scrollHeight;
  }
}

/** True when a key press is meant for a form field, not the board. */
export const typing = (e) => e.target instanceof HTMLSelectElement
  || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
