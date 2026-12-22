import { For } from 'solid-js';
import { newRoomCode, remoteUrl } from '../../game/links.ts';
import { options } from './options.ts';

const LEVELS = [
  { level: 'easy', title: 'Easy', dots: 1, color: '#1ef02d' },
  { level: 'normal', title: 'Normal', dots: 2, color: '#ecec01' },
  { level: 'hard', title: 'Hard', dots: 3, color: '#ff1e1e' },
];

/** The game page, with the chosen options. */
const playUrl = (params: Record<string, string>) => `play.html?${new URLSearchParams({ ...params, board: options().board })}`;

/** One tile for each way to play. They are links, so they open in a new tab too. */
export function Tiles() {
  return (
    <div class="tile-grid">
      <For each={LEVELS}>
        {({ level, title, dots, color }) => (
          <a class="tile" href={playUrl({ mode: 'ai', level, side: options().side })}>
            <span class="tile-dots">
              <For each={[1, 2, 3]}>
                {(n) => <span class={{ on: n <= dots }} style={n <= dots ? { '--c': color } : undefined} />}
              </For>
            </span>
            <span class="tile-title">{title}</span>
            <span class="tile-sub">Computer</span>
          </a>
        )}
      </For>
      <a class="tile" href={playUrl({ mode: 'random' })}>
        <span class="tile-title">Anyone</span>
        <span class="tile-sub">Online · random opponent</span>
      </a>
      <button class="tile" type="button" onClick={() => { location.href = remoteUrl(newRoomCode(), options().board); }}>
        <span class="tile-title">Friend</span>
        <span class="tile-sub">Online · send a link</span>
      </button>
      <a class="tile" href={playUrl({ mode: 'local' })}>
        <span class="tile-title">Same screen</span>
        <span class="tile-sub">Two players</span>
      </a>
      <a class="tile wide" href="analysis.html">
        <span class="tile-title">Analysis</span>
        <span class="tile-sub">Explore with the engine</span>
      </a>
    </div>
  );
}
