import { describe, it, expect } from 'vitest';
import { cleanText, MAX_TEXT } from './chat.js';

describe('chat text', () => {
  it('is one trimmed line, without control or direction characters', () => {
    expect(cleanText('  good\n\tgame \u202Eevil\u0000 ')).toBe('good game evil');
    expect(cleanText('<b>hi</b> 👋')).toBe('<b>hi</b> 👋'); // shown as text, never as HTML
  });

  it('is cut to the limit without splitting a character', () => {
    expect([...cleanText('👋'.repeat(MAX_TEXT + 50))].length).toBe(MAX_TEXT);
  });

  it('is empty for anything that is not text', () => {
    for (const x of [null, undefined, 5, {}, ['a'], '   ']) expect(cleanText(x)).toBe('');
  });
});
