import { For, Show } from 'solid-js';
import type { Color } from '../../engine/board.ts';
import { Chip } from '../../components/Chip.tsx';
import { moveNumber } from '../../game/dom.ts';
import type { TreeNode } from '../../game/tree.ts';
import { useAnalysis } from './context.ts';

/** A line of the engine's, from the position `from`. A click plays it up to that move. */
export function LineMoves(props: { from: TreeNode; moves: Color[]; onPoint?: (index: number) => void }) {
  const { session } = useAnalysis();
  const ply = (i: number) => props.from.ply + i + 1;
  return (
    <For each={props.moves} keyed={false}>
      {(move, i) => (
        <>
          <Show when={i === 0 || ply(i) % 2}><span class="pv-num">{moveNumber(ply(i))}</span></Show>
          <span
            class="pv-move"
            onPointerEnter={() => props.onPoint?.(i)}
            onClick={() => session.playLine(props.from, props.moves.slice(0, i + 1))}
          >
            <Chip color={move()} />
          </span>
        </>
      )}
    </For>
  );
}
