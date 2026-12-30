import { P1, createGame, type BoardInit, type Color, type PerPlayer, type Player } from '../../engine/board.ts';
import { live } from '../../components/live.ts';
import { loadJson } from '../../game/dom.ts';
import { randomUrl, remoteUrl, validRoom } from '../../game/links.ts';
import type { Lobby } from '../../game/lobby.ts';
import { RemoteMatch } from '../../game/remote.ts';
import type { Room } from '../../game/room.ts';
import { createTree, lastOf, play, type TreeNode } from '../../game/tree.ts';
import { ChatLog } from './chat-log.ts';
import { Game } from './game.ts';

interface OnlineGameOptions {
  board: BoardInit | null;
  room: string;
  random: boolean; // against whoever else is looking, not a friend
}

/**
 * Online (remote.ts, over room.ts), against a friend or a random opponent
 * (lobby.ts). The match knows the game; this shows it and keeps it going.
 */
export class OnlineGame extends Game {
  readonly label: string;
  readonly random: boolean;
  readonly match = live<RemoteMatch | null>(null); // null while looking for an opponent
  readonly looking = live(0); // how many others are looking for one too
  readonly chat = new ChatLog((msg) => this.room?.send(msg));
  private readonly board: BoardInit | null;
  private readonly joined = performance.now(); // or started looking: decides who is Player 1
  private readonly roomError = live<string | null>(null);
  private code = '';
  private room: Room | null = null;
  private lobby: Lobby | null = null;
  private connection = 0; // counts rooms and lobbies, so that a late callback of an earlier one is ignored
  private shownGame = ''; // which of the match's games is on the board

  constructor({ board, room, random }: OnlineGameOptions) {
    super();
    this.board = board;
    this.random = random;
    this.label = random ? 'Online game · random opponent' : `Online game · room ${room}`;
    if (validRoom(room)) this.enter(room); // with a random opponent too: a reload mid-game
    else if (random) this.findOpponent();
    else this.roomError.set('This link has no valid room code. Start a game from the home page.');
  }

  // ---------- what the page shows ----------

  connected(): boolean {
    return this.match()?.connected ?? false;
  }

  error(): string | null {
    return this.match()?.error ?? this.roomError();
  }

  /** The link to send a friend. */
  inviteUrl(): string {
    return new URL(remoteUrl(this.code, this.board), location.href).href;
  }

  /** The link that looks for someone else. */
  nextOpponentUrl(): string {
    return randomUrl(this.board);
  }

  connectionText(): string {
    const match = this.match();
    if (match?.connected) return 'Opponent connected';
    if (match?.game) return 'Opponent away';
    if (!this.random) return 'Waiting for your opponent';
    if (match) return 'Connecting to your opponent';
    const others = this.looking();
    return others ? `${others} other${others === 1 ? '' : 's'} looking right now` : 'Nobody else is looking right now';
  }

  /** The tab's title says when there is something to come back for. */
  title(): string {
    const unread = this.chat.unread();
    let what = this.random ? 'Looking for an opponent…' : 'Waiting for your opponent…';
    if (this.over()) what = 'Game over';
    else if (this.view()) what = this.match()?.myTurn ? '● Your move' : "Opponent's move";
    return `${unread ? `(${unread}) ` : ''}${what}`;
  }

  override seat(): Player | null {
    return this.match()?.game?.seat ?? null;
  }

  override names(): PerPlayer<string> {
    const seat = this.seat();
    if (!seat) return super.names();
    return seat === P1 ? { 1: 'You', 2: 'Opponent' } : { 1: 'Opponent', 2: 'You' };
  }

  override canMove(): boolean {
    return super.canMove() && this.atEnd() && !!this.match()?.myTurn;
  }

  override pick(color: Color): void {
    if (this.canMove()) this.match()?.play(color); // the match reports it back, and follow() shows it
  }

  override resign(): void {
    this.match()?.resign(); // likewise
  }

  override undoTarget(): null {
    return null;
  }

  protected override waitingText(): string {
    if (this.error()) return 'The game could not start.';
    if (this.connected()) return 'Connected · agreeing on a board…';
    if (!this.random) return 'Waiting for your opponent to open the link…';
    return this.match() ? 'Found an opponent · connecting…' : 'Looking for an opponent…';
  }

  protected override turnText(_toMove: Player, opening: string): string {
    if (!this.connected()) return 'Your opponent is away · waiting for them to come back';
    return this.match()?.myTurn ? `Your move${opening}` : `Waiting for your opponent's move${opening}`;
  }

  // ---------- connecting ----------

  /** Meet the opponent in room `code`, resuming this tab's game there if it has one. */
  private enter(code: string): void {
    this.code = code;
    const store = `areabot.remote.${code}`;
    const id = ++this.connection;
    const live = () => id === this.connection;
    const match = new RemoteMatch({
      board: this.board,
      joined: this.joined,
      saved: loadJson(sessionStorage, store),
      send: (msg) => this.room?.send(msg),
      onChange: () => {
        if (!live()) return;
        if (match.game) {
          sessionStorage.setItem(store, JSON.stringify(match.save()));
          // A reload should come back to this game, not look for another.
          if (this.random) history.replaceState(null, '', randomUrl(this.board, code));
        }
        this.follow(match);
      },
    });
    this.match.set(match);
    this.chat.open(code);
    import('../../game/room.ts').then(({ openRoom }) => openRoom(code, {
      onPeer: (here) => {
        if (!live()) return;
        if (here) {
          this.roomError.set(null);
          this.closeLobby(); // the two have met
          match.peerJoined();
        } else if (this.random && !match.game) {
          this.findOpponent(); // gone before the game began
        } else {
          match.peerLeft();
        }
      },
      onMessage: (msg) => {
        if (live() && !this.chat.receive(msg)) match.receive(msg);
      },
      onError: (text) => {
        if (live()) this.roomError.set(text);
      },
    })).then((room) => {
      if (live()) this.room = room;
      else room.close();
    }, this.connectFailed);
  }

  /** Leave the current room, if any, before a game has started in it. */
  private leave(): void {
    this.connection++;
    this.room?.close();
    this.room = null;
    this.match.set(null);
  }

  /** Look for a random opponent; once found, the two meet in a room of their own. */
  private findOpponent(): void {
    this.leave();
    this.closeLobby();
    this.looking.set(0);
    import('../../game/lobby.ts').then(({ openLobby }) => openLobby({
      onMatch: (code) => this.enter(code),
      onLost: () => this.leave(),
      onCount: (n) => {
        this.looking.set(n);
        this.roomError.set(null);
      },
      onError: (text) => this.roomError.set(text),
      // Needs a new name when the match protocol changes, so that versions don't mix.
    }, { lobby: import.meta.env.DEV ? 'dev' : 'v3' })).then((lobby) => { this.lobby = lobby; }, this.connectFailed);
  }

  private closeLobby(): void {
    this.lobby?.close();
    this.lobby = null;
  }

  private readonly connectFailed = (e: Error): void => {
    this.roomError.set(`Could not start the connection: ${e.message}`);
  };

  /** Bring the board up to date with the match: a new game, its new moves, or a resignation. */
  private follow(match: RemoteMatch): void {
    this.match.touch();
    const g = match.game;
    if (!g) return;
    const id = `${g.mine}:${g.theirs}`;
    if (id !== this.shownGame) {
      this.shownGame = id;
      const root = createTree(createGame(g.grid, g.first));
      this.show(root, root);
    }
    const v = this.view()!;
    const before = lastOf(v.root);
    const shown = before.state.result;
    const moves = g.moves.slice(before.ply);
    // A move that crossed a resignation goes before it.
    if (moves.length && shown?.resigned) before.state = { ...before.state, result: null };
    let last: TreeNode = before;
    for (const move of moves) last = play(last, move);
    const result = match.state?.result ?? null;
    if (result?.resigned && last.state.result?.winner !== result.winner) last.state = { ...last.state, result };
    // Someone looking back through the moves stays where they are.
    if (last !== before || last.state.result !== shown) this.show(v.current === before ? last : v.current);
  }
}
