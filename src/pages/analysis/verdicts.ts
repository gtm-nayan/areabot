// What the engine's analyses say about the positions and moves of a session.
// Read in a component, these follow the analyses as they come in.

import { P1, P2, legalMoves, type Color, type GameState, type Player } from '../../engine/board.ts';
import { displayScore, formatEval, judgeMove, p1Chances, type Judgement, type JudgementKind } from '../../engine/score.ts';
import type { Line, ThinkResult } from '../../engine/wasm-engine.ts';
import type { TreeNode } from '../../game/tree.ts';
import type { AnalysisSession } from './session.ts';

/** Whether analysis `a` scored every legal move at `n`, as the move marks need. */
export const scoresAll = (n: TreeNode, a: ThinkResult | undefined): a is ThinkResult => !!a && a.lines.length > 0
  && a.lines.length >= legalMoves(n.state).length;

/** The best analysis known for a node: the deeper of live analysis (if it is on) and game analysis. */
export function analysisOf({ analyses, settings }: AnalysisSession, n: TreeNode): ThinkResult | null {
  analyses();
  const a = settings().engineOn ? n.eval : undefined;
  const b = n.review;
  return (a && b && b.depth > a.depth ? b : a ?? b) ?? null;
}

/** The engine's suggestion for the position on the board, when it should be shown. */
export function bestMove(session: AnalysisSession): Color | null {
  const { engineOn, showBest } = session.settings();
  const { current } = session.view();
  if (!engineOn || !showBest || current.state.result) return null;
  return analysisOf(session, current)?.move ?? null;
}

/** The leading player's class, for a score in P1's favor if above 0. */
const leader = (p1Score: number): string => (p1Score > 0 ? 'lead-p1' : p1Score < 0 ? 'lead-p2' : '');

export interface ShownScore {
  text: string;
  cls: string;
}

export const showScore = (score: number, toMove: Player): ShownScore => ({
  text: formatEval(score, toMove),
  cls: leader((toMove === P1 ? 1 : -1) * displayScore(score)),
});

/** How a finished game ended. */
export const showResult = ({ result }: GameState): ShownScore => (result?.winner
  ? { text: `P${result.winner} wins`, cls: `lead-p${result.winner}` }
  : { text: 'Draw', cls: '' });

/** P1's winning chances in [−1, 1] at a node, if known. */
export function chancesAt(session: AnalysisSession, n: TreeNode): number | null {
  const { result } = n.state;
  if (result) return !result.winner ? 0 : result.winner === P1 ? 1 : -1;
  const a = analysisOf(session, n);
  return a && p1Chances(a.score, a.toMove);
}

export interface MoveVerdict extends Judgement {
  best: Line; // the engine's choice instead
  line: Line; // the move played
  toMove: Player;
}

/** The engine's opinion of the move leading to `n`, from the game analysis of its parent. */
export function judgementOf({ analyses }: AnalysisSession, n: TreeNode): MoveVerdict | null {
  analyses();
  const review = n.parent?.review;
  const line = review?.lines.find((l) => l.move === n.move);
  if (!review || !line || review.lines.length < 2) return null;
  const [best] = review.lines;
  return { ...judgeMove(best.score, line.score), best, line, toMove: review.toMove };
}

/** That opinion, if the move was at least an inaccuracy. */
export function mistakeAt(session: AnalysisSession, n: TreeNode): (MoveVerdict & { kind: JudgementKind }) | null {
  const verdict = judgementOf(session, n);
  return verdict?.kind ? { ...verdict, kind: verdict.kind } : null;
}

/**
 * Score after the move leading to `n`, for the move list. Like lichess, the
 * position's own analysis, so the list, the eval bar and the graph agree;
 * failing that, the move's line in its parent's analysis (one move
 * shallower, so it can miss a proof the position's own search finds).
 */
export function evalAfter(session: AnalysisSession, n: TreeNode): ShownScore | null {
  if (n.state.result) {
    const d = n.state.counts[P1] - n.state.counts[P2];
    return { text: `${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d)}`, cls: `final ${leader(d)}` };
  }
  const own = analysisOf(session, n);
  if (own) return showScore(own.score, own.toMove);
  const verdict = judgementOf(session, n);
  return verdict && showScore(verdict.line.score, verdict.toMove);
}
