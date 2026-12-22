import { onSettled } from 'solid-js';
import type { MoveNode } from '../../game/tree.ts';
import { MoveActions } from './MoveActions.tsx';

/** The move a menu is open for, and where. */
export interface Menu {
  node: MoveNode;
  x: number;
  y: number;
}

/** What can be done with a move in the list, on a right-click. Any click closes it. */
export function ContextMenu(props: { menu: Menu; onClose: () => void }) {
  onSettled(() => {
    const close = () => props.onClose();
    addEventListener('click', close);
    return () => removeEventListener('click', close);
  });
  return (
    <div class="context-menu" style={{ left: `${Math.min(props.menu.x, window.innerWidth - 180)}px`, top: `${props.menu.y}px` }}>
      <MoveActions node={props.menu.node} />
    </div>
  );
}
