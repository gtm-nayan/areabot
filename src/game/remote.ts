// A game between two browsers, with no server to referee it. The two sides
// agree on a random seed that neither chose alone: each commits to a random
// number (sends its hash), and reveals it only once the other side has
// committed or revealed. The seed decides the board and who moves first, and
// each side checks every move the other sends. Player 1 is whoever joined
// first: each side says how long it had been waiting when the two met (not
// the time it joined, as their clocks may differ).
//
// No DOM and no networking: the caller passes `send` and feeds in what
// arrives (room.ts does it over Nostr relays). Messages must arrive in order.

import {
  P1, P2, opponent, generateGrid, createGame, applyMove, legalMoves, resignation,
  type BoardInit, type Color, type GameState, type Player,
} from '../engine/board.ts';
import { boardParam } from './links.ts';

export type MatchMessage =
  | { t: 'commit'; commit: string; board: BoardInit | null }
  | { t: 'reveal'; number: string; board: BoardInit | null; waited: number } // ms
  | { t: 'move'; ply: number; c: Color }
  | { t: 'resign' }
  | { t: 'sync'; a: string; b: string; seat: Player; board: BoardInit; moves: Color[]; resigned: Player | null } // `a` and `seat` are the sender's
  | { t: 'rematch' };

/** What arrives claims to be a MatchMessage, but the other side could send anything. */
type Untrusted = Record<string, unknown> | null | undefined;

/** Enough to resume a game: the two revealed numbers, this side's seat, the board type, the moves and who resigned. */
export interface SavedMatch {
  mine: string;
  theirs: string;
  seat: Player;
  board: BoardInit;
  moves: Color[];
  resigned?: Player | null; // missing from games saved by older versions of the page
}

interface Derived {
  first: Player;
  grid: Uint8Array;
}

export type RemoteGame = SavedMatch & Derived;

// Not imported from channel.ts: that would load its crypto library in offline games too.
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (text: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
const randomNumber = () => hex(crypto.getRandomValues(new Uint8Array(16)));
const gameId = (a: string, b: string) => [a, b].sort().join(':');

/** sfc32: a small seeded generator of floats in [0, 1). */
function sfc32(a: number, b: number, c: number, d: number): () => number {
  return () => {
    a |= 0; b |= 0; c |= 0; d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

/** The game the two revealed numbers stand for, whichever side's comes first. */
export async function deriveGame(a: string, b: string, board: BoardInit): Promise<Derived> {
  const seed = await sha256(`areabot:${gameId(a, b)}`);
  const word = (k: number) => parseInt(seed.slice(k * 8, k * 8 + 8), 16);
  return {
    first: word(0) & 1 ? P2 : P1,
    grid: generateGrid(board, sfc32(word(1), word(2), word(3), word(4))),
  };
}

/** A game and its position after `moves`; throws on an illegal move. */
async function build(mine: string, theirs: string, seat: Player, board: unknown, moves: Color[], resigned?: unknown): Promise<{ game: RemoteGame; state: GameState }> {
  const type = boardParam(board) ?? 'random';
  const derived = await deriveGame(mine, theirs, type);
  const state = createGame(derived.grid, derived.first);
  for (const m of moves) {
    if (state.result || !legalMoves(state).includes(m)) throw new Error('The game record has an illegal move.');
    applyMove(state, m);
  }
  const loser = !state.result && (resigned === P1 || resigned === P2) ? resigned : null;
  if (loser) state.result = resignation(loser);
  return { game: { mine, theirs, seat, board: type, ...derived, moves: [...moves], resigned: loser }, state };
}

/** For a message without `waited` or `seat`, which older versions of the page leave out. */
const outdated = () => new Error('One of you has an older version of the game open. Reload the page on both sides.');
const illegalMove = () => new Error('The opponent sent an illegal move.');

export interface MatchOptions {
  /** Delivers to the other side. */
  send: (msg: MatchMessage) => void;
  /** Called whenever something changes. */
  onChange?: () => void;
  /** The board type this side asks for. */
  board?: BoardInit | null;
  /** What save() returned, to resume after a reload. */
  saved?: SavedMatch | null;
  /** When this side joined, on the performance.now() clock (default: now). */
  joined?: number;
}

export class RemoteMatch {
  connected = false;
  game: RemoteGame | null = null;
  state: GameState | null = null; // the position after game.moves
  rematch = { mine: false, theirs: false };
  error: string | null = null;
  private readonly send: (msg: MatchMessage) => void;
  private readonly onChange: () => void;
  private readonly board: BoardInit | null;
  private readonly joined: number;
  private waited = 0; // ms, from joining until the other side did
  private seed: { number: string; commit: string; revealed: boolean } | null = null; // this side's, while agreeing on one
  private theirs: { commit: string; board: BoardInit | null } | null = null; // the other side's commitment
  private queue: Promise<unknown> = Promise.resolve();

  constructor({ send, onChange = () => {}, board = null, saved = null, joined = performance.now() }: MatchOptions) {
    this.send = send;
    this.onChange = onChange;
    this.board = boardParam(board);
    this.joined = joined;
    if (saved?.seat) this.enqueue(async () => this.take(await build(saved.mine, saved.theirs, saved.seat, saved.board, saved.moves, saved.resigned)));
  }

  /** Events are handled one at a time, in order. */
  private enqueue(fn: () => unknown): Promise<unknown> {
    this.queue = this.queue.then(fn).catch((e) => {
      this.error = e.message;
      this.onChange();
    });
    return this.queue;
  }

  get myTurn(): boolean {
    return !!this.state && !this.state.result && this.state.toMove === this.game?.seat;
  }

  /** Enough to resume the game after a reload. */
  save(): SavedMatch | null {
    const g = this.game;
    return g && { mine: g.mine, theirs: g.theirs, seat: g.seat, board: g.board, moves: g.moves, resigned: g.resigned };
  }

  peerJoined(): Promise<unknown> {
    this.connected = true;
    this.waited = performance.now() - this.joined;
    this.onChange();
    return this.enqueue(async () => {
      if (this.game) return this.sendSync();
      // A number already shown to someone is spent; an unrevealed one can be offered again.
      if (this.seed?.revealed) this.seed = null;
      this.theirs = null;
      if (this.seed) this.send({ t: 'commit', commit: this.seed.commit, board: this.board });
      else await this.commit();
      return undefined;
    });
  }

  peerLeft(): Promise<unknown> {
    this.connected = false;
    this.onChange();
    return this.enqueue(() => {
      this.seed = null;
      this.theirs = null;
      this.rematch = { mine: false, theirs: false };
      this.onChange();
    });
  }

  receive(msg: unknown): Promise<unknown> {
    return this.enqueue(() => this.handle(msg as Untrusted));
  }

  /** This side's move; false if it isn't this side's turn or the move is illegal. */
  play(color: Color): boolean {
    if (!this.game || !this.state || !this.myTurn || !legalMoves(this.state).includes(color)) return false;
    this.send({ t: 'move', ply: this.game.moves.length, c: color });
    this.push(color);
    return true;
  }

  /** Give up the game, on either side's turn. */
  resign(): void {
    if (!this.game || !this.state || this.state.result) return;
    this.send({ t: 'resign' });
    this.concede(this.game.seat);
  }

  /** After a game: a new one starts once both sides have asked. */
  requestRematch(): void {
    if (!this.state?.result || this.rematch.mine) return;
    this.rematch.mine = true;
    this.send({ t: 'rematch' });
    this.onChange();
    if (this.rematch.theirs) this.enqueue(() => this.commit());
  }

  // ---------- internals ----------

  /** Whether a new seed is being agreed: before the first game, or for a rematch. */
  private get seeding(): boolean {
    return !this.game || (!!this.state?.result && this.rematch.mine && this.rematch.theirs);
  }

  /** Commit to a number, unless there is one already; returns this side's seed. */
  private async commit() {
    if (this.seed) return this.seed;
    const number = randomNumber();
    const seed = { number, commit: await sha256(number), revealed: false };
    this.seed = seed;
    this.send({ t: 'commit', commit: seed.commit, board: this.board });
    return seed;
  }

  private reveal(seed: { number: string; revealed: boolean }): void {
    if (seed.revealed) return;
    seed.revealed = true;
    this.send({ t: 'reveal', number: seed.number, board: this.board, waited: this.waited });
  }

  private async handle(msg: Untrusted): Promise<void> {
    switch (msg?.t) {
      case 'commit':
        // During a game, a commitment means the other side lost it (a reload): send it back.
        if (!this.seeding) return this.sendSync();
        this.theirs = { commit: String(msg.commit), board: boardParam(msg.board) };
        return this.reveal(await this.commit());
      case 'reveal': {
        if (!this.seeding) return undefined;
        // Without their commitment, they revealed before seeing anything of
        // this side's number but its commitment, which binds it: safe to take.
        const number = String(msg.number);
        const commit = await sha256(number);
        if (this.theirs && commit !== this.theirs.commit) {
          throw new Error("The opponent's random number does not match what it committed to.");
        }
        const { waited } = msg;
        if (typeof waited !== 'number') throw outdated();
        const theirBoard = this.theirs ? this.theirs.board : boardParam(msg.board);
        const seed = await this.commit();
        this.reveal(seed);
        // Both sides order the two board requests the same way, and see the
        // same two waits.
        const [a, b] = seed.commit < commit ? [this.board, theirBoard] : [theirBoard, this.board];
        const joinedFirst = this.waited === waited ? seed.commit < commit : this.waited > waited;
        // A rematch keeps the seats, even if someone has reloaded since.
        const seat = this.game?.seat ?? (joinedFirst ? P1 : P2);
        return this.take(await build(seed.number, number, seat, a ?? b ?? 'random', []));
      }
      case 'move': {
        const { ply } = msg;
        if (!this.game || !this.state || typeof ply !== 'number' || !Number.isInteger(ply)) return undefined;
        const have = this.game.moves.length;
        if (ply < have) return undefined; // a repeat
        if (ply > have) return this.sendSync(); // missed some: the answer brings them
        if (this.state.toMove === this.game.seat) throw illegalMove();
        return this.pushTheirs(msg.c as Color);
      }
      case 'resign':
        if (this.game) this.concede(opponent(this.game.seat));
        return undefined;
      case 'sync':
        return this.onSync(msg);
      case 'rematch':
        this.rematch.theirs = true;
        this.onChange();
        if (this.rematch.mine && this.state?.result) await this.commit();
        return undefined;
      default:
        return undefined;
    }
  }

  /** The other side's game: `a` is its number, `b` this side's. */
  private async onSync(msg: Record<string, unknown>): Promise<void> {
    const a = String(msg.a);
    const b = String(msg.b);
    const theirMoves: Color[] = Array.isArray(msg.moves) ? msg.moves : []; // checked for legality below
    const g = this.game;
    if (g && this.state && g.mine === b && g.theirs === a) {
      const have = g.moves.length;
      const behind = theirMoves.length < have;
      if (!behind) {
        if (theirMoves.slice(0, have).some((m, i) => m !== g.moves[i])) throw new Error('The two copies of the game differ.');
        for (const m of theirMoves.slice(have)) this.pushTheirs(m);
      }
      // They can say so for themselves only.
      const them = opponent(g.seat);
      if (msg.resigned === them) this.concede(them);
      return behind ? this.sendSync() : undefined;
    }
    // Two different games (a reload or a rematch that only one side saw):
    // both sides pick the same one, a game still being played over a
    // finished one, and the other side takes it.
    if (msg.seat !== P1 && msg.seat !== P2) throw outdated();
    const other = await build(b, a, opponent(msg.seat), msg.board, theirMoves, msg.resigned);
    if (g) {
      const mineDone = !!this.state?.result;
      const theirsDone = !!other.state.result;
      const keepMine = mineDone === theirsDone ? gameId(g.mine, g.theirs) < gameId(a, b) : theirsDone;
      if (keepMine) return this.sendSync();
    }
    return this.take(other);
  }

  private take({ game, state }: { game: RemoteGame; state: GameState }): void {
    this.game = game;
    this.state = state;
    this.seed = null;
    this.theirs = null;
    this.rematch = { mine: false, theirs: false };
    this.error = null;
    this.onChange();
  }

  private push(color: Color): void {
    if (!this.game || !this.state) return;
    applyMove(this.state, color);
    this.game.moves.push(color);
    this.onChange();
  }

  /**
   * Take a move of the other side's; throws if it is illegal. It may have been
   * played before this side's resignation got there: then it counts, and the
   * resignation stands unless the move ended the game.
   */
  private pushTheirs(color: Color): void {
    if (!this.game || !this.state) return;
    const { game, state } = this;
    const { result } = state;
    const late = !!result?.resigned && game.resigned === game.seat;
    if (late) state.result = null;
    if (!legalMoves(state).includes(color)) {
      state.result = result;
      throw illegalMove();
    }
    if (late) game.resigned = null;
    this.push(color);
    if (late) this.concede(game.seat);
  }

  /** `player` resigns, unless the game had ended. If both did at once, it counts for the one to move. */
  private concede(player: Player): void {
    if (!this.game || !this.state) return;
    const { game, state } = this;
    if (state.result && !state.result.resigned) return;
    const loser = game.resigned && game.resigned !== player ? state.toMove : player;
    game.resigned = loser;
    state.result = resignation(loser);
    this.onChange();
  }

  private sendSync(): void {
    const g = this.game;
    if (g) this.send({ t: 'sync', a: g.mine, b: g.theirs, seat: g.seat, board: g.board, moves: g.moves, resigned: g.resigned ?? null });
  }
}
