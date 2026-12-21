import { describe, it, expect, afterEach } from 'vitest';
import { openRoom } from './room.js';
import { RemoteMatch } from './remote.js';
import { legalMoves } from '../engine/board.js';

// Fake Nostr relays: each passes events to matching subscriptions after a
// random delay (so they reorder), dropping and repeating some.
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

const FAST = { heartbeatMs: 30, resendMs: 50, peerTimeoutMs: 300, noRelayMs: 200 };
const opened = [];

function relays(n, opts) {
  const list = Array.from({ length: n }, () => new FakeRelay(opts));
  const urls = list.map((_, i) => `wss://fake${i}`);
  return {
    list,
    options: {
      ...FAST,
      relays: urls,
      WebSocket: function Fake(url) { return list[urls.indexOf(url)].socket(); },
    },
  };
}

/** A side of a room that records what it sees. */
async function side(code, options) {
  const s = { peer: [], messages: [], errors: [] };
  const conn = await openRoom(code, {
    onPeer: (up) => s.peer.push(up),
    onMessage: (m) => s.messages.push(m),
    onError: (e) => s.errors.push(e),
  }, options);
  opened.push(conn);
  return Object.assign(s, conn);
}

async function until(cond, what) {
  for (let i = 0; i < 400 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
  if (!cond()) throw new Error(`timed out waiting for ${what}`);
}

afterEach(() => {
  opened.splice(0).forEach((c) => c.close());
});

describe('rooms over Nostr relays', () => {
  it('delivers every message once and in order, over relays that drop, repeat and reorder', async () => {
    const { options } = relays(3, { drop: 0.3, repeat: 0.3 });
    const a = await side('room1', options);
    const b = await side('room1', options);
    await until(() => a.peer.at(-1) === true && b.peer.at(-1) === true, 'both sides present');
    const sent = Array.from({ length: 40 }, (_, i) => ({ i }));
    sent.forEach((m) => { a.send(m); b.send({ back: m.i }); });
    await until(() => a.messages.length === 40 && b.messages.length === 40, 'all messages');
    expect(b.messages).toEqual(sent);
    expect(a.messages).toEqual(sent.map((m) => ({ back: m.i })));
    await new Promise((r) => setTimeout(r, 150)); // resends of acknowledged messages change nothing
    expect(b.messages.length).toBe(40);
  });

  it('keeps rooms apart', async () => {
    const { options } = relays(2);
    const a = await side('room1', options);
    const c = await side('other', options);
    await new Promise((r) => setTimeout(r, 150));
    expect(a.peer).toEqual([]);
    expect(c.peer).toEqual([]);
  });

  it('notices the other side leaving, timing out and coming back as a new session', async () => {
    const { list, options } = relays(2);
    const a = await side('room2', options);
    const b = await side('room2', options);
    await until(() => a.peer.at(-1) === true, 'b');
    b.close(); // says goodbye
    await until(() => a.peer.at(-1) === false, 'b leaving');

    const b2 = await side('room2', options); // a reload
    await until(() => a.peer.at(-1) === true && b2.peer.at(-1) === true, 'b2');
    b2.send('hello');
    await until(() => a.messages.includes('hello'), 'a message from b2');

    // Then nothing gets through, as when b2 loses its connection: a times it out.
    for (const r of list) r.drop = 1;
    await until(() => a.peer.at(-1) === false, 'b2 timing out');
  });

  it('reports when no relay can be reached', async () => {
    const a = await side('room3', { ...FAST, relays: ['wss://nowhere'], WebSocket: function Broken() { throw new Error('offline'); } });
    await until(() => a.errors.length, 'an error');
    expect(a.errors[0]).toMatch(/Could not reach/);
  });

  it('carries a whole remote game, over lossy relays', async () => {
    const { options } = relays(3, { drop: 0.25, repeat: 0.25 });
    const matches = [];
    for (let i = 0; i < 2; i++) {
      let conn = null;
      const match = new RemoteMatch({ send: (m) => conn.send(m) });
      conn = await openRoom('room4', {
        onPeer: (up) => (up ? match.peerJoined() : match.peerLeft()),
        onMessage: (m) => match.receive(m),
      }, options);
      opened.push(conn);
      matches.push(match);
    }
    const [a, b] = matches;
    await until(() => a.game && b.game && a.game.mine === b.game.theirs, 'a game');
    for (let k = 0; k < 10; k++) {
      const mover = a.myTurn ? a : b;
      mover.play(legalMoves(mover.state)[0]);
      await until(() => a.game.moves.length === k + 1 && b.game.moves.length === k + 1, `move ${k + 1}`);
    }
    expect(a.game.moves).toEqual(b.game.moves);
    expect(a.error ?? b.error).toBe(null);
  });
});
