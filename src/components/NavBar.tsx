import { For, type ParentProps } from 'solid-js';
import { COLORS, type Color } from '../engine/board.ts';
import { lastOf, pathTo, type TreeNode } from '../game/tree.ts';
import type { KeyMap } from './keys.ts';

type GoTo = (node: TreeNode) => void;

const STEPS: { icon: string; title: string; keys: string[]; from: (n: TreeNode) => TreeNode | null }[] = [
  { icon: '⏮', title: 'First (↑ or Home)', keys: ['ArrowUp', 'Home'], from: (n) => pathTo(n)[0] },
  { icon: '◀', title: 'Back (←)', keys: ['ArrowLeft'], from: (n) => n.parent },
  { icon: '▶', title: 'Forward (→)', keys: ['ArrowRight'], from: (n) => n.children[0] ?? null },
  { icon: '⏭', title: 'Last (↓ or End)', keys: ['ArrowDown', 'End'], from: lastOf },
];

/** The keys both boards share: 1 to 5 play a color; the arrows, Home and End move through the game. */
export function boardKeys(current: () => TreeNode | undefined, goTo: GoTo, pick: (color: Color) => void): KeyMap {
  const go = (from: (n: TreeNode) => TreeNode | null) => () => {
    const n = current();
    const to = n && from(n);
    if (to) goTo(to);
  };
  return Object.fromEntries([
    ...COLORS.map((_, c) => [String(c + 1), () => pick(c)]),
    ...STEPS.flatMap(({ keys, from }) => keys.map((key) => [key, go(from)])),
  ]);
}

/** First, back, forward and last buttons, and any extra ones as children. */
export function NavBar(props: ParentProps<{ current: TreeNode | undefined; goTo: GoTo }>) {
  return (
    <div class="nav-bar">
      <For each={STEPS}>
        {({ icon, title, from }) => {
          const to = () => {
            const target = props.current && from(props.current);
            return target !== props.current ? target : null;
          };
          return <button class="nav-btn" type="button" title={title} disabled={!to()} onClick={() => props.goTo(to()!)}>{icon}</button>;
        }}
      </For>
      {props.children}
    </div>
  );
}
