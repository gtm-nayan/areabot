import { describe, it, expect, afterEach } from 'vitest';
import { openRoom, type Room, type RoomOptions } from './room.ts';
import { RemoteMatch, type RemoteGame } from './remote.ts';
import { legalMoves, type GameState } from '../engine/board.ts';
import { fakeRelays, until, type FakeRelayOptions } from './fake-relays.ts';

const FAST = { heartbeatMs: 30, resendMs: 50, peerTimeoutMs: 300, noRelayMs: 200 };
const opened: Room[] = [];

function relays(n: number, opts?: FakeRelayOptions) {
  const { list, options } = fakeRelays(n, opts);
  return { list, options: { ...FAST, ...options } };
}

/** A side of a room that records what it sees. */
async function side(code: string, options: RoomOptions) {
  const s = { peer: [] as boolean[], messages: [] as unknown[], errors: [] as string[] };
  const conn = await openRoom(code, {
    onPeer: (up) => s.peer.push(up),
    onMessage: (m) => s.messages.push(m),
    onError: (e) => s.errors.push(e),
  }, options);
  opened.push(conn);
  return Object.assign(s, conn);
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
    for (const r of list) r.opts.drop = 1;
    await until(() => a.peer.at(-1) === false, 'b2 timing out');
  });

  it('is not confused by relays that replay sessions that have ended', async () => {
    const { options } = relays(3, { replay: true, maxDelay: 40 });
    const a = await side('room5', options);
    let b = await side('room5', options);
    await until(() => a.peer.at(-1) === true && b.peer.at(-1) === true, 'both sides present');
    for (let i = 0; i < 5; i++) { // b reloads, and hears its earlier sessions again
      b.close();
      b = await side('room5', options);
      const text = `reload ${i}`;
      const arrivals = i + 2; // for a: one for every session of b
      await until(() => b.peer.length && a.peer.filter(Boolean).length === arrivals, `each other, after reload ${i}`);
      a.send(text);
      b.send(text);
      await until(() => a.messages.includes(text) && b.messages.includes(text), `messages after reload ${i}`);
      await new Promise((r) => setTimeout(r, 100));
      expect(b.peer).toEqual([true]);
    }
  });

  it('reports when no relay can be reached', async () => {
    const a = await side('room3', { ...FAST, relays: ['wss://nowhere'], WebSocket: function Broken() { throw new Error('offline'); } as unknown as typeof WebSocket });
    await until(() => a.errors.length, 'an error');
    expect(a.errors[0]).toMatch(/Could not reach/);
  });

  it('carries a whole remote game, over lossy relays', async () => {
    const { options } = relays(3, { drop: 0.25, repeat: 0.25 });
    const matches: (RemoteMatch & { game: RemoteGame; state: GameState })[] = []; // once the game starts
    for (let i = 0; i < 2; i++) {
      let conn: Room | null = null;
      const match = new RemoteMatch({ send: (m) => conn?.send(m) }) as (typeof matches)[number];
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
