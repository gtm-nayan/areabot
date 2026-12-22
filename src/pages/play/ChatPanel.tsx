import { createEffect, createSignal, For, Show } from 'solid-js';
import { MAX_TEXT } from '../../game/chat.ts';
import type { OnlineGame } from './online-game.ts';

/** Chat with the opponent, from when they first connect. */
export function ChatPanel(props: { game: OnlineGame }) {
  return (
    <Show when={props.game.connected() || props.game.view()}>
      <Chat game={props.game} />
    </Show>
  );
}

function Chat(props: { game: OnlineGame }) {
  let list!: HTMLDivElement;
  const [draft, setDraft] = createSignal('');
  createEffect(() => props.game.chat.entries(), () => { list.scrollTop = list.scrollHeight; });
  const send = (e: SubmitEvent) => {
    e.preventDefault();
    if (props.game.connected() && props.game.chat.send(draft())) setDraft('');
  };
  return (
    <section class="panel chat-panel" aria-label="Chat">
      <div class="chat-head">
        <span>Chat</span>
        <button
          class="act-btn small"
          type="button"
          title="Ignore your opponent's messages"
          aria-pressed={props.game.chat.muted() ? 'true' : 'false'}
          onClick={() => props.game.chat.toggleMuted()}
        >
          {props.game.chat.muted() ? 'Unmute' : 'Mute'}
        </button>
      </div>
      <div class="chat-log" role="log" ref={(el) => { list = el; }}>
        <For each={props.game.chat.entries()} fallback={<div class="chat-empty">No messages yet</div>}>
          {({ me, text }) => (
            <div class={['chat-msg', { me }]}>
              <span class="chat-who">{me ? 'You' : 'Opponent'}</span> {text}
            </div>
          )}
        </For>
      </div>
      <Show when={props.game.chat.muted()}>
        <div class="chat-muted">Your opponent's messages are being ignored.</div>
      </Show>
      <form class="chat-form" onSubmit={send}>
        <input
          type="text"
          aria-label="Message"
          autocomplete="off"
          maxlength={MAX_TEXT}
          placeholder={props.game.connected() ? 'Say something…' : 'Your opponent is away'}
          disabled={!props.game.connected()}
          value={draft()}
          onInput={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') e.currentTarget.blur(); }} // back to the board's keys
        />
        <button class="act-btn" type="submit" disabled={!props.game.connected()}>Send</button>
      </form>
    </section>
  );
}
