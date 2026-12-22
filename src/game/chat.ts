// Chat text in online games. Messages travel over the game's room (room.ts)
// as { t: 'chat', text }, next to the match's own.

export const MAX_TEXT = 300;

/** One plain line of at most MAX_TEXT characters; '' for anything that isn't text. */
export function cleanText(text: unknown): string {
  if (typeof text !== 'string') return '';
  const line = text
    .slice(0, MAX_TEXT * 4)
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '') // direction overrides can disguise text
    .replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ')
    .trim();
  return [...line].slice(0, MAX_TEXT).join('');
}
