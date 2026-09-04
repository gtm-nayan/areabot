import { WIDTH, HEIGHT, TOTAL_CELLS, CHAR_TO_INT } from './config.js';

function buildNeighbors() {
  const neighbors = new Array(TOTAL_CELLS);
  for (let r = 0; r < HEIGHT; r++) {
    for (let c = 0; c < WIDTH; c++) {
      const idx = r * WIDTH + c;
      const n = [];
      if (r > 0) n.push((r - 1) * WIDTH + c);
      if (r < HEIGHT - 1) n.push((r + 1) * WIDTH + c);
      if (c > 0) n.push(r * WIDTH + (c - 1));
      if (c < WIDTH - 1) n.push(r * WIDTH + (c + 1));
      neighbors[idx] = Int16Array.from(n);
    }
  }
  return neighbors;
}

function buildZobristTables() {
  const zobristP1 = new Uint32Array(TOTAL_CELLS);
  const zobristP2 = new Uint32Array(TOTAL_CELLS);
  for (let i = 0; i < TOTAL_CELLS; i++) {
    zobristP1[i] = (Math.random() * 0xffffffff) >>> 0;
    zobristP2[i] = (Math.random() * 0xffffffff) >>> 0;
  }
  return { zobristP1, zobristP2 };
}

const NEIGHBORS = buildNeighbors();
const { zobristP1: ZOBRIST_P1, zobristP2: ZOBRIST_P2 } = buildZobristTables();

export function getValidMovesFromColors(p1Color, p2Color, outMoves) {
  let count = 0;
  for (let c = 0; c < 5; c++) {
    if (c !== p1Color && c !== p2Color) {
      outMoves[count++] = c;
    }
  }
  return count;
}

function assertDistinctPlayerColors(p1Color, p2Color) {
  if (p1Color === p2Color) {
    throw new Error('Players must always have different active colors');
  }
}

export function createBoardState() {
  const grid = new Uint8Array(TOTAL_CELLS);
  const owner = new Uint8Array(TOTAL_CELLS);
  const p1Owned = new Int16Array(TOTAL_CELLS);
  const p2Owned = new Int16Array(TOTAL_CELLS);
  const adjCount1 = new Int16Array(TOTAL_CELLS);
  const adjCount2 = new Int16Array(TOTAL_CELLS);
  const frontierColorCounts = new Int16Array(10);
  const p1OwnedFrontier = new Int16Array(TOTAL_CELLS);
  const p2OwnedFrontier = new Int16Array(TOTAL_CELLS);
  const p1FrontierPos = new Int16Array(TOTAL_CELLS);
  const p2FrontierPos = new Int16Array(TOTAL_CELLS);
  const bfsQueue = new Int16Array(TOTAL_CELLS);
  const frontierSnapshot = new Int16Array(TOTAL_CELLS);
  const undoIndices = new Int16Array(TOTAL_CELLS * 30);

  let p1Count = 0;
  let p2Count = 0;
  let p1OwnedFrontierCount = 0;
  let p2OwnedFrontierCount = 0;
  let p1Color = 0;
  let p2Color = 0;
  let zobristHash = 0;
  let undoPtr = 0;

  p1FrontierPos.fill(-1);
  p2FrontierPos.fill(-1);

  function cellHasUnownedNeighbor(idx) {
    const neighbors = NEIGHBORS[idx];
    for (let i = 0; i < neighbors.length; i++) {
      if (owner[neighbors[i]] === 0) return true;
    }
    return false;
  }

  function addOwnedFrontier(player, idx) {
    const posArr = player === 1 ? p1FrontierPos : p2FrontierPos;
    const list = player === 1 ? p1OwnedFrontier : p2OwnedFrontier;
    if (posArr[idx] >= 0 || !cellHasUnownedNeighbor(idx)) return;

    const count = player === 1 ? p1OwnedFrontierCount : p2OwnedFrontierCount;
    posArr[idx] = count;
    list[count] = idx;
    if (player === 1) p1OwnedFrontierCount++;
    else p2OwnedFrontierCount++;
  }

  function removeOwnedFrontier(player, idx) {
    const posArr = player === 1 ? p1FrontierPos : p2FrontierPos;
    const list = player === 1 ? p1OwnedFrontier : p2OwnedFrontier;
    const pos = posArr[idx];
    if (pos < 0) return;

    let count = player === 1 ? p1OwnedFrontierCount : p2OwnedFrontierCount;
    const lastIdx = list[count - 1];
    list[pos] = lastIdx;
    posArr[lastIdx] = pos;
    posArr[idx] = -1;
    count--;
    if (player === 1) p1OwnedFrontierCount = count;
    else p2OwnedFrontierCount = count;
  }

  function refreshOwnedFrontier(player, idx) {
    if (owner[idx] !== player) return;
    if (cellHasUnownedNeighbor(idx)) addOwnedFrontier(player, idx);
    else removeOwnedFrontier(player, idx);
  }

  function rebuildOwnedFrontier(player) {
    const posArr = player === 1 ? p1FrontierPos : p2FrontierPos;
    const ownedList = player === 1 ? p1Owned : p2Owned;
    const count = player === 1 ? p1Count : p2Count;

    posArr.fill(-1);
    if (player === 1) p1OwnedFrontierCount = 0;
    else p2OwnedFrontierCount = 0;

    for (let i = 0; i < count; i++) {
      addOwnedFrontier(player, ownedList[i]);
    }
  }

  function rebuildOwnedFrontiers() {
    rebuildOwnedFrontier(1);
    rebuildOwnedFrontier(2);
  }

  function captureCell(idx, player) {
    owner[idx] = player;
    zobristHash ^= player === 1 ? ZOBRIST_P1[idx] : ZOBRIST_P2[idx];

    const cellColor = grid[idx];
    if (adjCount1[idx] > 0) frontierColorCounts[cellColor]--;
    if (adjCount2[idx] > 0) frontierColorCounts[5 + cellColor]--;

    const neighbors = NEIGHBORS[idx];
    const targetAdj = player === 1 ? adjCount1 : adjCount2;
    const offset = player === 1 ? 0 : 5;
    const opp = 3 - player;

    for (let i = 0; i < neighbors.length; i++) {
      const nIdx = neighbors[i];
      targetAdj[nIdx]++;
      if (targetAdj[nIdx] === 1 && owner[nIdx] === 0) {
        frontierColorCounts[offset + grid[nIdx]]++;
      }
    }

    if (cellHasUnownedNeighbor(idx)) addOwnedFrontier(player, idx);

    for (let i = 0; i < neighbors.length; i++) {
      const nIdx = neighbors[i];
      const nOwner = owner[nIdx];
      if (nOwner === player) refreshOwnedFrontier(player, nIdx);
      else if (nOwner === opp) refreshOwnedFrontier(opp, nIdx);
    }
  }

  function uncaptureCell(idx, player) {
    const neighbors = NEIGHBORS[idx];
    const targetAdj = player === 1 ? adjCount1 : adjCount2;
    const offset = player === 1 ? 0 : 5;
    const opp = 3 - player;

    removeOwnedFrontier(player, idx);

    for (let i = 0; i < neighbors.length; i++) {
      const nIdx = neighbors[i];
      if (targetAdj[nIdx] === 1 && owner[nIdx] === 0) {
        frontierColorCounts[offset + grid[nIdx]]--;
      }
      targetAdj[nIdx]--;
    }

    owner[idx] = 0;
    zobristHash ^= player === 1 ? ZOBRIST_P1[idx] : ZOBRIST_P2[idx];

    const cellColor = grid[idx];
    if (adjCount1[idx] > 0) frontierColorCounts[cellColor]++;
    if (adjCount2[idx] > 0) frontierColorCounts[5 + cellColor]++;

    for (let i = 0; i < neighbors.length; i++) {
      const nIdx = neighbors[i];
      const nOwner = owner[nIdx];
      if (nOwner === player) refreshOwnedFrontier(player, nIdx);
      else if (nOwner === opp) refreshOwnedFrontier(opp, nIdx);
    }
  }

  function getCellColor(idx) {
    if (owner[idx] === 1) return p1Color;
    if (owner[idx] === 2) return p2Color;
    return grid[idx];
  }

  function floodFromOwnedFrontier(player, color, ownedList, initialCount, trackUndo, startUndoPtr) {
    const frontierList = player === 1 ? p1OwnedFrontier : p2OwnedFrontier;
    const frontierCount = player === 1 ? p1OwnedFrontierCount : p2OwnedFrontierCount;

    let qHead = 0;
    let qTail = 0;
    let newlyCaptured = 0;

    for (let i = 0; i < frontierCount; i++) {
      frontierSnapshot[i] = frontierList[i];
    }

    for (let i = 0; i < frontierCount; i++) {
      const cellIdx = frontierSnapshot[i];
      const cellNeighbors = NEIGHBORS[cellIdx];
      for (let j = 0; j < cellNeighbors.length; j++) {
        const nIdx = cellNeighbors[j];
        if (owner[nIdx] === 0 && grid[nIdx] === color) {
          captureCell(nIdx, player);
          bfsQueue[qTail++] = nIdx;
          if (trackUndo) undoIndices[undoPtr++] = nIdx;
          else ownedList[initialCount + newlyCaptured++] = nIdx;
        }
      }
    }

    while (qHead < qTail) {
      const cellIdx = bfsQueue[qHead++];
      const neighbors = NEIGHBORS[cellIdx];
      for (let j = 0; j < neighbors.length; j++) {
        const nIdx = neighbors[j];
        if (owner[nIdx] === 0 && grid[nIdx] === color) {
          captureCell(nIdx, player);
          bfsQueue[qTail++] = nIdx;
          if (trackUndo) undoIndices[undoPtr++] = nIdx;
          else ownedList[initialCount + newlyCaptured++] = nIdx;
        }
      }
    }

    if (trackUndo) {
      newlyCaptured = undoPtr - startUndoPtr;
      for (let i = 0; i < newlyCaptured; i++) {
        ownedList[initialCount + i] = undoIndices[startUndoPtr + i];
      }
    }

    return newlyCaptured;
  }

  function floodInitial(startIdx, player, color, ownedArray) {
    if (owner[startIdx] !== 0) return;

    captureCell(startIdx, player);

    let head = 0;
    let tail = 0;
    bfsQueue[tail++] = startIdx;

    let count = 0;
    ownedArray[count++] = startIdx;

    while (head < tail) {
      const curr = bfsQueue[head++];
      const neighbors = NEIGHBORS[curr];
      for (let i = 0; i < neighbors.length; i++) {
        const nIdx = neighbors[i];
        if (owner[nIdx] === 0 && grid[nIdx] === color) {
          captureCell(nIdx, player);
          bfsQueue[tail++] = nIdx;
          ownedArray[count++] = nIdx;
        }
      }
    }

    if (player === 1) p1Count = count;
    else p2Count = count;
  }

  function fillRandomGrid() {
    for (let i = 0; i < TOTAL_CELLS; i++) {
      grid[i] = Math.floor(Math.random() * 5);
    }
  }

  function fillHalfRotate180Grid() {
    for (let r = 0; r < HEIGHT; r++) {
      for (let c = 0; c < WIDTH; c++) {
        const idx = r * WIDTH + c;
        const rotIdx = (HEIGHT - 1 - r) * WIDTH + (WIDTH - 1 - c);
        if (idx <= rotIdx) {
          const color = Math.floor(Math.random() * 5);
          grid[idx] = color;
          if (idx !== rotIdx) {
            grid[rotIdx] = color;
          }
        }
      }
    }
  }

  function ensureDifferentCornerColors() {
    const p1Corner = 0;
    const p2Corner = TOTAL_CELLS - 1;
    if (grid[p1Corner] === grid[p2Corner]) {
      grid[p2Corner] = (grid[p1Corner] + 1 + Math.floor(Math.random() * 4)) % 5;
    }
  }

  function isValidMove(player, newColor) {
    const myColor = player === 1 ? p1Color : p2Color;
    const oppColor = player === 1 ? p2Color : p1Color;
    return newColor >= 0 && newColor < 5 && newColor !== myColor && newColor !== oppColor;
  }

  function initBoard(strategy = 'random', customGridString) {
    if (customGridString && customGridString.length === TOTAL_CELLS) {
      for (let i = 0; i < TOTAL_CELLS; i++) {
        grid[i] = CHAR_TO_INT[customGridString[i]];
      }
    } else if (strategy === 'half-rotate') {
      fillHalfRotate180Grid();
    } else {
      fillRandomGrid();
    }

    ensureDifferentCornerColors();

    owner.fill(0);
    adjCount1.fill(0);
    adjCount2.fill(0);
    frontierColorCounts.fill(0);
    p1FrontierPos.fill(-1);
    p2FrontierPos.fill(-1);
    p1Count = 0;
    p2Count = 0;
    p1OwnedFrontierCount = 0;
    p2OwnedFrontierCount = 0;
    zobristHash = 0;
    undoPtr = 0;

    p1Color = grid[0];
    p2Color = grid[TOTAL_CELLS - 1];
    assertDistinctPlayerColors(p1Color, p2Color);

    floodInitial(0, 1, p1Color, p1Owned);
    floodInitial(TOTAL_CELLS - 1, 2, p2Color, p2Owned);
    rebuildOwnedFrontiers();
  }

  function isFrontierCell(idx) {
    return p1FrontierPos[idx] >= 0 || p2FrontierPos[idx] >= 0;
  }

  function makeMove(player, newColor) {
    if (!isValidMove(player, newColor)) {
      throw new Error(`Invalid move: color ${newColor} for player ${player}`);
    }

    const oldColor = player === 1 ? p1Color : p2Color;
    if (player === 1) p1Color = newColor;
    else p2Color = newColor;
    assertDistinctPlayerColors(p1Color, p2Color);

    const ownedList = player === 1 ? p1Owned : p2Owned;
    const initialCount = player === 1 ? p1Count : p2Count;
    const startUndoPtr = undoPtr;

    const newlyCapturedCount = floodFromOwnedFrontier(
      player,
      newColor,
      ownedList,
      initialCount,
      true,
      startUndoPtr
    );

    if (player === 1) p1Count += newlyCapturedCount;
    else p2Count += newlyCapturedCount;

    return { oldColor, startUndoPtr, newlyCapturedCount };
  }

  function makeMoveSimple(player, newColor) {
    if (!isValidMove(player, newColor)) {
      throw new Error(`Invalid move: color ${newColor} for player ${player}`);
    }

    if (player === 1) p1Color = newColor;
    else p2Color = newColor;
    assertDistinctPlayerColors(p1Color, p2Color);

    const ownedList = player === 1 ? p1Owned : p2Owned;
    const initialCount = player === 1 ? p1Count : p2Count;

    const newlyCaptured = floodFromOwnedFrontier(
      player,
      newColor,
      ownedList,
      initialCount,
      false,
      0
    );

    if (player === 1) p1Count += newlyCaptured;
    else p2Count += newlyCaptured;
  }

  function unmakeMove(player, oldColor, startUndoPtr, newlyCapturedCount) {
    for (let i = newlyCapturedCount - 1; i >= 0; i--) {
      const idx = undoIndices[startUndoPtr + i];
      uncaptureCell(idx, player);
    }

    undoPtr = startUndoPtr;

    if (player === 1) {
      p1Color = oldColor;
      p1Count -= newlyCapturedCount;
    } else {
      p2Color = oldColor;
      p2Count -= newlyCapturedCount;
    }
  }

  function getValidMoves(outMoves) {
    return getValidMovesFromColors(p1Color, p2Color, outMoves);
  }

  function getStateSnapshot() {
    return {
      grid,
      owner,
      p1Owned,
      p2Owned,
      adjCount1,
      adjCount2,
      frontierColorCounts,
      p1Count,
      p2Count,
      p1Color,
      p2Color,
      zobristHash,
    };
  }

  function syncState(data) {
    grid.set(data.grid);
    owner.set(data.owner);
    p1Owned.set(data.p1Owned);
    p2Owned.set(data.p2Owned);
    adjCount1.set(data.adjCount1);
    adjCount2.set(data.adjCount2);
    frontierColorCounts.set(data.frontierColorCounts);
    p1Count = data.p1Count;
    p2Count = data.p2Count;
    p1Color = data.p1Color;
    p2Color = data.p2Color;
    zobristHash = data.zobristHash;
    undoPtr = 0;
    rebuildOwnedFrontiers();
  }

  return {
    get grid() { return grid; },
    get owner() { return owner; },
    get p1Owned() { return p1Owned; },
    get p2Owned() { return p2Owned; },
    get adjCount1() { return adjCount1; },
    get adjCount2() { return adjCount2; },
    get frontierColorCounts() { return frontierColorCounts; },
    get p1Count() { return p1Count; },
    get p2Count() { return p2Count; },
    get p1Color() { return p1Color; },
    get p2Color() { return p2Color; },
    get zobristHash() { return zobristHash; },
    initBoard,
    makeMove,
    makeMoveSimple,
    unmakeMove,
    getCellColor,
    isFrontierCell,
    getValidMoves,
    getStateSnapshot,
    syncState,
  };
}
