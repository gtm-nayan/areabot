import { createBoardState } from './board.js';
import { GreedyEngine } from './greedy-engine.js';

const board = createBoardState();
const engine = new GreedyEngine(board);

self.onmessage = (event) => {
  const { id, type, snapshot, player, color } = event.data;

  try {
    board.syncState(snapshot);

    if (type === 'listMoves') {
      self.postMessage({ id, colors: engine.getValidMoveColors() });
      return;
    }

    if (type === 'evaluate') {
      self.postMessage({ id, evaluation: engine.evaluateRootMove(player, color) });
      return;
    }

    const result = engine.getBestMove(player);
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({
      id,
      error: error instanceof Error ? error.message : 'Search failed',
    });
  }
};
