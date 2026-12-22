import { Show } from 'solid-js';
import { useAnalysis } from './context.ts';
import { MoveActions } from './MoveActions.tsx';

/** Game analysis, and what can be done with the move on the board. */
export function TreeActions() {
  const { session } = useAnalysis();
  const progress = () => session.review() ?? { done: 0, total: 0 };
  return (
    <div class="moves-actions">
      <Show when={!session.reviewing() && session.hasUnreviewed()}>
        <button class="act-btn" type="button" onClick={() => session.analyzeGame()}>
          {session.review() ? 'Analyze new moves' : 'Analyze game'}
        </button>
      </Show>
      <Show when={session.reviewing()}>
        <div class="review-progress">
          <div class="review-progress-bar">
            <div style={{ width: `${(progress().done / Math.max(1, progress().total)) * 100}%` }} />
          </div>
          <span>Analyzing {progress().done}/{progress().total}</span>
          <button class="act-btn small" type="button" onClick={() => session.stopReview()}>Stop</button>
        </div>
      </Show>
      <MoveActions class="act-btn" node={session.view().current} />
    </div>
  );
}
