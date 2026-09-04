import { TARGET_WIN } from './config.js';

export class GreedyEngine {
  constructor(board) {
    this.board = board;
  }

  getBestMove(player) {
    const moves = new Int8Array(3);
    const moveCount = this.board.getValidMoves(moves);

    if (moveCount === 0) {
      return { bestMove: -1, captures: 0, oppDenied: 0 };
    }

    const opp = 3 - player;
    const oppOffset = opp === 1 ? 0 : 5;
    const { frontierColorCounts } = this.board;
    const countBefore = player === 1 ? this.board.p1Count : this.board.p2Count;

    let bestMove = moves[0];
    let bestScore = -Infinity;
    let bestCaptures = 0;
    let bestOppDenied = 0;

    for (let i = 0; i < moveCount; i++) {
      const color = moves[i];
      const oppDenied = frontierColorCounts[oppOffset + color];
      const mInfo = this.board.makeMove(player, color);
      const captures = mInfo.newlyCapturedCount;

      if (countBefore + captures >= TARGET_WIN) {
        this.board.unmakeMove(player, mInfo.oldColor, mInfo.startUndoPtr, captures);
        return { bestMove: color, captures, oppDenied };
      }

      const score = captures * 10 + oppDenied * 6;
      this.board.unmakeMove(player, mInfo.oldColor, mInfo.startUndoPtr, captures);

      if (score > bestScore) {
        bestScore = score;
        bestMove = color;
        bestCaptures = captures;
        bestOppDenied = oppDenied;
      }
    }

    return { bestMove, captures: bestCaptures, oppDenied: bestOppDenied };
  }
}
