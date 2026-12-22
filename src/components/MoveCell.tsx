import type { ParentProps } from 'solid-js';
import { COLORS } from '../engine/board.ts';
import type { MoveNode } from '../game/tree.ts';
import { Chip } from './Chip.tsx';

interface Props {
  node: MoveNode;
  player: string; // who played it
  current: boolean; // it led to the position on the board
  note?: string; // added to the tooltip
  onSelect: () => void;
  onContextMenu?: (e: MouseEvent) => void;
}

/** A move in a move list: its color and how many cells it took. Children follow those. */
export function MoveCell(props: ParentProps<Props>) {
  const color = () => COLORS[props.node.move].name;
  return (
    <button
      type="button"
      class={['move-cell', { current: props.current }]}
      title={`${props.player}: ${color()}, +${props.node.gained} cells${props.note ? ` · ${props.note}` : ''}`}
      onClick={() => props.onSelect()}
      onContextMenu={(e) => props.onContextMenu?.(e)}
    >
      <Chip color={props.node.move} />
      <span class="mc-name">{color()}</span>
      <span class="mc-gain">+{props.node.gained}</span>
      {props.children}
    </button>
  );
}
