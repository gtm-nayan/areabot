// Links between the pages. A game travels to the analysis page in the URL
// fragment, as its record (tree.js): the board and the moves, as color letters.

import { toRecord } from './tree.js';

export const BOARDS = ['random', 'half-rotate'];
export const boardParam = (value) => (BOARDS.includes(value) ? value : null);

/** The analysis page, opened on the main line of `root`. */
export function analysisUrl(root) {
  const { grid, first, moves } = toRecord(root);
  return `analysis.html#${new URLSearchParams({ first, moves, grid })}`;
}

/** The record in this page's URL fragment, or null. */
export function recordFromHash(hash = location.hash) {
  const p = new URLSearchParams(hash.slice(1));
  if (!p.get('grid')) return null;
  return { v: 1, grid: p.get('grid'), first: Number(p.get('first')) || undefined, moves: p.get('moves') ?? '' };
}

// Room codes: 10 letters and digits that cannot be misread (no 0/o, 1/l/i).
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const ROOM = /^[a-z0-9]{6,32}$/;

export const newRoomCode = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => ALPHABET[b % ALPHABET.length]).join('');

/** The game page for a remote game in room `room`. */
export function remoteUrl(room, board) {
  const p = new URLSearchParams({ mode: 'remote', room });
  if (board) p.set('board', board);
  return `play.html?${p}`;
}

/** The game page looking for a random opponent, or back in `room` with one. */
export function randomUrl(board, room) {
  const p = new URLSearchParams({ mode: 'random' });
  if (room) p.set('room', room);
  if (board) p.set('board', board);
  return `play.html?${p}`;
}

/** An invitation pasted by the user: a link to a remote game, or its room code. */
export function parseInvite(text) {
  const s = text.trim();
  if (ROOM.test(s.toLowerCase())) return { room: s.toLowerCase(), board: null };
  try {
    const p = new URL(s, location.href).searchParams;
    const room = p.get('room')?.toLowerCase();
    return room && ROOM.test(room) ? { room, board: boardParam(p.get('board')) } : null;
  } catch {
    return null;
  }
}

export const validRoom = (room) => typeof room === 'string' && ROOM.test(room);
