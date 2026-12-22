import { For, Show } from 'solid-js';
import { P1, P2 } from '../../engine/board.ts';
import type { JudgementKind } from '../../engine/score.ts';
import { movesAfter } from '../../game/tree.ts';
import { useAnalysis } from './context.ts';
import { judgementOf } from './verdicts.ts';

const KINDS: { kind: JudgementKind; mark: string; plural: string }[] = [
  { kind: 'inaccuracy', mark: '?!', plural: 'inaccuracies' },
  { kind: 'mistake', mark: '?', plural: 'mistakes' },
  { kind: 'blunder', mark: '??', plural: 'blunders' },
];

/** Each player's accuracy, and how many of each kind of mistake; a click goes to the next one. */
export function ReviewSummary() {
  const { session } = useAnalysis();
  const judged = () => movesAfter(session.view().root).flatMap((node) => {
    const verdict = judgementOf(session, node);
    return verdict ? [{ node, ...verdict }] : [];
  });
  return (
    <div class="review-summary">
      <Show when={judged().length}>
        <For each={[P1, P2]}>
          {(p) => {
            const moves = () => judged().filter((m) => m.node.player === p);
            const accuracy = () => Math.round(moves().reduce((sum, m) => sum + m.accuracy, 0) / moves().length);
            return (
              <div class="summary-row">
                <span class={`marker marker-p${p}`} />
                <span class="summary-name">P{p}</span>
                <span class="summary-acc" title="Average per-move accuracy (lichess formula)">
                  {moves().length ? `${accuracy()}% accuracy` : '–'}
                </span>
                <For each={KINDS}>
                  {({ kind, mark, plural }) => {
                    const nodes = () => moves().filter((m) => m.kind === kind).map((m) => m.node);
                    const next = () => nodes().find((n) => n.ply > session.view().current.ply) ?? nodes()[0];
                    return (
                      <button
                        type="button"
                        class={['count', kind]}
                        disabled={!nodes().length}
                        title={`${nodes().length} ${nodes().length === 1 ? kind : plural}: next`}
                        onClick={() => session.goTo(next())}
                      >
                        {nodes().length}<span class={['mark', kind]}>{mark}</span>
                      </button>
                    );
                  }}
                </For>
              </div>
            );
          }}
        </For>
      </Show>
    </div>
  );
}
