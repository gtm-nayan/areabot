import { createEffect, For, Show, type Element } from 'solid-js';
import { opponent, type PerPlayer } from '../engine/board.ts';
import { keepInView } from '../game/dom.ts';
import { lastOf, movesAfter, turnOf, type MoveNode, type RootNode, type TreeNode } from '../game/tree.ts';

interface Props {
  root: RootNode;
  current: TreeNode; // kept in view
  names: PerPlayer<string>;
  result: string | null | undefined;
  children: (turn: () => MoveNode[]) => Element; // what a turn shows: its first move, and the reply if there is one
}

/** The game's moves, a turn at a time: the first mover's on the left. */
export function MoveList(props: Props) {
  let list!: HTMLDivElement;
  createEffect(() => ({ root: props.root, current: props.current }), ({ root, current }) => keepInView(list, current === lastOf(root)));
  const turns = () => {
    const moves = movesAfter(props.root);
    return Array.from({ length: Math.ceil(moves.length / 2) }, (_, i) => moves.slice(2 * i, 2 * i + 2));
  };
  const first = () => props.root.state.toMove;
  return (
    <div class="move-tree" ref={(el) => { list = el; }}>
      <div class="tree-head">
        <span />
        <For each={[first(), opponent(first())]} keyed={false}>
          {(p) => <span><span class={`marker marker-p${p()}`} /> {props.names[p()]}</span>}
        </For>
      </div>
      <For each={turns()} keyed={false} fallback={<div class="tree-empty">No moves yet</div>}>{props.children}</For>
      <Show when={props.result}>{(text) => <div class="tree-result">{text()}</div>}</Show>
    </div>
  );
}

/** One row: the turn's number and its two halves. */
export function MoveRow(props: { move: MoveNode; first: Element; second: Element }) {
  return (
    <div class="move-row">
      <span class="turn">{turnOf(props.move)}</span>
      {props.first}
      {props.second}
    </div>
  );
}
