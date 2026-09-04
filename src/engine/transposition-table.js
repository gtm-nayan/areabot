const TT_SIZE = 1 << 20;
const TT_MASK = TT_SIZE - 1;

export const TT_EMPTY = 0;
export const TT_EXACT = 1;
export const TT_LOWER = 2;
export const TT_UPPER = 3;

export class TranspositionTable {
  constructor() {
    this.keys = new Uint32Array(TT_SIZE);
    this.depth = new Uint8Array(TT_SIZE);
    this.score = new Float32Array(TT_SIZE);
    this.flag = new Uint8Array(TT_SIZE);
    this.bestMove = new Int8Array(TT_SIZE);
    this.age = new Uint32Array(TT_SIZE);
    this.generation = 1;
  }

  clear() {
    this.keys.fill(0);
    this.depth.fill(0);
    this.flag.fill(TT_EMPTY);
    this.bestMove.fill(-1);
    this.age.fill(0);
    this.generation = 1;
  }

  newGeneration() {
    this.generation++;
    if (this.generation === 0) {
      this.clear();
    }
  }

  static packPositionKey(state) {
    return (
      (state.zobristHash ^
        ((state.p1Color * 0x9e3779b1) >>> 0) ^
        ((state.p2Color * 0x85ebca6b) >>> 0) ^
        ((state.p1Count * 0xc2b2ae35) >>> 0) ^
        ((state.p2Count * 0x27d4eb2f) >>> 0)) >>> 0
    );
  }

  static packKey(zobristHash, p1Color, p2Color, isMaximizing) {
    return (
      (zobristHash ^
        ((p1Color * 0x9e3779b1) >>> 0) ^
        ((p2Color * 0x85ebca6b) >>> 0) ^
        (isMaximizing ? 0xdeadbeef : 0)) >>> 0
    );
  }

  probe(key, depth, alpha, beta) {
    const idx = key & TT_MASK;
    if (this.keys[idx] !== key || this.age[idx] !== this.generation) {
      return { hit: false, bestMove: -1 };
    }

    const storedMove = this.bestMove[idx];
    if (this.depth[idx] < depth) {
      return { hit: false, bestMove: storedMove };
    }

    const storedScore = this.score[idx];
    const storedFlag = this.flag[idx];

    if (storedFlag === TT_EXACT) {
      return { hit: true, score: storedScore, bestMove: storedMove };
    }
    if (storedFlag === TT_LOWER && storedScore >= beta) {
      return { hit: true, score: storedScore, bestMove: storedMove };
    }
    if (storedFlag === TT_UPPER && storedScore <= alpha) {
      return { hit: true, score: storedScore, bestMove: storedMove };
    }

    return { hit: false, bestMove: storedMove };
  }

  store(key, depth, score, flag, move) {
    const idx = key & TT_MASK;
    if (
      this.keys[idx] === key &&
      this.age[idx] === this.generation &&
      this.depth[idx] > depth
    ) {
      return;
    }

    this.keys[idx] = key;
    this.age[idx] = this.generation;
    this.depth[idx] = depth;
    this.score[idx] = score;
    this.flag[idx] = flag;
    if (move >= 0) {
      this.bestMove[idx] = move;
    }
  }
}
