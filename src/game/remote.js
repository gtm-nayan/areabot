// A game between two browsers, with no server to referee it. The two sides
// agree on a random seed that neither chose alone: each commits to a random
// number (sends its hash), and reveals it only once the other side has
// committed or revealed. The seed decides the board, who plays which corner
// and who moves first, and each side checks every move the other sends.
//
// No DOM and no networking: the caller passes `send` and feeds in what
// arrives (room.js does it over WebRTC). Messages must arrive in order.

import { P1, P2, opponent, generateGrid, createGame, applyMove, legalMoves } from '../engine/board.js';
import { boardParam } from './links.js';

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (text) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
const randomNumber = () => hex(crypto.getRandomValues(new Uint8Array(16)));
const gameId = (a, b) => [a, b].sort().join(':');

/** sfc32: a small seeded generator of floats in [0, 1). */
function sfc32(a, b, c, d) {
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

/** The game the two revealed numbers stand for, seen by the side that chose `mine`. */
export async function deriveGame(mine, theirs, board) {
  const [lo] = [mine, theirs].sort();
  const seed = await sha256(`areabot:${gameId(mine, theirs)}`);
  const word = (k) => parseInt(seed.slice(k * 8, k * 8 + 8), 16);
  const loSeat = word(0) & 1 ? P2 : P1;
  return {
    seat: mine === lo ? loSeat : opponent(loSeat),
    first: word(0) & 2 ? P2 : P1,
    grid: generateGrid(board, sfc32(word(1), word(2), word(3), word(4))),
  };
}

/** A game and its position after `moves`; throws on an illegal move. */
async function build(mine, theirs, board, moves) {
  const type = boardParam(board) ?? 'random';
  const derived = await deriveGame(mine, theirs, type);
  const state = createGame(derived.grid, derived.first);
  for (const m of moves) {
    if (state.result || !legalMoves(state).includes(m)) throw new Error('The game record has an illegal move.');
    applyMove(state, m);
  }
  return { game: { mine, theirs, board: type, ...derived, moves: [...moves] }, state };
}

export class RemoteMatch {
  /**
   * `send(msg)` delivers to the other side; `onChange()` is called whenever
   * something changes. `board`: the board type this side asks for, or null.
   * `saved`: what save() returned, to resume after a reload.
   */
  constructor({ send, onChange = () => {}, board = null, saved = null }) {
    this.send = send;
    this.onChange = onChange;
    this.board = boardParam(board);
    this.connected = false;
    this.game = null; // { mine, theirs, board, seat, first, grid, moves }
    this.state = null; // the position after game.moves
    this.seed = null; // this side's { number, commit, revealed } while agreeing on a seed
    this.theirs = null; // the other side's commitment: { commit, board }
    this.rematch = { mine: false, theirs: false };
    this.error = null;
    this.queue = Promise.resolve();
    if (saved) this.enqueue(async () => this.take(await build(saved.mine, saved.theirs, saved.board, saved.moves)));
  }

  /** Events are handled one at a time, in order. */
  enqueue(fn) {
    this.queue = this.queue.then(fn).catch((e) => {
      this.error = e.message;
      this.onChange();
    });
    return this.queue;
  }

  get myTurn() {
    return !!this.state && !this.state.result && this.state.toMove === this.game.seat;
  }

  /** Enough to resume the game after a reload. */
  save() {
    const g = this.game;
    return g && { mine: g.mine, theirs: g.theirs, board: g.board, moves: g.moves };
  }

  peerJoined() {
    this.connected = true;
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

  peerLeft() {
    this.connected = false;
    this.onChange();
    return this.enqueue(() => {
      this.seed = null;
      this.theirs = null;
      this.rematch = { mine: false, theirs: false };
      this.onChange();
    });
  }

  receive(msg) {
    return this.enqueue(() => this.handle(msg));
  }

  /** This side's move; false if it isn't this side's turn or the move is illegal. */
  play(color) {
    if (!this.myTurn || !legalMoves(this.state).includes(color)) return false;
    this.send({ t: 'move', ply: this.game.moves.length, c: color });
    this.push(color);
    return true;
  }

  /** After a game: a new one starts once both sides have asked. */
  requestRematch() {
    if (!this.state?.result || this.rematch.mine) return;
    this.rematch.mine = true;
    this.send({ t: 'rematch' });
    this.onChange();
    if (this.rematch.theirs) this.enqueue(() => this.commit());
  }

  // ---------- internals ----------

  /** Whether a new seed is being agreed: before the first game, or for a rematch. */
  get seeding() {
    return !this.game || (!!this.state.result && this.rematch.mine && this.rematch.theirs);
  }

  async commit() {
    if (this.seed) return;
    const number = randomNumber();
    this.seed = { number, commit: await sha256(number), revealed: false };
    this.send({ t: 'commit', commit: this.seed.commit, board: this.board });
  }

  reveal() {
    if (this.seed.revealed) return;
    this.seed.revealed = true;
    this.send({ t: 'reveal', number: this.seed.number, board: this.board });
  }

  async handle(msg) {
    switch (msg?.t) {
      case 'commit':
        // During a game, a commitment means the other side lost it (a reload): send it back.
        if (!this.seeding) return this.sendSync();
        this.theirs = { commit: String(msg.commit), board: boardParam(msg.board) };
        await this.commit();
        return this.reveal();
      case 'reveal': {
        if (!this.seeding) return undefined;
        // Without their commitment, they revealed before seeing anything of
        // this side's number but its commitment, which binds it: safe to take.
        const number = String(msg.number);
        const commit = await sha256(number);
        if (this.theirs && commit !== this.theirs.commit) {
          throw new Error("The opponent's random number does not match what it committed to.");
        }
        const theirBoard = this.theirs ? this.theirs.board : boardParam(msg.board);
        await this.commit();
        this.reveal();
        // Both sides order the two board requests the same way.
        const [a, b] = this.seed.commit < commit ? [this.board, theirBoard] : [theirBoard, this.board];
        return this.take(await build(this.seed.number, number, a ?? b ?? 'random', []));
      }
      case 'move': {
        if (!this.game || !Number.isInteger(msg.ply)) return undefined;
        const have = this.game.moves.length;
        if (msg.ply < have) return undefined; // a repeat
        if (msg.ply > have) return this.sendSync(); // missed some: the answer brings them
        if (this.state.result || this.state.toMove === this.game.seat || !legalMoves(this.state).includes(msg.c)) {
          throw new Error('The opponent sent an illegal move.');
        }
        return this.push(msg.c);
      }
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
  async onSync({ a, b, board, moves }) {
    const theirMoves = Array.isArray(moves) ? moves : [];
    const g = this.game;
    if (g && g.mine === b && g.theirs === a) {
      const have = g.moves.length;
      if (theirMoves.length < have) return this.sendSync(); // they are behind
      if (theirMoves.slice(0, have).some((m, i) => m !== g.moves[i])) throw new Error('The two copies of the game differ.');
      for (const m of theirMoves.slice(have)) {
        if (this.state.result || !legalMoves(this.state).includes(m)) throw new Error('The opponent sent an illegal move.');
        this.push(m);
      }
      return undefined;
    }
    // Two different games (a reload or a rematch that only one side saw):
    // both sides pick the same one, a game still being played over a
    // finished one, and the other side takes it.
    const other = await build(String(b), String(a), board, theirMoves);
    if (g) {
      const mineDone = !!this.state.result;
      const theirsDone = !!other.state.result;
      const keepMine = mineDone === theirsDone ? gameId(g.mine, g.theirs) < gameId(a, b) : theirsDone;
      if (keepMine) return this.sendSync();
    }
    return this.take(other);
  }

  take({ game, state }) {
    this.game = game;
    this.state = state;
    this.seed = null;
    this.theirs = null;
    this.rematch = { mine: false, theirs: false };
    this.error = null;
    this.onChange();
  }

  push(color) {
    applyMove(this.state, color);
    this.game.moves.push(color);
    this.onChange();
  }

  sendSync() {
    const g = this.game;
    this.send({ t: 'sync', a: g.mine, b: g.theirs, board: g.board, moves: g.moves });
  }
}
