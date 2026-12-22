import { For } from 'solid-js';
import { applyMove, cloneState, COLORS } from '../../engine/board.ts';
import type { Line, ThinkResult } from '../../engine/wasm-engine.ts';
import { moveNumber } from '../../game/dom.ts';
import { useAnalysis } from './context.ts';
import { LineMoves } from './LineMoves.tsx';
import { showScore } from './verdicts.ts';

/** Moves with their scores and expected continuations. Pointing at a move previews its position on the board. */
export function EngineLines(props: { analysis: ThinkResult }) {
  const { session, setPreview } = useAnalysis();
  const current = () => session.view().current;
  const lines = (): Line[] => {
    const a = props.analysis;
    return (a.lines.length ? a.lines : [a]).slice(0, session.settings().lines);
  };
  const preview = ({ pv }: Line, lineIndex: number, moveIndex: number) => {
    const state = cloneState(current().state);
    for (const m of pv.slice(0, moveIndex + 1)) applyMove(state, m);
    const move = `${moveNumber(current().ply + moveIndex + 1)} ${COLORS[pv[moveIndex]].name}`;
    setPreview({ state, label: `Line ${lineIndex + 1} · after ${move}` });
  };
  return (
    <div class="engine-lines" onPointerLeave={() => setPreview(null)}>
      <For each={lines()} keyed={false}>
        {(line, i) => {
          const score = () => showScore(line().score, props.analysis.toMove);
          return (
            <div class="pv-line">
              <span class={['pv-eval', score().cls]}>{score().text}</span>
              <div class="pv-moves">
                <LineMoves from={current()} moves={line().pv} onPoint={(j) => preview(line(), i, j)} />
              </div>
            </div>
          );
        }}
      </For>
    </div>
  );
}
