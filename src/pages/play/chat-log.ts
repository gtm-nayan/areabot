import { live } from '../../components/live.ts';
import { cleanText } from '../../game/chat.ts';
import { loadJson } from '../../game/dom.ts';

const MAX_LOG = 200;

interface ChatEntry {
  me: boolean;
  text: string;
}

/** The chat of an online game, kept for this tab in case it reloads. */
export class ChatLog {
  readonly entries = live<ChatEntry[]>([]);
  readonly muted = live(false);
  readonly unread = live(0); // messages that came in while the tab was hidden
  private readonly deliver: (msg: { t: 'chat'; text: string }) => void;
  private store = '';

  constructor(deliver: ChatLog['deliver']) {
    this.deliver = deliver;
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.unread.set(0);
    });
  }

  /** Show room `room`'s chat, as this tab last saw it. */
  open(room: string): void {
    this.store = `areabot.chat.${room}`;
    const saved = loadJson(sessionStorage, this.store);
    this.entries.set(Array.isArray(saved?.log) ? saved.log : []);
    this.muted.set(saved?.muted === true);
  }

  /** Send what the user typed; false if there is nothing in it to send. */
  send(typed: string): boolean {
    const text = cleanText(typed);
    if (!text) return false;
    this.deliver({ t: 'chat', text });
    this.add({ me: true, text });
    return true;
  }

  /** Take a message from the room if it is a chat message; says whether it was. */
  receive(msg: any): boolean {
    if (msg?.t !== 'chat') return false;
    const text = cleanText(msg.text);
    if (text && !this.muted()) {
      this.add({ me: false, text });
      if (document.hidden) this.unread.set(this.unread() + 1);
    }
    return true;
  }

  toggleMuted(): void {
    this.muted.set(!this.muted());
    this.save();
  }

  private add(entry: ChatEntry): void {
    this.entries.set([...this.entries(), entry].slice(-MAX_LOG));
    this.save();
  }

  private save(): void {
    sessionStorage.setItem(this.store, JSON.stringify({ log: this.entries(), muted: this.muted() }));
  }
}
