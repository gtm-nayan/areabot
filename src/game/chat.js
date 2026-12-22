// Chat in online games. Messages travel over the game's room (room.js) as
// { t: 'chat', text }, next to the match's own.

import { $, h } from './dom.js';

export const MAX_TEXT = 300;
const MAX_LOG = 200;

/** One plain line of at most MAX_TEXT characters; '' for anything that isn't text. */
export function cleanText(text) {
  if (typeof text !== 'string') return '';
  const line = text
    .slice(0, MAX_TEXT * 4)
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '') // direction overrides can disguise text
    .replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ')
    .trim();
  return [...line].slice(0, MAX_TEXT).join('');
}

/**
 * The chat panel. `send(msg)` delivers to the opponent, `onUnread(n)` hears
 * how many messages came in while the tab was hidden.
 */
export class Chat {
  constructor({ send, onUnread = () => {} }) {
    this.onUnread = onUnread;
    this.key = null; // where this tab keeps the room's log
    this.log = []; // { me, text }
    this.muted = false;
    this.unread = 0;
    this.connected = false;
    $('chatForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $('chatInput');
      const text = cleanText(input.value);
      if (!text || !this.connected) return;
      send({ t: 'chat', text });
      this.add({ me: true, text });
      input.value = '';
    });
    $('chatInput').maxLength = MAX_TEXT;
    $('chatInput').addEventListener('keydown', (e) => {
      if (e.key === 'Escape') e.target.blur(); // back to the board's keys
    });
    $('muteBtn').addEventListener('click', () => {
      this.muted = !this.muted;
      this.render();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.setUnread(0);
    });
  }

  /** Show room `room`'s chat, as this tab last saw it. */
  open(room) {
    this.key = `areabot.chat.${room}`;
    this.muted = false;
    try {
      const saved = JSON.parse(sessionStorage.getItem(this.key));
      this.log = Array.isArray(saved?.log) ? saved.log : [];
      this.muted = saved?.muted === true;
    } catch {
      this.log = [];
    }
    this.render();
  }

  receive(msg) {
    const text = cleanText(msg.text);
    if (!text || this.muted) return;
    this.add({ me: false, text });
    if (document.hidden) this.setUnread(this.unread + 1);
  }

  setConnected(connected) {
    this.connected = connected;
    $('chatInput').disabled = $('chatSend').disabled = !connected;
    $('chatInput').placeholder = connected ? 'Say something…' : 'Your opponent is away';
  }

  // ---------- internals ----------

  setUnread(n) {
    if (n === this.unread) return;
    this.unread = n;
    this.onUnread(n);
  }

  add(entry) {
    this.log = [...this.log, entry].slice(-MAX_LOG);
    this.render();
  }

  render() {
    if (this.key) sessionStorage.setItem(this.key, JSON.stringify({ log: this.log, muted: this.muted }));
    const el = $('chatLog');
    el.replaceChildren(...this.log.map(({ me, text }) => h('div', { class: `chat-msg${me ? ' me' : ''}` },
      h('span', { class: 'chat-who' }, me ? 'You' : 'Opponent'), ' ', text)));
    if (!this.log.length) el.append(h('div', { class: 'chat-empty' }, 'No messages yet'));
    el.scrollTop = el.scrollHeight;
    $('muteBtn').textContent = this.muted ? 'Unmute' : 'Mute';
    $('muteBtn').setAttribute('aria-pressed', String(this.muted));
    $('chatMuted').hidden = !this.muted;
  }
}
