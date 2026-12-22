// Fake Nostr relays for the tests: each passes events to matching
// subscriptions after a random delay (so they reorder), dropping and
// repeating some.

class FakeRelay {
  constructor({ drop = 0, repeat = 0, maxDelay = 8 } = {}) {
    Object.assign(this, { drop, repeat, maxDelay, subs: new Set() });
  }

  socket() {
    const relay = this;
    const ws = {
      readyState: 0,
      send(text) {
        const msg = JSON.parse(text);
        if (msg[0] === 'REQ') relay.subs.add({ ws, filter: msg[2] });
        if (msg[0] === 'EVENT') relay.publish(msg[1]);
      },
      close() {
        ws.readyState = 3;
        relay.subs.forEach((s) => s.ws === ws && relay.subs.delete(s));
        setTimeout(() => ws.onclose?.());
      },
    };
    setTimeout(() => {
      ws.readyState = 1;
      ws.onopen?.();
    });
    return ws;
  }

  publish(event) {
    for (const { ws, filter } of this.subs) {
      if (!filter.kinds.includes(event.kind) || !filter['#x'].includes(event.tags[0][1])) continue;
      const copies = Math.random() < this.drop ? 0 : Math.random() < this.repeat ? 2 : 1;
      for (let i = 0; i < copies; i++) {
        setTimeout(() => ws.readyState === 1 && ws.onmessage?.({ data: JSON.stringify(['EVENT', 'game', event]) }), Math.random() * this.maxDelay);
      }
    }
  }
}

/** `n` relays, and the channel options to reach them. */
export function fakeRelays(n, opts) {
  const list = Array.from({ length: n }, () => new FakeRelay(opts));
  const urls = list.map((_, i) => `wss://fake${i}`);
  return {
    list,
    options: {
      relays: urls,
      noRelayMs: 200,
      WebSocket: function Fake(url) { return list[urls.indexOf(url)].socket(); },
    },
  };
}

export async function until(cond, what) {
  for (let i = 0; i < 400 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
  if (!cond()) throw new Error(`timed out waiting for ${what}`);
}
