import { legalMoves, resignation, type Color, type PerPlayer, type Player } from '../../engine/board.ts';
import { live } from '../../components/live.ts';
import { outcome, PLAYER_NAMES } from '../../game/dom.ts';
import { lastOf, play, turnOf, type RootNode, type TreeNode } from '../../game/tree.ts';

/** The game (a tree with a single line) and the position of it on the board. */
interface GameView {
  root: RootNode;
  current: TreeNode;
}

export interface Status {
  text: string;
  kind?: 'over' | 'viewing';
}

/** What every kind of game shares: the moves so far, and looking back through them. */
export abstract class Game {
  /** Null until there is a board. */
  readonly view = live<GameView | null>(null);
  abstract readonly label: string;

  /** This browser's player, if it has one (not on a shared screen). */
  seat(): Player | null {
    return null;
  }

  names(): PerPlayer<string> {
    return PLAYER_NAMES;
  }

  last(): TreeNode | null {
    const v = this.view();
    return v && lastOf(v.root);
  }

  atEnd(): boolean {
    return this.view()?.current === this.last();
  }

  over(): boolean {
    return !!this.last()?.state.result;
  }

  /** Whether the user may move in the position on the board. */
  canMove(): boolean {
    const v = this.view();
    return !!v && !v.current.state.result;
  }

  pick(color: Color): void {
    const v = this.view();
    if (!v || !this.canMove() || !legalMoves(v.current.state).includes(color)) return;
    v.current.children.length = 0; // a move from an earlier position replaces what followed
    this.show(play(v.current, color));
  }

  goTo(node: TreeNode): void {
    if (node !== this.view()?.current) this.show(node);
  }

  /** Where Undo goes, if anywhere: a move back, or to before a resignation. */
  undoTarget(): TreeNode | null {
    const n = this.view()?.current;
    return n?.state.result?.resigned ? n : n?.parent ?? null;
  }

  undo(): void {
    const n = this.undoTarget();
    if (!n) return;
    n.children.length = 0;
    if (n.state.result?.resigned) n.state = { ...n.state, result: null };
    this.show(n);
  }

  /** Who the Resign button gives up for: this browser's player, or on a shared screen the one to move. */
  resigner(): Player | null {
    const last = this.last();
    return !last || last.state.result ? null : this.seat() ?? last.state.toMove;
  }

  resign(): void {
    const loser = this.resigner();
    const last = this.last();
    if (!loser || !last) return;
    last.state = { ...last.state, result: resignation(loser) };
    this.show(last);
  }

  /** What the banner under the board says. */
  status(): Status {
    const v = this.view();
    if (!v) return { text: this.waitingText() };
    const { state } = v.current;
    if (state.result) return { text: outcome(state, this.names()), kind: 'over' };
    if (!this.atEnd()) return { text: `Viewing turn ${turnOf(v.current)} · ⏭ returns to the game`, kind: 'viewing' };
    return { text: this.turnText(state.toMove, v.current.ply === 0 ? ' · picked at random to start' : '') };
  }

  /** The banner while there is no board. */
  protected waitingText(): string {
    return '';
  }

  /** The banner while `toMove` is to move; `opening` goes after who that is. */
  protected turnText(toMove: Player, opening: string): string {
    return `${this.names()[toMove]} to move${opening}`;
  }

  /** Put a position on the board, of a new game if `root` is given. */
  protected show(current: TreeNode, root = this.view()!.root): void {
    this.view.set({ root, current });
  }
}

/** A game this page sets up by itself, so it can start another at any time. */
export abstract class OfflineGame extends Game {
  abstract newGame(): void;
}
