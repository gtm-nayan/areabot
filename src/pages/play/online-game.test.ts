import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { legalMoves } from '../../engine/board.ts';
import { fakeRelays, until } from '../../game/fake-relays.ts';
import { OnlineGame } from './online-game.ts';

const MEET_MS = 1000;
const { options } = fakeRelays(2);

vi.mock('../../game/lobby.ts', async (original) => {
  const { openLobby } = await original<typeof import('../../game/lobby.ts')>();
  const fast = { announceMs: 50, meetMs: MEET_MS, avoidMs: 1000 };
  return { openLobby: ((events) => openLobby(events, { ...options, ...fast })) as typeof openLobby };
});
vi.mock('../../game/room.ts', async (original) => {
  const { openRoom } = await original<typeof import('../../game/room.ts')>();
  return { openRoom: ((code, events) => openRoom(code, events, options)) as typeof openRoom };
});

beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
  vi.stubGlobal('document', { hidden: false, addEventListener: () => {} });
  vi.stubGlobal('history', { replaceState: () => {} });
});
afterEach(() => vi.unstubAllGlobals());

it('keeps a random game going after the time allowed for meeting has passed', async () => {
  const games = [0, 1].map(() => new OnlineGame({ board: null, room: '', random: true }));
  await until(() => games.every((g) => g.view()), 'a game');
  await new Promise((r) => setTimeout(r, MEET_MS * 1.5));

  const mover = games.find((g) => g.canMove());
  mover?.pick(legalMoves(mover.last()!.state)[0]);
  await until(() => games.every((g) => g.last()?.ply === 1), 'the move on both sides', 5000);
  expect(games.map((g) => g.connected())).toEqual([true, true]);
});
