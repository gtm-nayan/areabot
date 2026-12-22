// Fake Nostr relays for the tests: each passes events to matching
// subscriptions after a random delay (so they reorder), dropping and
// repeating some. They can also replay recent events to new subscriptions, as
// many real ones do.

import { it } from 'vitest';
import type { ChannelOptions, NostrEvent, NostrFilter } from './channel.ts';

const PERFECT = { drop: 0, repeat: 0, maxDelay: 8, replay: false };
export type FakeRelayOptions = Partial<typeof PERFECT>;

class FakeRelay {
  readonly opts: typeof PERFECT; // tests can change these mid-way
  private readonly subs = new Map<FakeSocket, NostrFilter>();
  private readonly past: NostrEvent[] = [];

  constructor(opts?: FakeRelayOptions) {
    this.opts = { ...PERFECT, ...opts };
  }

  socket() {
    return new FakeSocket((ws, [type, first, filter]) => {
      if (type === 'REQ') {
        this.subs.set(ws, filter);
        if (this.opts.replay) for (const event of this.past) this.deliver(event, ws, filter);
      } else if (type === 'EVENT') {
        this.past.push(first);
        this.subs.forEach((f, to) => this.deliver(first, to, f));
      }
    });
  }

  private deliver(event: NostrEvent, ws: FakeSocket, filter: NostrFilter) {
    if (!filter.kinds.includes(event.kind) || !filter['#x'].includes(event.tags[0][1])) return;
    const { drop, repeat, maxDelay } = this.opts;
    const copies = Math.random() < drop ? 0 : Math.random() < repeat ? 2 : 1;
    for (let i = 0; i < copies; i++) {
      setTimeout(() => ws.readyState === 1 && ws.onmessage?.({ data: JSON.stringify(['EVENT', 'game', event]) }), Math.random() * maxDelay);
    }
  }
}

class FakeSocket {
  readyState = 0;
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: (m: { data: string }) => void;
  readonly send: (text: string) => void;

  constructor(receive: (ws: FakeSocket, msg: any[]) => void) {
    this.send = (text) => receive(this, JSON.parse(text));
    setTimeout(() => {
      this.readyState = 1;
      this.onopen?.();
    });
  }

  close() {
    this.readyState = 3;
    setTimeout(() => this.onclose?.());
  }
}

/** `n` relays, and the channel options to reach them. */
export function fakeRelays(n: number, opts?: FakeRelayOptions) {
  const list = Array.from({ length: n }, () => new FakeRelay(opts));
  const urls = list.map((_, i) => `wss://fake${i}`);
  const options: ChannelOptions = {
    relays: urls,
    noRelayMs: 200,
    WebSocket: function Fake(url: string) { return list[urls.indexOf(url)].socket(); } as unknown as typeof WebSocket,
  };
  return { list, options };
}

/** A test that depends on timing and can fail on a busy machine: `pnpm test:flaky` runs these, `pnpm test` skips them. */
export const flaky = it.runIf(process.env.FLAKY);

export async function until(cond: () => unknown, what: string, ms = 15000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
  if (!cond()) throw new Error(`timed out waiting for ${what}`);
}
