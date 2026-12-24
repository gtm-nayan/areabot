import { describe, it, expect } from 'vitest';
import { P1, P2, COLORS, generateGrid, createGame, legalMoves, applyMove, cloneState, type Player } from '../engine/board.ts';
import {
  createTree, play, pathTo, mainline, movesAfter, lastOf, isMainline, makeMainline, remove,
  turnOf, opensTurn, toRecord, fromRecord, type MoveNode, type TreeNode,
} from './tree.ts';
import { MATE, KNOWN, TEMPO, formatEval, toOwnTurn, moverChances, p1Chances, judgeMove } from '../engine/score.ts';
import { rng } from '../engine/rng.ts';

const newRoot = (seed = 1, first: Player = P1) => createTree(createGame(generateGrid('random', rng(seed)), first));

describe('move tree', () => {
  it('keeps each position, and reuses a child when its move is played again', () => {
    const root = newRoot();
    const [a, b] = legalMoves(root.state);
    const n1 = play(root, a);
    expect(n1.player).toBe(P1);
    expect(n1.ply).toBe(1);
    const expected = cloneState(root.state);
    expect(n1.gained).toBe(applyMove(expected, a));
    expect(n1.state.owner).toEqual(expected.owner);
    expect(root.state.toMove).toBe(P1); // the parent's position is untouched
    expect(play(root, a)).toBe(n1);
    const n2 = play(root, b);
    expect(root.children).toEqual([n1, n2]);
    expect(() => play(root, root.state.active[P1])).toThrow();
  });

  it('tells the main line from variations, and promotes and deletes them', () => {
    const root = newRoot();
    const [a, b] = legalMoves(root.state);
    const main = mainline(play(root, a));
    let n = main[0];
    for (let i = 0; i < 4; i++) n = play(n, legalMoves(n.state)[0]);
    const side = play(play(root, b), legalMoves(play(root, b).state)[1]);
    expect(mainline(root)).toHaveLength(6);
    expect(isMainline(n)).toBe(true);
    expect(isMainline(side)).toBe(false);
    expect(pathTo(side).map((x) => x.ply)).toEqual([0, 1, 2]);

    makeMainline(side);
    expect(isMainline(side)).toBe(true);
    expect(mainline(root).at(-1)).toBe(side);
    expect(isMainline(n)).toBe(false);
    expect(root.children).toHaveLength(2); // the old main line is still there

    expect(remove(side.parent as MoveNode)).toBe(root);
    expect(root.children).toEqual([main[0]]);
    expect(lastOf(root)).toBe(n);
    expect(movesAfter(root)).toEqual(mainline(root).slice(1));
  });

  it('numbers turns from the first mover', () => {
    const root = newRoot(2, P2);
    let n: TreeNode = root;
    const turns = [];
    for (let i = 0; i < 5; i++) {
      n = play(n, legalMoves(n.state)[0]);
      turns.push([turnOf(n), opensTurn(n), n.player]);
    }
    expect(turns).toEqual([[1, true, P2], [1, false, P1], [2, true, P2], [2, false, P1], [3, true, P2]]);
  });

  it('round-trips records, inferring the first mover when missing', () => {
    const root = newRoot(3, P2);
    let n: TreeNode = root;
    for (let i = 0; i < 12; i++) n = play(n, legalMoves(n.state)[i % 3]);
    play(root, legalMoves(root.state)[2]); // a variation: not part of the record
    const rec = toRecord(root);
    expect(rec.first).toBe(P2);
    expect(rec.moves).toHaveLength(12);
    expect(rec.moves).toBe(movesAfter(root).map((x) => COLORS[x.move].letter).join(''));
    const back = fromRecord(JSON.stringify(rec));
    expect(lastOf(back).state.owner).toEqual(n.state.owner);
    expect(back.state.toMove).toBe(P2);

    // Without "first", whichever player makes every move legal.
    const { first: _, ...noFirst } = rec;
    const inferred = fromRecord(noFirst);
    expect(mainline(inferred)).toHaveLength(13);
    expect(() => fromRecord({ ...rec, moves: 'X' })).toThrow(/unknown color/);
    expect(() => fromRecord({ grid: 'B' })).toThrow();
  });
});

describe('score helpers', () => {
  it('formats scores from P1\'s side, with the tempo for the side to move', () => {
    expect(formatEval(42 - TEMPO, P1)).toBe('+42');
    expect(formatEval(42 - TEMPO, P2)).toBe('−42');
    expect(formatEval(-TEMPO, P2)).toBe('0');
    expect(formatEval(0, P1)).toBe(`+${TEMPO}`);
    expect(formatEval(MATE - 1, P1)).toBe('#1');
    expect(formatEval(MATE - 4, P1)).toBe('#2');
    expect(formatEval(MATE - 3, P2)).toBe('#−2');
    expect(formatEval(-(KNOWN + 30), P1)).toBe('P2✓');
    expect(formatEval(KNOWN - 10, P2)).toBe('P2✓'); // the winner can be behind in cells for now
  });

  it('shows a position the same from the search before a move and from its own', () => {
    // Both searches end on P1's turn, so P2's score is P1's negated.
    for (const s of [40, -7, KNOWN + 30, -(KNOWN + 30)]) expect(formatEval(toOwnTurn(-s), P2)).toBe(formatEval(s, P1));
  });

  it('maps scores to winning chances, with the side to move ahead at 0', () => {
    expect(moverChances(0)).toBeGreaterThan(0.2);
    expect(moverChances(-15)).toBeCloseTo(0, 10);
    expect(moverChances(300)).toBeGreaterThan(0.99);
    expect(moverChances(MATE - 3)).toBe(1);
    expect(moverChances(-(KNOWN + 5))).toBe(-1);
    expect(p1Chances(40, P2)).toBe(-moverChances(40));
  });

  it('judges moves by the winning chances they give away', () => {
    expect(judgeMove(20, 20).kind).toBe(null);
    expect(judgeMove(20, 20).accuracy).toBeCloseTo(100, 3);
    // Near even, a few cells matter: the curve is steepest there.
    expect(judgeMove(20, 15).kind).toBe(null);
    expect(judgeMove(20, 10).kind).toBe('inaccuracy');
    expect(judgeMove(20, 0).kind).toBe('mistake');
    expect(judgeMove(40, 0).kind).toBe('blunder');
    // Far ahead, the same loss barely changes the outcome.
    expect(judgeMove(220, 180).kind).toBe(null);
    expect(judgeMove(MATE - 1, -100)).toMatchObject({ kind: 'blunder', mark: '??' });
    expect(judgeMove(MATE - 1, -100).accuracy).toBeLessThan(5);
  });
});
