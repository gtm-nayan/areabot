import { createSignal, Show } from 'solid-js';
import type { OnlineGame } from './online-game.ts';

/** The link to send a friend, with a button to copy it. */
function Invite(props: { url: string }) {
  let input!: HTMLInputElement;
  const [copied, setCopied] = createSignal(false);
  const copy = () => {
    input.select();
    navigator.clipboard?.writeText(props.url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }, () => {}); // it is selected, to copy by hand
  };
  return (
    <div class="invite">
      <div class="invite-label">Send your opponent this link:</div>
      <div class="invite-row">
        <input type="text" aria-label="Invite link" readonly value={props.url} ref={(el) => { input = el; }} />
        <button class="act-btn accent" type="button" onClick={copy}>{copied() ? 'Copied' : 'Copy'}</button>
      </div>
    </div>
  );
}

/** The connection to the opponent, or the search for one. */
export function RemotePanel(props: { game: OnlineGame }) {
  return (
    <section class="panel remote-panel">
      <div class="remote-status">
        <span class={['conn-dot', { on: props.game.connected() }]} />
        <span>{props.game.connectionText()}</span>
      </div>
      <Show when={!props.game.random && props.game.match() && !props.game.view()}>
        <Invite url={props.game.inviteUrl()} />
      </Show>
      <Show when={props.game.random && !props.game.match()}>
        <div class="search-box">
          Keep this tab open: its title changes when a game starts.{' '}
          <a href="play.html?mode=ai&level=normal" target="_blank" rel="noopener">Play the computer while you wait ↗</a>
        </div>
      </Show>
      <Show when={props.game.error()}>
        {(error) => <div class="remote-error">{error()}</div>}
      </Show>
    </section>
  );
}
