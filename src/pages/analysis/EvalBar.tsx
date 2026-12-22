import { formatEval } from '../../engine/score.ts';
import { useAnalysis } from './context.ts';
import { analysisOf, chancesAt } from './verdicts.ts';

/** Winning chances beside the board: P2's from the top, P1's from the bottom. */
export function EvalBar() {
  const { session } = useAnalysis();
  const node = () => session.view().current;
  const chances = () => chancesAt(session, node());
  const share = () => ((chances() ?? 0) + 1) / 2; // P1's, 0 to 1
  const text = () => {
    const { result } = node().state;
    if (result) return result.winner ? '' : '½';
    const a = analysisOf(session, node());
    return a ? formatEval(a.score, a.toMove) : '';
  };
  return (
    <div
      class={['eval-bar', { off: !session.settings().engineOn && chances() === null }]}
      title={chances() === null ? 'Winning chances' : `P1's winning chances: ${Math.round(share() * 100)}%`}
    >
      <div class="eval-bar-fill" style={{ height: `${share() * 100}%` }} />
      <div class="eval-bar-mid" />
      <span class={['eval-bar-text', share() >= 0.5 ? 'at-p1' : 'at-p2']}>{text()}</span>
    </div>
  );
}
