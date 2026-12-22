import { For, Show } from 'solid-js';
import { COLORS } from '../../engine/board.ts';
import { Chip } from '../../components/Chip.tsx';
import { moveNumber } from '../../game/dom.ts';
import { opensTurn, type MoveNode } from '../../game/tree.ts';
import { useAnalysis } from './context.ts';
import { mistakeAt } from './verdicts.ts';

/** The engine's mark for a move: ?!, ? or ??. */
export function Mark(props: { node: MoveNode }) {
  const { session } = useAnalysis();
  return (
    <Show when={mistakeAt(session, props.node)}>
      {(m) => <span class={['mark', m().kind]}>{m().mark}</span>}
    </Show>
  );
}

function InlineMove(props: { node: MoveNode; numbered: boolean }) {
  const { session, openMenu } = useAnalysis();
  return (
    <button
      type="button"
      class={['inline-move', { current: props.node === session.view().current }]}
      title={`${COLORS[props.node.move].name}, +${props.node.gained}`}
      onClick={() => session.goTo(props.node)}
      onContextMenu={(e) => openMenu(props.node, e)}
    >
      <Show when={props.numbered}><span class="num">{moveNumber(props.node.ply)}</span></Show>
      <Chip color={props.node.move} />
      <Mark node={props.node} />
    </button>
  );
}

interface Item {
  node: MoveNode;
  numbered: boolean;
  alternatives: MoveNode[];
}

/**
 * A variation starting at `first`, inline: each move is followed by the
 * alternatives to it, in parentheses, and numbering restarts after them.
 */
export function Variation(props: { first: MoveNode }) {
  const { session } = useAnalysis();
  const items = (): Item[] => {
    session.view();
    const out: Item[] = [];
    let restart = true;
    for (let n: MoveNode | undefined = props.first; n; n = n.children[0]) {
      // The first move's alternatives are its caller's to show.
      const alternatives = n === props.first ? [] : session.alternativesTo(n);
      out.push({ node: n, numbered: restart || opensTurn(n), alternatives });
      restart = alternatives.length > 0;
    }
    return out;
  };
  return (
    <For each={items()} keyed={false}>
      {(item) => (
        <>
          <InlineMove node={item().node} numbered={item().numbered} />
          <For each={item().alternatives}>
            {(alt) => <span class="paren"><Variation first={alt} /></span>}
          </For>
        </>
      )}
    </For>
  );
}
