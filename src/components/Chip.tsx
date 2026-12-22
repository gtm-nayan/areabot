import { COLORS, type Color } from '../engine/board.ts';
import { textOn } from '../game/dom.ts';

/** A small square of a game color, with its letter. */
export function Chip(props: { color: Color }) {
  const color = () => COLORS[props.color];
  return (
    <span class="chip" title={color().name} style={{ '--c': color().hex, color: textOn(color().hex) }}>
      {color().letter}
    </span>
  );
}
