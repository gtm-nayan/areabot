import { Show } from 'solid-js';
import type { TreeNode } from '../../game/tree.ts';
import { useAnalysis } from './context.ts';

/** What can be done with a move: under the list for the one on the board, or in the right-click menu. */
export function MoveActions(props: { node: TreeNode; class?: string }) {
  const { session } = useAnalysis();
  const move = () => (props.node.parent ? props.node : null);
  return (
    <>
      <Show when={!session.isMainline(props.node)}>
        <button class={props.class} type="button" onClick={() => session.promote(props.node)}>Make main line</button>
      </Show>
      <Show when={move()}>
        {(n) => <button class={props.class} type="button" onClick={() => session.delete(n())}>Delete from here</button>}
      </Show>
    </>
  );
}
