import { describe, it, expect } from 'vitest';
import { CELLS, legalMoves, previewGain, gridToString, type BoardInit, type GameState } from '../engine/board.ts';
import { RemoteMatch, deriveGame, type MatchMessage, type RemoteGame, type SavedMatch } from './remote.ts';

type Side = 'a' | 'b';
/** A match, typed as if its game has started: the tests wait for that. */
type Playing = RemoteMatch & { game: RemoteGame; state: GameState };

const tick = () => new Promise((r) => setTimeout(r, 1));

async function until(cond: () => unknown, what = 'condition') {
  for (let i = 0; i < 500 && !cond(); i++) await tick();
  if (!cond()) throw new Error(`timed out waiting for ${what}`);
}

/**
 * Two sides joined by an in-order, asynchronous link. `tamper(msg, from)`
 * may rewrite messages; `link.up = false` drops them. `sides.a` / `sides.b`
 * can be replaced (a reload).
 */
function pair({ boardA = null, boardB = null, waitA = 1000, tamper = (m) => m }: {
  boardA?: BoardInit | null;
  boardB?: BoardInit | null;
  waitA?: number; // how many ms earlier than b side a joined
  tamper?: (msg: MatchMessage, from: Side) => MatchMessage;
} = {}) {
  const link = { up: true };
  const start = performance.now() - 5000;
  const make = (from: Side, to: Side, board: BoardInit | null, saved: SavedMatch | null = null) => new RemoteMatch({
    board,
    saved,
    joined: from === 'a' ? start - waitA : start,
    send: (msg) => {
      const copy = structuredClone(msg);
      if (link.up) setTimeout(() => sides[to].receive(tamper(copy, from)));
    },
  }) as Playing;
  const sides: Record<Side, Playing> = { a: make('a', 'b', boardA), b: make('b', 'a', boardB) };
  return { sides, link, make };
}

async function connect({ a, b }: Record<Side, Playing>) {
  a.peerJoined();
  b.peerJoined();
  await until(() => a.game && b.game && a.game.mine === b.game.theirs, 'a game');
}

/** Play greedy moves until `count` moves are on the board, or the game ends. */
async function playTo({ a, b }: Record<Side, Playing>, count = Infinity) {
  while (!a.state.result && a.game.moves.length < count) {
    const mover = a.myTurn ? a : b;
    const best = legalMoves(mover.state).sort((x, y) => previewGain(mover.state, y) - previewGain(mover.state, x))[0];
    expect(mover.play(best)).toBe(true);
    const n = mover.game.moves.length;
    await until(() => a.game.moves.length === n && b.game.moves.length === n, `move ${n}`);
  }
}

describe('remote games', () => {
  it('derives one game from two numbers, from either side', async () => {
    const x = await deriveGame('aa', 'bb', 'random');
    const y = await deriveGame('bb', 'aa', 'random');
    expect(gridToString(x.grid)).toBe(gridToString(y.grid));
    expect(x.first).toBe(y.first);
    const z = await deriveGame('aa', 'cc', 'random');
    expect(gridToString(z.grid)).not.toBe(gridToString(x.grid));
    // Either player may be the one to move first.
    const firsts = await Promise.all(['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8'].map(async (b) => (await deriveGame('aa', b, 'random')).first));
    expect(new Set(firsts)).toEqual(new Set([1, 2]));
  });

  it('gives both sides the same board, opposite seats', async () => {
    const { sides } = pair();
    await connect(sides);
    const { a, b } = sides;
    expect(gridToString(a.game.grid)).toBe(gridToString(b.game.grid));
    expect(a.game.first).toBe(b.game.first);
    expect(a.game.seat + b.game.seat).toBe(3);
    expect(a.myTurn).not.toBe(b.myTurn);
  });

  it('seats the players in the order they joined', async () => {
    for (const waitA of [1000, -1000]) {
      const { sides } = pair({ waitA });
      await connect(sides);
      expect([sides.a.game.seat, sides.b.game.seat]).toEqual(waitA > 0 ? [1, 2] : [2, 1]);
    }
  });

  it('says so when the other side has an older version', async () => {
    const { sides } = pair({
      tamper: (m, from) => (from === 'b' && m.t === 'reveal' ? { ...m, waited: undefined } as unknown as MatchMessage : m),
    });
    sides.a.peerJoined();
    sides.b.peerJoined();
    await until(() => sides.a.error, 'an error');
    expect(sides.a.game).toBe(null);
  });

  it('uses the board type either side asked for', async () => {
    const { sides } = pair({ boardB: 'half-rotate' });
    await connect(sides);
    for (const s of [sides.a, sides.b]) {
      expect(s.game.board).toBe('half-rotate');
      const g = s.game.grid;
      const mirrored = Array.from(g).filter((c, i) => c === g[CELLS - 1 - i]).length;
      expect(mirrored).toBeGreaterThanOrEqual(CELLS - 2); // all but the two corners
    }
  });

  it('passes moves across and refuses moves out of turn', async () => {
    const { sides } = pair();
    await connect(sides);
    const { a, b } = sides;
    const mover = a.myTurn ? a : b;
    const other = mover === a ? b : a;
    expect(other.play(legalMoves(other.state)[0])).toBe(false);
    await playTo(sides, 3);
    expect(a.game.moves).toEqual(b.game.moves);

    // A forged move from the opponent while it is this side's turn.
    const toMove = a.myTurn ? a : b;
    const before = toMove.game.moves.length;
    await toMove.receive({ t: 'move', ply: before, c: legalMoves(toMove.state)[0] });
    expect(toMove.error).not.toBe(null);
    expect(toMove.game.moves.length).toBe(before);
  });

  it('catches a random number that does not match its commitment', async () => {
    const { sides } = pair({
      tamper: (m, from) => (from === 'b' && m.t === 'reveal' ? { ...m, number: '00'.repeat(16) } : m),
    });
    sides.a.peerJoined();
    sides.b.peerJoined();
    await until(() => sides.a.error, 'an error');
    expect(sides.a.game).toBe(null);
  });

  it('gives a reloaded side its game back, in its own seat', async () => {
    const { sides, make } = pair();
    await connect(sides);
    await playTo(sides, 5);
    const { seat } = sides.b.game;
    sides.a.peerLeft();
    sides.b = make('b', 'a', null); // reloaded with nothing saved
    sides.a.peerJoined();
    sides.b.peerJoined();
    await until(() => sides.b.game?.moves.length === 5, 'the game back');
    expect(sides.b.game.seat).toBe(seat);
    expect(sides.b.game.moves).toEqual(sides.a.game.moves);
    expect(sides.b.error).toBe(null);
  });

  it('resumes a saved game', async () => {
    const { sides, make } = pair();
    await connect(sides);
    await playTo(sides, 4);
    const resumed = make('a', 'b', null, sides.a.save());
    await until(() => resumed.game, 'the saved game');
    expect(resumed.game.moves).toEqual(sides.a.game.moves);
    expect(resumed.game.seat).toBe(sides.a.game.seat);
    expect(gridToString(resumed.game.grid)).toBe(gridToString(sides.a.game.grid));
  });

  it('catches up on moves missed while apart', async () => {
    const { sides, link } = pair();
    await connect(sides);
    const { a, b } = sides;
    const mover = a.myTurn ? a : b;
    const other = mover === a ? b : a;
    link.up = false;
    mover.play(legalMoves(mover.state)[0]);
    a.peerLeft();
    b.peerLeft();
    link.up = true;
    a.peerJoined();
    b.peerJoined();
    await until(() => other.game.moves.length === 1, 'the missed move');
    expect(other.myTurn).toBe(true);
  });

  it('ends the game when a side resigns, on either turn, and allows a rematch', async () => {
    for (const onTurn of [true, false]) {
      const { sides } = pair();
      await connect(sides);
      await playTo(sides, 3);
      const { a, b } = sides;
      const quitter = a.myTurn === onTurn ? a : b;
      const winner = quitter === a ? b.game.seat : a.game.seat;
      quitter.resign();
      await until(() => a.state.result && b.state.result, 'the resignation');
      for (const s of [a, b]) expect(s.state.result).toEqual({ winner, resigned: true });
      expect([a.myTurn, b.myTurn]).toEqual([false, false]);

      const old = a.game;
      a.requestRematch();
      b.requestRematch();
      await until(() => a.game !== old && b.game.mine === a.game.theirs, 'the rematch');
      expect([a.state.result, b.state.result]).toEqual([null, null]);
    }
  });

  it('agrees on the game when a resignation crosses a move or another resignation', async () => {
    for (const alsoResigns of [false, true]) {
      const { sides } = pair();
      await connect(sides);
      const { a, b } = sides;
      const mover = a.myTurn ? a : b;
      const quitter = mover === a ? b : a;
      quitter.resign();
      mover.play(legalMoves(mover.state)[0]);
      if (alsoResigns) mover.resign();
      await until(() => quitter.game.moves.length === 1 && mover.state.result, 'both');
      await new Promise((r) => setTimeout(r, 20));
      for (const s of [a, b]) {
        expect(s.error).toBe(null);
        expect(s.game.moves).toHaveLength(1);
        expect(s.state.result).toEqual({ winner: mover.game.seat, resigned: true });
      }
    }
  });

  it('refuses an illegal move after resigning', async () => {
    const { sides } = pair();
    await connect(sides);
    const quitter = sides.a.myTurn ? sides.b : sides.a;
    quitter.resign();
    const { result } = quitter.state;
    await quitter.receive({ t: 'move', ply: 0, c: quitter.state.active[1] });
    expect(quitter.error).not.toBe(null);
    expect(quitter.state.result).toEqual(result);
  });

  it('keeps a resignation over a reload, and passes on one missed while apart', async () => {
    const { sides, link, make } = pair();
    await connect(sides);
    await playTo(sides, 2);
    link.up = false;
    // The opponent of the one who resigns may have moved meanwhile.
    const mover = sides.a.myTurn ? 'a' : 'b';
    const quitter = mover === 'a' ? 'b' : 'a';
    sides[mover].play(legalMoves(sides[mover].state)[0]);
    sides[quitter].resign();
    const result = { winner: sides[mover].game.seat, resigned: true };
    sides[mover].peerLeft();
    sides[quitter] = make(quitter, mover, null, sides[quitter].save());
    await until(() => sides[quitter].game, 'the saved game');
    expect(sides[quitter].state.result).toEqual(result);
    link.up = true;
    sides.a.peerJoined();
    sides.b.peerJoined();
    await until(() => sides[mover].state.result && sides[quitter].game.moves.length === 3, 'both to catch up');
    for (const s of [sides.a, sides.b]) {
      expect(s.error).toBe(null);
      expect(s.state.result).toEqual(result);
    }
  });

  it('starts a rematch only once both sides ask, on a new board', async () => {
    const { sides } = pair();
    await connect(sides);
    await playTo(sides);
    const { a, b } = sides;
    expect(a.state.result).toBeTruthy();
    const old = a.game;
    a.requestRematch();
    await until(() => b.rematch.theirs, 'the request');
    expect(a.game).toBe(old);
    b.requestRematch();
    await until(() => a.game !== old && b.game.mine === a.game.theirs, 'the rematch');
    expect(a.game.moves).toEqual([]);
    expect(gridToString(a.game.grid)).toBe(gridToString(b.game.grid));
    expect(gridToString(a.game.grid)).not.toBe(gridToString(old.grid));
    expect([a.game.seat, b.game.seat]).toEqual([1, 2]); // as before
    expect(a.rematch).toEqual({ mine: false, theirs: false });
  });
});
