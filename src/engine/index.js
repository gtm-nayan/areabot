export { WIDTH, HEIGHT, TOTAL_CELLS, TARGET_WIN, COLORS, COLOR_NAMES, CHAR_TO_INT, INT_TO_CHAR } from './config.js';
export { createBoardState, getValidMovesFromColors } from './board.js';
export { getGameResult } from './game-result.js';
export {
  RECORD_VERSION,
  encodeGrid,
  decodeGrid,
  encodeOwnership,
  decodeOwnership,
  decodeMoves,
  encodePosition,
  createGameRecorder,
  validateRecord,
  decodeRecord,
  replayRecord,
  encodeCompact,
  decodeCompact,
} from './game-record.js';
export { AreaEngine } from './area-engine.js';
export { GreedyEngine } from './greedy-engine.js';
export { TranspositionTable } from './transposition-table.js';
