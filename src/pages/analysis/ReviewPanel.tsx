import { Show } from 'solid-js';
import { mainline } from '../../game/tree.ts';
import { ChancesGraph } from './ChancesGraph.tsx';
import { useAnalysis } from './context.ts';
import { ReviewSummary } from './ReviewSummary.tsx';
import { chancesAt } from './verdicts.ts';

/** The game at a glance, once enough of it has been analysed. */
export function ReviewPanel() {
  const { session } = useAnalysis();
  const points = () => mainline(session.view().root).map((node) => ({ node, chances: chancesAt(session, node) }));
  return (
    <Show when={session.review() || points().filter((p) => p.chances !== null).length >= 2}>
      <div class="panel review-panel">
        <div class="review-head">
          <div class="review-title">P1's winning chances</div>
          <ReviewSummary />
        </div>
        <ChancesGraph points={points()} />
      </div>
    </Show>
  );
}
