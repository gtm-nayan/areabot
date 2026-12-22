import { createSignal, Show } from 'solid-js';
import { JoinForm } from './JoinForm.tsx';
import { options, optionsSummary } from './options.ts';
import { OptionsPanel } from './OptionsPanel.tsx';
import { Tiles } from './Tiles.tsx';

/** The tiles, and below them the options and the box to join a friend's game. */
export function PlayArea() {
  const [optionsOpen, setOptionsOpen] = createSignal(false);
  const [message, setMessage] = createSignal('');
  return (
    <section class="play-area" aria-label="Play">
      <Tiles />
      <div class="play-bar">
        <button
          class="options-toggle"
          type="button"
          aria-expanded={optionsOpen() ? 'true' : 'false'}
          aria-controls="optionsPanel"
          onClick={() => setOptionsOpen((open) => !open)}
        >
          ⚙ Options · <span class="options-summary">{optionsSummary(options())}</span>
        </button>
        <JoinForm onError={setMessage} />
      </div>
      <div class="form-msg" role="alert">{message()}</div>
      <Show when={optionsOpen()}>
        <OptionsPanel />
      </Show>
    </section>
  );
}
