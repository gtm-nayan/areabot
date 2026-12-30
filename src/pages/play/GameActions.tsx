import { createSignal, onCleanup, Show } from 'solid-js';
import { analysisUrl } from '../../game/links.ts';
import { OfflineGame, type Game } from './game.ts';
import { OnlineGame } from './online-game.ts';

/** What can be done about the game, under its moves. */
export function GameActions(props: { game: Game }) {
  const { game } = props; // the same for as long as the page is open
  // In another tab, so the game stays open; online, only once it's over.
  const analysis = () => {
    const root = game.view()?.root;
    return root?.children.length && (!(game instanceof OnlineGame) || game.over()) ? analysisUrl(root) : null;
  };
  return (
    <div class="moves-actions">
      {game instanceof OfflineGame && (
        <>
          <button class="act-btn" type="button" title="Take back (Ctrl+Z)" disabled={!game.undoTarget()} onClick={() => game.undo()}>Undo</button>
          <Show when={game.resigner()}>
            <button class="act-btn" type="button" title={resignTitle(game)} onClick={() => game.resign()}>Resign</button>
          </Show>
          <button class="act-btn accent" type="button" onClick={() => game.newGame()}>New game</button>
        </>
      )}
      {game instanceof OnlineGame && <OnlineActions game={game} />}
      <Show when={analysis()}>
        {(url) => <a class="act-btn" href={url()} target="_blank" rel="noopener">Analyze ↗</a>}
      </Show>
    </div>
  );
}

/** On a shared screen, whose game the button gives up depends on the turn. */
function resignTitle(game: Game): string {
  const player = game.resigner();
  return player && !game.seat() ? `${game.names()[player]} gives up the game` : 'Give up the game';
}

const CONFIRM_MS = 4000;

/** Online there is no taking it back, so it takes a second click. */
function ResignOnline(props: { game: OnlineGame }) {
  const [asking, setAsking] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));
  const click = () => {
    clearTimeout(timer);
    if (asking()) return props.game.resign();
    setAsking(true);
    timer = setTimeout(() => setAsking(false), CONFIRM_MS);
    return undefined;
  };
  return (
    <button class={['act-btn', { accent: asking() }]} type="button" title={resignTitle(props.game)} onClick={click}>
      {asking() ? 'Really resign?' : 'Resign'}
    </button>
  );
}

/** Resigning, a rematch once the game is over, or someone else, then or if the opponent leaves. */
function OnlineActions(props: { game: OnlineGame }) {
  const rematch = () => props.game.match()?.rematch;
  return (
    <>
      <Show when={props.game.resigner()}><ResignOnline game={props.game} /></Show>
      <Show when={props.game.over()}>
        <button
          class="act-btn accent"
          type="button"
          disabled={rematch()?.mine || !props.game.connected()}
          onClick={() => props.game.match()?.requestRematch()}
        >
          {rematch()?.mine ? 'Rematch asked…' : rematch()?.theirs ? 'Accept rematch' : 'Rematch'}
        </button>
      </Show>
      <Show when={props.game.random && props.game.view() && (props.game.over() || !props.game.connected())}>
        <a class="act-btn" href={props.game.nextOpponentUrl()}>New opponent</a>
      </Show>
    </>
  );
}
