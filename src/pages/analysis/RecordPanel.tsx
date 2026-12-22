import { createSignal, flush } from 'solid-js';
import { fromRecord, lastOf, movesAfter, toRecord } from '../../game/tree.ts';
import { useAnalysis } from './context.ts';

interface Message {
  text: string;
  kind: 'ok' | 'err';
}

/** Copy the game as a record (the test-cases/ format), or load one. */
export function RecordPanel(props: { open: boolean; linkError: string | null }) {
  const { session } = useAnalysis();
  let area!: HTMLTextAreaElement;
  const [text, setText] = createSignal('');
  // Closing the panel clears what it said.
  const [message, setMessage] = createSignal<Message | null>((): Message | null => (props.open && props.linkError
    ? { text: props.linkError, kind: 'err' }
    : null));

  const copy = () => {
    const record = JSON.stringify(toRecord(session.view().root));
    setText(record);
    flush(); // so that there is text to select
    area.select();
    const byHand = () => setMessage({ text: 'Select the text above and copy it.', kind: 'ok' });
    if (!navigator.clipboard) byHand();
    else navigator.clipboard.writeText(record).then(() => setMessage({ text: 'Copied the main line.', kind: 'ok' }), byHand);
  };
  const load = (record: string) => {
    try {
      const root = fromRecord(record);
      session.open(root, lastOf(root));
      setMessage({ text: `Loaded ${movesAfter(root).length} moves; Player ${root.state.toMove} moved first.`, kind: 'ok' });
    } catch (e) {
      setMessage({ text: (e as Error).message, kind: 'err' });
    }
  };
  const loadFile = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    if (!file) return;
    const record = await file.text();
    input.value = ''; // so that the same file can be opened again
    setText(record);
    load(record);
  };

  return (
    <section class="panel record-panel" hidden={!props.open}>
      <div class="record-head">Game record <span class="dim">(test-cases format)</span></div>
      <textarea
        aria-label="Game record"
        spellcheck={false}
        rows={5}
        placeholder={'Paste a record: {"grid": "…", "moves": "…"}'}
        value={text()}
        onInput={(e) => setText(e.currentTarget.value)}
        ref={(el) => { area = el; }}
      />
      <div class="record-actions">
        <button class="act-btn" type="button" onClick={copy}>Copy this game</button>
        <button class="act-btn accent" type="button" onClick={() => load(text())}>Load</button>
        <label class="act-btn file-btn">
          Open file…
          <input type="file" accept=".json,application/json" hidden onChange={(e) => loadFile(e.currentTarget)} />
        </label>
      </div>
      <div class={['record-msg', message()?.kind]}>{message()?.text}</div>
    </section>
  );
}
