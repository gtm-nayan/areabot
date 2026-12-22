import { P1, P2, opponent, type BoardInit, type PerPlayer, type Player } from '../../engine/board.ts';
import { live } from '../../components/live.ts';
import { createEngine, searchRequest } from '../../game/engine.ts';
import { play, randomGame, type RootNode, type TreeNode } from '../../game/tree.ts';
import { OfflineGame, type Status } from './game.ts';

const MIN_DELAY = 350; // ms, so the computer's moves are visible

// Difficulty: a cap on how many full turns ahead the computer looks. Hard
// searches as deep as its time allows; ?time= alone (older links) does too.
const LEVELS = {
  easy: { name: 'Easy', maxDepth: 1, timeMs: 500 },
  normal: { name: 'Normal', maxDepth: 3, timeMs: 1000 },
  hard: { name: 'Hard', maxDepth: 63, timeMs: 1000 },
};
export type Level = keyof typeof LEVELS;

export interface ComputerGameOptions {
  board: BoardInit | null;
  side: Player | null; // null: at random, each game
  level: Level | null;
  timeMs: number; // per move, without a level
}

/** Against the engine. */
export class ComputerGame extends OfflineGame {
  readonly label: string;
  private readonly options: ComputerGameOptions;
  private readonly limits: { maxDepth: number; timeMs: number };
  private readonly engine = createEngine();
  private readonly human = live<Player>(P1);
  private readonly thinking = live<{ depth: number } | null>(null);
  private readonly error = live<string | null>(null);
  private job = 0; // counts searches, so that a late result of an earlier one is ignored

  constructor(options: ComputerGameOptions) {
    super();
    this.options = options;
    const level = options.level && LEVELS[options.level];
    this.limits = level ?? { maxDepth: 63, timeMs: options.timeMs };
    this.label = `Against the computer · ${level ? level.name : `${options.timeMs / 1000} s a move`}`;
    this.newGame();
  }

  newGame(): void {
    const { side, board } = this.options;
    this.human.set(side ?? (Math.random() < 0.5 ? P1 : P2));
    const root = randomGame(board);
    this.show(root, root);
  }

  override seat(): Player {
    return this.human();
  }

  override names(): PerPlayer<string> {
    return this.human() === P1 ? { [P1]: 'You', [P2]: 'Computer' } : { [P1]: 'Computer', [P2]: 'You' };
  }

  override canMove(): boolean {
    return super.canMove() && this.view()?.current.state.toMove === this.human();
  }

  /** Back to the user's last turn, not the computer's. */
  override undoTarget(): TreeNode | null {
    let n = super.undoTarget();
    while (n && n.state.toMove !== this.human()) n = n.parent;
    return n;
  }

  override status(): Status {
    const error = this.error();
    return error ? { text: `Engine error: ${error}`, kind: 'over' } : super.status();
  }

  protected override turnText(toMove: Player, opening: string): string {
    if (toMove === this.human()) return `Your move${opening}`;
    const depth = this.thinking()?.depth;
    return `Computer is thinking…${depth ? ` depth ${depth}` : ''}`;
  }

  /** Every new position on the board stops the computer, and starts it if it is to move. */
  protected override show(current: TreeNode, root?: RootNode): void {
    this.stop();
    super.show(current, root);
    if (!current.state.result && current.state.toMove === opponent(this.human()) && !current.children.length) this.think(current);
  }

  private async think(node: TreeNode): Promise<void> {
    const job = ++this.job;
    const started = performance.now();
    this.error.set(null);
    this.thinking.set({ depth: 0 });
    try {
      const result = await this.engine.search(searchRequest(node.state, this.limits), ({ depth }) => {
        if (job === this.job) this.thinking.set({ depth });
      });
      await new Promise((r) => setTimeout(r, Math.max(0, MIN_DELAY - (performance.now() - started))));
      if (result && job === this.job) this.show(play(node, result.move));
    } catch (e) {
      console.error(e);
      if (job === this.job) this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  private stop(): void {
    this.job++;
    if (!this.thinking()) return;
    this.thinking.set(null);
    this.engine.cancel();
  }
}
