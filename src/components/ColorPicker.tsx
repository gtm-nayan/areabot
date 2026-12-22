import { For, Show } from 'solid-js';
import { COLORS, P1, P2, legalMoves, previewGain, type Color, type GameState } from '../engine/board.ts';
import { textOn } from '../game/dom.ts';

interface Props {
  state: GameState;
  locked?: boolean; // the side to move is not the user
  gains?: boolean; // show how many cells each move captures
  best?: Color | null; // a move to outline
  evalOf?: (color: Color) => string | null; // text to show under a move
  onPick: (color: Color) => void;
  onHover: (color: Color | null) => void;
}

/** The five color buttons. */
export function ColorPicker(props: Props) {
  const holder = (c: Color) => [P1, P2].find((p) => props.state.active[p as 1 | 2] === c);
  const legal = (c: Color) => legalMoves(props.state).includes(c);
  const note = (c: Color) => {
    if (holder(c)) return `P${holder(c)}`;
    return props.gains && legal(c) ? `+${previewGain(props.state, c)}` : '';
  };
  return (
    <div class={['panel color-picker-bar', { locked: props.locked }]}>
      <For each={COLORS} keyed={false}>
        {(color, c) => (
          <button
            type="button"
            class={['color-btn', { best: props.best === c }]}
            style={{ '--c': color().hex, color: textOn(color().hex) }}
            disabled={!legal(c)}
            title={holder(c) ? `Player ${holder(c)}'s color` : `${color().name} (key ${c + 1})`}
            onClick={() => props.onPick(c)}
            // Not just entering: after a move the pointer is still on the button.
            onPointerMove={() => props.onHover(c)}
            onPointerLeave={() => props.onHover(null)}
            onFocus={() => props.onHover(c)}
            onBlur={() => props.onHover(null)}
          >
            <span class="key">{c + 1}</span>
            <span class="name">{color().name}</span>
            <span class="gain">{note(c)}</span>
            <Show when={legal(c) && props.evalOf?.(c)}>
              {(text) => <span class="btn-eval">{text()}</span>}
            </Show>
          </button>
        )}
      </For>
    </div>
  );
}
