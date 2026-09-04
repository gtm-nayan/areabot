import { createBoardState } from './board.js';
import { AreaEngine } from './area-engine.js';

const board = createBoardState();
const engine = new AreaEngine(board);

self.onmessage = function (e) {
  const { type, state, player, maxDepth, timeLimitMs, requestId } = e.data;

  if (type === 'RESET_TT') {
    engine.resetTranspositionTable();
    return;
  }

  if (type === 'COMPUTE_ROOT_MOVE') {
    const { rootMove } = e.data;
    board.syncState(state);
    engine.prepareForSearch(state);
    engine.beginSearch(timeLimitMs);
    const t0 = performance.now();
    const res = engine.searchRootMove(player, rootMove, maxDepth);
    const elapsed = (performance.now() - t0) / 1000;
    self.postMessage({
      type: 'ROOT_MOVE_RESULT',
      requestId,
      rootMove,
      score: res.score,
      depthReached: res.depthReached,
      nodes: res.nodes,
      elapsed,
    });
    return;
  }

  if (type === 'COMPUTE_MOVE') {
    board.syncState(state);
    engine.prepareForSearch(state);
    const t0 = performance.now();
    const res = engine.getBestMoveIterative(player, maxDepth, timeLimitMs);
    const elapsed = (performance.now() - t0) / 1000;
    self.postMessage({
      type: 'MOVE_RESULT',
      requestId,
      bestMove: res.bestMove,
      depthReached: res.depthReached,
      nodes: res.nodes,
      elapsed,
    });
  }
};
