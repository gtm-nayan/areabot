import type { BoardInit } from '../../engine/board.ts';
import { randomGame } from '../../game/tree.ts';
import { OfflineGame } from './game.ts';

/** Two players on one screen. */
export class LocalGame extends OfflineGame {
  readonly label = 'Two players, one screen';
  private readonly board: BoardInit | null;

  constructor(board: BoardInit | null) {
    super();
    this.board = board;
    this.newGame();
  }

  newGame(): void {
    const root = randomGame(this.board);
    this.show(root, root);
  }
}
