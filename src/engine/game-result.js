import { TARGET_WIN, TOTAL_CELLS } from './config.js';

export function getGameResult(board) {
  const { p1Count, p2Count } = board;

  if (p1Count >= TARGET_WIN) return { status: 'win', winner: 1 };
  if (p2Count >= TARGET_WIN) return { status: 'win', winner: 2 };
  if (p1Count + p2Count === TOTAL_CELLS) return { status: 'draw' };

  return null;
}
