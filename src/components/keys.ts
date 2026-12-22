import { onSettled } from 'solid-js';
import { typing } from '../game/dom.ts';

/** Keys a page handles, by KeyboardEvent.key; each stops the browser's own use of it. */
export type KeyMap = Record<string, () => void>;

/**
 * Handle key presses that aren't meant for a form field, while the component
 * is on the page. `keys` is for plain presses; `withCtrl` for those with
 * Ctrl or Cmd held.
 */
export function useKeys(keys: KeyMap, withCtrl: KeyMap = {}): void {
  onSettled(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (typing(e) || e.altKey) return;
      const ctrl = e.metaKey || e.ctrlKey;
      const action = ctrl ? withCtrl[e.key.toLowerCase()] : keys[e.key];
      if (!action) return;
      e.preventDefault();
      action();
    };
    addEventListener('keydown', onKeyDown);
    return () => removeEventListener('keydown', onKeyDown);
  });
}
