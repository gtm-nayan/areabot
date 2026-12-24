// Engine scores, as the Rust engine (engine-rs) reports them: cells for the
// side to move, or a proven result.

import { P1, P2, type Player } from './board.ts';

export const MATE = 1_000_000; // game over: MATE minus the plies to get there
const MATE_BOUND = MATE - 10_000;
export const KNOWN = 500_000; // won by territory only one player can reach
const KNOWN_BOUND = KNOWN - 10_000;

/** Human-readable score from P1's perspective. */
export function describeScore(score: number, toMove: Player): string {
  const v = toMove === P1 ? score : -score;
  if (v === 0) return 'Even';
  const leader = v > 0 ? P1 : P2;
  const a = Math.abs(v);
  if (a >= MATE_BOUND) {
    // The winner's own turns: ply 1 (or 2 for the opponent) is their next turn.
    const turns = Math.ceil((MATE - a) / 2);
    return turns === 1 ? `P${leader} wins next turn` : `P${leader} wins in ${turns} turns`;
  }
  return a >= KNOWN_BOUND ? `P${leader} wins (territory sealed)` : `P${leader} +${a}`;
}

// The value of having the move. Every position the engine scores has the
// root player to move, so its scores leave this out: a constant can't change
// which move it picks. The app adds it to unproven scores, so they compare
// across moves.
export const TEMPO = 15;
// Fitted to self-play results together with TEMPO: the side to move wins
// 1 / (1 + e^(−(score + TEMPO) / CHANCE_SCALE)) of the time.
const CHANCE_SCALE = 30;

/** The score as the app shows it: unproven scores include the tempo. */
export const displayScore = (score: number): number => (Math.abs(score) >= KNOWN_BOUND ? score : score + TEMPO);

/**
 * A score from a search that ended with the opponent to move (endOn), as if
 * it had ended on the player's own turn like the others: such a score leaves
 * out the opponent's tempo instead of the player's.
 */
export const toOwnTurn = (score: number): number => (Math.abs(score) >= KNOWN_BOUND ? score : score - 2 * TEMPO);

/**
 * Short score from P1's perspective, for lists: "+42" / "−17" cells (with
 * the tempo), "#5" / "#−5" for a forced win in that many of the winner's
 * turns, "P1✓" / "P2✓" for a win decided by sealed territory (the engine
 * adds the current cell difference to those only to rank them, so it is
 * not a final margin).
 */
export function formatEval(score: number, toMove: Player): string {
  const v = (toMove === P1 ? 1 : -1) * displayScore(score);
  const sign = v > 0 ? '+' : v < 0 ? '−' : '';
  const a = Math.abs(v);
  if (a >= MATE_BOUND) return `#${v < 0 ? '−' : ''}${Math.ceil((MATE - a) / 2)}`;
  if (a >= KNOWN_BOUND) return `P${v > 0 ? P1 : P2}✓`;
  return `${sign}${a}`;
}

/** The side to move's winning chances in [−1, 1] (−1: certain loss). */
export function moverChances(score: number): number {
  const a = Math.abs(score);
  if (a >= KNOWN_BOUND) return Math.sign(score);
  return 2 / (1 + Math.exp(-displayScore(score) / CHANCE_SCALE)) - 1;
}

/** P1's winning chances in [−1, 1], from a score for `toMove`. */
export const p1Chances = (score: number, toMove: Player): number => (toMove === P1 ? 1 : -1) * moverChances(score);

export type JudgementKind = 'inaccuracy' | 'mistake' | 'blunder';
export interface Judgement {
  drop: number;
  accuracy: number;
  kind: JudgementKind | null;
  mark: string;
}

// Lichess's thresholds, on the same [−1, 1] scale of winning chances.
const JUDGEMENTS: [drop: number, kind: JudgementKind, mark: string][] = [
  [0.3, 'blunder', '??'],
  [0.2, 'mistake', '?'],
  [0.1, 'inaccuracy', '?!'],
];

/**
 * How much a move gave away: `best` and `played` are both scores for the
 * mover, from the same search. { drop (chances lost, 0..2), accuracy
 * (0–100, lichess's per-move formula), kind, mark } with kind null for a
 * good move.
 */
export function judgeMove(best: number, played: number): Judgement {
  const drop = Math.max(0, moverChances(best) - moverChances(played));
  const accuracy = Math.min(100, Math.max(0, 103.1668 * Math.exp(-0.04354 * drop * 50) - 3.1669));
  const j = JUDGEMENTS.find(([t]) => drop >= t);
  return { drop, accuracy, kind: j?.[1] ?? null, mark: j?.[2] ?? '' };
}
