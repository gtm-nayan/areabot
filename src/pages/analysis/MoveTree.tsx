import { For, Show } from 'solid-js';
import { MoveCell } from '../../components/MoveCell.tsx';
import { MoveList, MoveRow } from '../../components/MoveList.tsx';
import { formatEval } from '../../engine/score.ts';
import { outcome, PLAYER_NAMES } from '../../game/dom.ts';
import type { MoveNode } from '../../game/tree.ts';
import { useAnalysis } from './context.ts';
import { LineMoves } from './LineMoves.tsx';
import { Mark, Variation } from './Variation.tsx';
import { evalAfter, mistakeAt } from './verdicts.ts';

/** A main-line move with the engine's mark and the score after it. */
function MainMove(props: { node: MoveNode }) {
  const { session, openMenu } = useAnalysis();
  return (
    <MoveCell
      node={props.node}
      player={PLAYER_NAMES[props.node.player]}
      current={props.node === session.view().current}
      note={mistakeAt(session, props.node)?.kind}
      onSelect={() => session.goTo(props.node)}
      onContextMenu={(e) => openMenu(props.node, e)}
    >
      <Mark node={props.node} />
      <Show when={evalAfter(session, props.node)}>
        {(score) => <span class={['mc-eval', score().cls]}>{score().text}</span>}
      </Show>
    </MoveCell>
  );
}

/** What goes under a main-line move: what was better, if it was a mistake, and the alternatives to it. */
function Asides(props: { node: MoveNode }) {
  const { session } = useAnalysis();
  const alternatives = () => session.alternativesTo(props.node);
  return (
    <>
      <Show when={mistakeAt(session, props.node)}>
        {(m) => (
          <div class={['comment', m().kind]}>
            <span>
              {m().kind[0].toUpperCase() + m().kind.slice(1)}: {formatEval(m().line.score, m().toMove)} instead
              of {formatEval(m().best.score, m().toMove)}. Best was{' '}
            </span>
            <span class="comment-line"><LineMoves from={props.node.parent} moves={m().best.pv.slice(0, 8)} /></span>
          </div>
        )}
      </Show>
      <Show when={alternatives().length}>
        <div class="variations">
          <For each={alternatives()}>{(alt) => <div class="variation"><Variation first={alt} /></div>}</For>
        </div>
      </Show>
    </>
  );
}

const Skipped = () => <span class="move-cell empty">…</span>;

/** Both players' moves of one turn. Alternatives to the first split it over two rows. */
function Turn(props: { first: MoveNode; second: MoveNode | undefined }) {
  const { session } = useAnalysis();
  const split = () => session.alternativesTo(props.first).length > 0;
  return (
    <>
      <MoveRow
        move={props.first}
        first={<MainMove node={props.first} />}
        second={(
          <Show when={props.second} fallback={<span class="move-cell empty" />}>
            {(n) => <Show when={!split()} fallback={<Skipped />}><MainMove node={n()} /></Show>}
          </Show>
        )}
      />
      <Asides node={props.first} />
      <Show when={props.second}>
        {(n) => (
          <>
            <Show when={split()}><MoveRow move={n()} first={<Skipped />} second={<MainMove node={n()} />} /></Show>
            <Asides node={n()} />
          </>
        )}
      </Show>
    </>
  );
}

const NAMES = { 1: 'P1', 2: 'P2' };

/** The game, with variations and the engine's comments between the rows. */
export function MoveTree() {
  const { session } = useAnalysis();
  const current = () => session.view().current;
  return (
    <MoveList
      root={session.view().root}
      current={current()}
      names={NAMES}
      result={current().state.result && session.isMainline(current()) ? outcome(current().state, NAMES) : null}
    >
      {(turn) => <Turn first={turn()[0]} second={turn()[1]} />}
    </MoveList>
  );
}
