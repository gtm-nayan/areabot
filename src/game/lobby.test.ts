import { describe, it, expect, afterEach } from 'vitest';
import { openLobby, type LobbyOptions } from './lobby.ts';
import { openRoom, type Room } from './room.ts';
import { validRoom } from './links.ts';
import { fakeRelays, flaky, until } from './fake-relays.ts';

const FAST = { announceMs: 30, expireMs: 200, meetMs: 400, avoidMs: 2000 };
const opened: { close(): void }[] = [];

interface Seeker {
  code: string | null;
  count: number | null;
  lost: number;
  met: boolean;
}

afterEach(() => {
  opened.splice(0).forEach((c) => c.close());
});

/**
 * Someone looking for a game: `code` is the room they were sent to, or null.
 * With `meet`, they do as the game page does: go there, leave the lobby once
 * the other arrives, and look again if the other goes.
 */
async function seeker(options: LobbyOptions, { meet = true } = {}): Promise<Seeker> {
  const s: Seeker = { code: null, count: null, lost: 0, met: false };
  const look = async () => {
    let room: Promise<Room> | null = null;
    const lobby = await openLobby({
      onMatch: (code) => {
        s.code = code;
        if (!meet) return;
        room = openRoom(code, {
          onPeer: (up) => {
            s.met = up;
            if (up) {
              lobby.close();
            } else {
              s.code = null;
              room?.then((r) => r.close());
              look();
            }
          },
          onMessage: () => {},
        }, { heartbeatMs: 30, resendMs: 50, peerTimeoutMs: 1000, ...options });
        room.then((r) => opened.push(r));
      },
      onLost: () => {
        s.code = null;
        s.lost++;
        room?.then((r) => r.close());
      },
      onCount: (n) => { s.count = n; },
    }, { ...FAST, ...options });
    opened.push(lobby);
  };
  await look();
  return s;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('matchmaking', () => {
  it('sends two seekers to the same room', async () => {
    const { options } = fakeRelays(2);
    const a = await seeker(options);
    await wait(50);
    expect(a.code).toBe(null);
    expect(a.count).toBe(0);
    const b = await seeker(options);
    await until(() => a.met && b.met, 'the two to meet');
    expect(a.code).toBe(b.code);
    expect(validRoom(a.code)).toBe(true);
  });

  flaky('pairs everyone up when many look at once, over lossy relays', async () => {
    const { options } = fakeRelays(3, { drop: 0.3, repeat: 0.3 });
    // Slower timers: eight browsers' signatures share this one thread, and at
    // FAST's rate messages queue up past expireMs, so pairs keep breaking up.
    const slower = {
      ...options, announceMs: 150, expireMs: 1000, meetMs: 2000, heartbeatMs: 150, resendMs: 250, peerTimeoutMs: 5000,
    };
    const all = await Promise.all(Array.from({ length: 8 }, () => seeker(slower)));
    await until(() => all.every((s) => s.met), 'four games');
    const rooms = new Map();
    for (const s of all) rooms.set(s.code, (rooms.get(s.code) ?? 0) + 1);
    expect([...rooms.values()]).toEqual([2, 2, 2, 2]);
  });

  it('leaves the odd one out looking, for the next to arrive', async () => {
    const { options } = fakeRelays(2);
    const three = await Promise.all([seeker(options), seeker(options), seeker(options)]);
    await until(() => three.filter((s) => s.met).length === 2, 'one game');
    const odd = three.find((s) => !s.met)!;
    await until(() => odd.code === null, 'the third to be looking');
    const next = await seeker(options);
    await until(() => odd.met && next.met, 'the second game');
    expect(odd.code).toBe(next.code);
  });

  flaky('gives up on a partner that never comes to the room, and finds another', async () => {
    const { options } = fakeRelays(2);
    const a = await seeker(options);
    const ghost = await seeker(options, { meet: false });
    await until(() => a.code && ghost.code, 'the match');
    await until(() => a.lost > 0, 'giving up on it');
    const c = await seeker(options);
    await until(() => a.met && c.met, 'a game with someone else');
    expect(a.code).toBe(c.code);
  });

  it('forgets seekers who leave', async () => {
    const { list, options } = fakeRelays(2);
    const a = await seeker(options, { meet: false });
    const b = await seeker(options, { meet: false });
    await until(() => a.code && b.code, 'the match');
    list.forEach((r) => { r.opts.drop = 1; }); // b vanishes without a goodbye
    await until(() => a.lost > 0 && a.count === 0, 'a to be looking again, alone');
  });

  it('keeps lobbies apart', async () => {
    const { options } = fakeRelays(2);
    const a = await seeker({ ...options, lobby: 'x' });
    const b = await seeker({ ...options, lobby: 'y' });
    await wait(200);
    expect([a.code, b.code, a.count, b.count]).toEqual([null, null, 0, 0]);
  });
});
