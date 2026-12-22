import { P1, P2 } from '../../engine/board.ts';
import { boardParam } from '../../game/links.ts';
import { ComputerGame, type Level } from './computer-game.ts';
import type { Game } from './game.ts';
import { LocalGame } from './local-game.ts';
import { OnlineGame } from './online-game.ts';

/**
 * Start the game a link asks for: `mode` ai (with `level` or `time`, and
 * `side`), local, remote (with `room`) or random; `board` for each.
 */
export function createGame(params: URLSearchParams): Game {
  const board = boardParam(params.get('board'));
  const mode = params.get('mode');
  if (mode === 'ai') {
    const side = params.get('side');
    return new ComputerGame({
      board,
      side: side === '1' ? P1 : side === '2' ? P2 : null,
      level: (['easy', 'normal', 'hard'] as Level[]).find((l) => l === params.get('level')) ?? null,
      timeMs: Math.min(10000, Math.max(100, Number(params.get('time')) || 1000)),
    });
  }
  if (mode === 'remote' || mode === 'random') {
    return new OnlineGame({ board, room: (params.get('room') ?? '').toLowerCase(), random: mode === 'random' });
  }
  return new LocalGame(board);
}
