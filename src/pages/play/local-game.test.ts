import { expect, it } from 'vitest';
import { legalMoves, opponent } from '../../engine/board.ts';
import { LocalGame } from './local-game.ts';

it('resigns for the player to move, until undone', () => {
  const game = new LocalGame(null);
  game.pick(legalMoves(game.last()!.state)[0]);
  const end = game.last()!;
  const loser = end.state.toMove;
  game.goTo(end.parent!); // looking back: it is still the game that is given up
  game.resign();
  expect(game.view()?.current).toBe(end);
  expect(game.over()).toBe(true);
  expect(game.canMove()).toBe(false);
  expect(game.resigner()).toBe(null);
  expect(game.status()).toEqual({ text: `Player ${opponent(loser)} wins by resignation`, kind: 'over' });

  game.undo();
  expect(game.last()).toBe(end);
  expect(game.over()).toBe(false);
  expect(game.canMove()).toBe(true);
  game.undo();
  expect(game.last()?.ply).toBe(0);
});
