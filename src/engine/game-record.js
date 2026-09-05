import { TOTAL_CELLS, CHAR_TO_INT, INT_TO_CHAR } from './config.js';
import { createBoardState } from './board.js';
import { getGameResult } from './game-result.js';

export const RECORD_VERSION = 1;

/** @typedef {{ status: 'win', winner: 1 | 2 } | { status: 'draw' }} GameResult */

/**
 * @typedef {Object} GameRecord
 * @property {number} v - Format version
 * @property {string} grid - Initial board colors (1080 B/Y/G/P/R chars)
 * @property {string} [init] - Board init strategy used ('random' | 'half-rotate')
 * @property {string} moves - Move colors in turn order (P1 first)
 * @property {number} [mode] - Play mode (1=HvAI, 2=HvH, 3=AIvAI)
 * @property {string} [engine] - AI engine type ('greedy')
 * @property {GameResult} [result] - Final outcome
 * @property {string} [timestamp] - ISO timestamp when record was finalized
 */

/**
 * @typedef {Object} PositionSnapshot
 * @property {number} v
 * @property {string} grid
 * @property {string} owner - '.' = unowned, '1' = P1, '2' = P2
 * @property {string} p1Color
 * @property {string} p2Color
 * @property {number} p1Count
 * @property {number} p2Count
 * @property {1 | 2} currentPlayer
 */

/**
 * Encode a grid Uint8Array as a 1080-character color string.
 * @param {Uint8Array} grid
 * @returns {string}
 */
export function encodeGrid(grid) {
  let s = '';
  for (let i = 0; i < TOTAL_CELLS; i++) {
    s += INT_TO_CHAR[grid[i]];
  }
  return s;
}

/**
 * Decode a color string into a new Uint8Array.
 * @param {string} gridString
 * @returns {Uint8Array}
 */
export function decodeGrid(gridString) {
  if (gridString.length !== TOTAL_CELLS) {
    throw new Error(`Grid string must be ${TOTAL_CELLS} characters, got ${gridString.length}`);
  }

  const grid = new Uint8Array(TOTAL_CELLS);
  for (let i = 0; i < TOTAL_CELLS; i++) {
    const color = CHAR_TO_INT[gridString[i]];
    if (color === undefined) {
      throw new Error(`Invalid color character '${gridString[i]}' at index ${i}`);
    }
    grid[i] = color;
  }
  return grid;
}

/**
 * Encode ownership as a 1080-character string ('.' | '1' | '2').
 * @param {Uint8Array} owner
 * @returns {string}
 */
export function encodeOwnership(owner) {
  let s = '';
  for (let i = 0; i < TOTAL_CELLS; i++) {
    const o = owner[i];
    s += o === 0 ? '.' : String(o);
  }
  return s;
}

/**
 * Decode an ownership string into a new Uint8Array.
 * @param {string} ownerString
 * @returns {Uint8Array}
 */
export function decodeOwnership(ownerString) {
  if (ownerString.length !== TOTAL_CELLS) {
    throw new Error(`Ownership string must be ${TOTAL_CELLS} characters, got ${ownerString.length}`);
  }

  const owner = new Uint8Array(TOTAL_CELLS);
  for (let i = 0; i < TOTAL_CELLS; i++) {
    const ch = ownerString[i];
    if (ch === '.') owner[i] = 0;
    else if (ch === '1') owner[i] = 1;
    else if (ch === '2') owner[i] = 2;
    else throw new Error(`Invalid ownership character '${ch}' at index ${i}`);
  }
  return owner;
}

/**
 * Decode a move color string into an array of color indices.
 * @param {string} moveString
 * @returns {number[]}
 */
export function decodeMoves(moveString) {
  const moves = [];
  for (let i = 0; i < moveString.length; i++) {
    const color = CHAR_TO_INT[moveString[i]];
    if (color === undefined) {
      throw new Error(`Invalid move color '${moveString[i]}' at index ${i}`);
    }
    moves.push(color);
  }
  return moves;
}

/**
 * Encode the current board position for mid-game analysis.
 * @param {ReturnType<typeof createBoardState>} board
 * @param {1 | 2} currentPlayer
 * @returns {PositionSnapshot}
 */
export function encodePosition(board, currentPlayer) {
  return {
    v: RECORD_VERSION,
    grid: encodeGrid(board.grid),
    owner: encodeOwnership(board.owner),
    p1Color: INT_TO_CHAR[board.p1Color],
    p2Color: INT_TO_CHAR[board.p2Color],
    p1Count: board.p1Count,
    p2Count: board.p2Count,
    currentPlayer,
  };
}

/**
 * Create a recorder that tracks moves during live play.
 * @param {Object} [meta]
 * @param {number} [meta.mode]
 * @param {string} [meta.engine]
 * @returns {{
 *   setInitialState: (board: ReturnType<typeof createBoardState>, strategy: string) => void,
 *   recordMove: (color: number) => void,
 *   getMoveCount: () => number,
 *   getMoves: () => number[],
 *   encodeMoveString: () => string,
 *   toRecord: (result?: GameResult | null) => GameRecord,
 *   toJSON: (result?: GameResult | null) => string,
 * }}
 */
export function createGameRecorder(meta = {}) {
  /** @type {number[]} */
  const moves = [];
  let initialGrid = null;
  let initStrategy = null;

  return {
    setInitialState(board, strategy) {
      initialGrid = encodeGrid(board.grid);
      initStrategy = strategy;
    },

    restoreState(grid, strategy, moveColors = []) {
      initialGrid = grid;
      initStrategy = strategy;
      moves.length = 0;
      for (const color of moveColors) {
        moves.push(color);
      }
    },

    recordMove(color) {
      moves.push(color);
    },

    getMoveCount() {
      return moves.length;
    },

    getMoves() {
      return [...moves];
    },

    encodeMoveString() {
      return moves.map((c) => INT_TO_CHAR[c]).join('');
    },

    toRecord(result = null) {
      if (!initialGrid) {
        throw new Error('Initial state not set — call setInitialState first');
      }

      /** @type {GameRecord} */
      const record = {
        v: RECORD_VERSION,
        grid: initialGrid,
        moves: moves.map((c) => INT_TO_CHAR[c]).join(''),
      };

      if (initStrategy) record.init = initStrategy;
      if (meta.mode !== undefined) record.mode = meta.mode;
      if (meta.engine) record.engine = meta.engine;
      if (result) record.result = result;
      if (result) record.timestamp = new Date().toISOString();

      return record;
    },

    toJSON(result = null) {
      return JSON.stringify(this.toRecord(result));
    },
  };
}

/**
 * Validate a game record object.
 * @param {unknown} record
 * @returns {record is GameRecord}
 */
export function validateRecord(record) {
  if (!record || typeof record !== 'object') return false;

  const r = /** @type {GameRecord} */ (record);
  if (r.v !== RECORD_VERSION) return false;
  if (typeof r.grid !== 'string' || r.grid.length !== TOTAL_CELLS) return false;
  if (typeof r.moves !== 'string') return false;

  try {
    decodeGrid(r.grid);
    decodeMoves(r.moves);
  } catch {
    return false;
  }

  return true;
}

/**
 * Parse a JSON game record string.
 * @param {string} json
 * @returns {GameRecord}
 */
export function decodeRecord(json) {
  const record = JSON.parse(json);
  if (!validateRecord(record)) {
    throw new Error('Invalid game record');
  }
  return record;
}

/**
 * Replay a game record on a board, returning the final player to move next.
 * @param {GameRecord} record
 * @param {ReturnType<typeof createBoardState>} [board]
 * @returns {{ board: ReturnType<typeof createBoardState>, currentPlayer: 1 | 2, result: GameResult | null }}
 */
export function replayRecord(record, board = createBoardState()) {
  if (!validateRecord(record)) {
    throw new Error('Invalid game record');
  }

  board.initBoard(record.init ?? 'random', record.grid);

  const moveColors = decodeMoves(record.moves);
  let currentPlayer = 1;

  for (const color of moveColors) {
    board.makeMoveSimple(currentPlayer, color);
    currentPlayer = currentPlayer === 1 ? 2 : 1;
  }

  return {
    board,
    currentPlayer,
    result: getGameResult(board),
  };
}

/**
 * Serialize a game record to a compact single-line string.
 * @param {GameRecord} record
 * @returns {string}
 */
export function encodeCompact(record) {
  const parts = [`v${record.v}`, `g${record.grid}`, `m${record.moves}`];
  if (record.init) parts.push(`i${record.init}`);
  if (record.mode !== undefined) parts.push(`o${record.mode}`);
  if (record.engine) parts.push(`e${record.engine}`);
  if (record.result) {
    parts.push(record.result.status === 'draw' ? 'rdraw' : `rw${record.result.winner}`);
  }
  return parts.join('|');
}

/**
 * Parse a compact game record string.
 * @param {string} compact
 * @returns {GameRecord}
 */
export function decodeCompact(compact) {
  /** @type {Partial<GameRecord>} */
  const record = { v: RECORD_VERSION };

  for (const part of compact.split('|')) {
    if (part.startsWith('v')) record.v = parseInt(part.slice(1), 10);
    else if (part.startsWith('g')) record.grid = part.slice(1);
    else if (part.startsWith('m')) record.moves = part.slice(1);
    else if (part.startsWith('i')) record.init = part.slice(1);
    else if (part.startsWith('o')) record.mode = parseInt(part.slice(1), 10);
    else if (part.startsWith('e')) record.engine = part.slice(1);
    else if (part === 'rdraw') record.result = { status: 'draw' };
    else if (part.startsWith('rw')) record.result = { status: 'win', winner: parseInt(part.slice(2), 10) };
  }

  if (!validateRecord(record)) {
    throw new Error('Invalid compact game record');
  }
  return /** @type {GameRecord} */ (record);
}
