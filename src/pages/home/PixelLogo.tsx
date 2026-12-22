import { createSignal, For, Show } from 'solid-js';
import { COLORS } from '../../engine/board.ts';
import { still } from './motion.ts';

// A 3×5 font, just the letters of the name.
const FONT: Record<string, string[]> = {
  A: ['.#.', '#.#', '###', '#.#', '#.#'],
  R: ['##.', '#.#', '##.', '#.#', '#.#'],
  E: ['###', '#..', '##.', '#..', '###'],
  B: ['##.', '#.#', '##.', '#.#', '##.'],
  O: ['###', '#.#', '#.#', '#.#', '###'],
  T: ['###', '.#.', '.#.', '.#.', '.#.'],
};
const WORD = 'AREABOT';
const COLS = WORD.length * 4 - 1;
const ROWS = 5;
const PITCH = 16; // from one cell to the next; a cell is 14 wide
const PAD = 12;
const WIDTH = PAD * 2 + COLS * PITCH - 2;
const HEIGHT = PAD * 2 + ROWS * PITCH - 2;
const STEP = still ? 0 : 28; // ms per cell of distance from the bottom-left corner

/** The logo's cells; the first letter has color `shift`, the next ones those after it. */
const cells = (shift: number) => Array.from({ length: COLS * ROWS }, (_, i) => {
  const [x, y] = [i % COLS, Math.floor(i / COLS)];
  const letter = Math.floor(x / 4);
  const lit = FONT[WORD[letter]][y][x % 4] === '#';
  return { x, y, fill: lit ? COLORS[(letter + shift) % COLORS.length].hex : 'var(--unlit)', delay: (x + ROWS - 1 - y) * STEP };
});

/** The name in cells of the game's colors, flooding in from the bottom-left. A click floods it again in other colors. */
export function PixelLogo() {
  const [shift, setShift] = createSignal(COLORS.length); // back to the first color, but not 0, which would hide the cells
  return (
    <svg class="pixel-logo" role="img" aria-label="Areabot" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} onClick={() => setShift((n) => n + 1)}>
      <title>Click to flood again</title>
      {/* Keyed: new cells for every flood, so that the animation starts over. */}
      <Show when={shift()} keyed>
        {(from) => (
          <For each={cells(from)}>
            {({ x, y, fill, delay }) => (
              <rect x={PAD + x * PITCH} y={PAD + y * PITCH} width="14" height="14" rx="3" style={{ fill, 'animation-delay': `${delay}ms` }} />
            )}
          </For>
        )}
      </Show>
    </svg>
  );
}
