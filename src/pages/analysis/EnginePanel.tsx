import { createSignal, Show } from 'solid-js';
import { P1, P2 } from '../../engine/board.ts';
import type { ThinkResult } from '../../engine/wasm-engine.ts';
import { formatCount } from '../../game/dom.ts';
import { useAnalysis } from './context.ts';
import { EngineLines } from './EngineLines.tsx';
import { EngineSettings } from './EngineSettings.tsx';
import { analysisOf, showResult, showScore } from './verdicts.ts';

const speed = ({ nodes, ms }: ThinkResult) => (ms > 0 ? ` · ${formatCount(Math.round((nodes / ms) * 1000))} nodes/s` : '');

/** The engine's switch, its score and progress for the position on the board, settings and lines. */
export function EnginePanel() {
  const { session } = useAnalysis();
  const [settingsOpen, setSettingsOpen] = createSignal(false);
  const state = () => session.view().current.state;
  const analysis = () => (state().result ? null : analysisOf(session, session.view().current));

  const score = () => {
    const a = analysis();
    if (state().result) return showResult(state());
    return a ? showScore(a.score, a.toMove) : { text: '–', cls: '' };
  };
  const status = () => {
    const review = session.review();
    const a = analysis();
    if (review?.running) return `Analyzing the game: ${review.done}/${review.total}`;
    if (state().result) return `Final: ${state().counts[P1]} – ${state().counts[P2]}`;
    if (!session.settings().engineOn) return a ? `Game analysis · depth ${a.depth}` : 'Analysis off · press L';
    return a ? `Depth ${a.depth}${speed(a)}${session.thinking() ? '' : ' · done'}` : 'Starting…';
  };

  return (
    <section class="panel engine-panel">
      <div class="engine-head">
        <label class="switch" title="Local analysis (L)">
          <input
            type="checkbox"
            aria-label="Local analysis"
            checked={session.settings().engineOn}
            onChange={(e) => session.change({ engineOn: e.currentTarget.checked })}
          />
          <span class="switch-track" />
        </label>
        <div class={['engine-eval', score().cls, { small: !!state().result }]}>{score().text}</div>
        <div class="engine-meta">
          <div class="engine-name">Areabot{session.threads() > 1 ? ` · ${session.threads()} threads` : ''}</div>
          <div class="engine-info">
            <Show when={session.thinking()}><span class="pulse" /></Show>
            {status()}
          </div>
        </div>
        <button
          class="icon-btn"
          type="button"
          title="Engine settings"
          aria-expanded={settingsOpen() ? 'true' : 'false'}
          onClick={() => setSettingsOpen((open) => !open)}
        >
          ⚙
        </button>
      </div>
      <Show when={settingsOpen()}><EngineSettings /></Show>
      <Show when={analysis()}>{(a) => <EngineLines analysis={a()} />}</Show>
    </section>
  );
}
