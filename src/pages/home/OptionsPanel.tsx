import { For } from 'solid-js';
import { options, setOption, type Options } from './options.ts';

interface Props<K extends keyof Options> {
  label: string;
  option: K;
  choices: [value: Options[K], text: string][];
}

/** A row of buttons, one of them pressed. */
function Choice<K extends keyof Options>(props: Props<K>) {
  return (
    <div class="option">
      <span>{props.label}</span>
      <div class="segmented" role="group" aria-label={props.label}>
        <For each={props.choices}>
          {([value, text]) => (
            <button
              type="button"
              aria-pressed={options()[props.option] === value ? 'true' : 'false'}
              onClick={() => setOption(props.option, value)}
            >
              {text}
            </button>
          )}
        </For>
      </div>
    </div>
  );
}

export function OptionsPanel() {
  return (
    <div class="panel options-panel" id="optionsPanel">
      <Choice label="You play" option="side" choices={[['random', 'Either'], ['1', 'Player 1'], ['2', 'Player 2']]} />
      <Choice label="Board" option="board" choices={[['random', 'Random'], ['half-rotate', 'Half + rotate 180°']]} />
    </div>
  );
}
