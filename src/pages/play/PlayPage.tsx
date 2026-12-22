// The game page: against the computer, two players on one screen, or online.

import { createEffect, createSignal, Show } from 'solid-js';
import { P1, P2, opponent, type Color, type Player } from '../../engine/board.ts';
import { Board } from '../../components/Board.tsx';
import { ColorPicker } from '../../components/ColorPicker.tsx';
import { Header } from '../../components/Header.tsx';
import { useKeys } from '../../components/keys.ts';
import { boardKeys } from '../../components/NavBar.tsx';
import { PlayerCard } from '../../components/PlayerCard.tsx';
import { ChatPanel } from './ChatPanel.tsx';
import type { Game } from './game.ts';
import { MovesPanel } from './MovesPanel.tsx';
import { OnlineGame } from './online-game.ts';
import { RemotePanel } from './RemotePanel.tsx';

export function PlayPage(props: { game: Game }) {
  const { game } = props; // the same for as long as the page is open
  const online = game instanceof OnlineGame ? game : null;
  // The color under the pointer, until the position changes.
  const [hover, setHover] = createSignal<Color | null>(() => {
    game.view();
    return null;
  });
  const state = () => game.view()?.current.state;
  // The board turns 180° for Player 2, so your corner is always at the bottom.
  const bottom = (): Player => game.seat() ?? P1;
  const picture = () => {
    const s = state();
    return s ? { state: s, hover: game.canMove() ? hover() : null, flip: bottom() === P2 } : null;
  };
  const card = (player: () => Player, corner: 'bottom-left' | 'top-right') => (
    <Show when={state()}>
      {(s) => <PlayerCard compact player={player()} state={s()} name={game.names()[player()]} corner={corner} />}
    </Show>
  );

  if (online) {
    const pageTitle = document.title;
    createEffect(() => online.title(), (title) => { document.title = `${title} · ${pageTitle}`; });
  }
  useKeys(boardKeys(() => game.view()?.current, (n) => game.goTo(n), (c) => game.pick(c)), { z: () => game.undo() });

  return (
    <div class="container">
      <Header subtitle={game.label} />
      <div class="game-play-area">
        <div class="game-board-column">
          {card(() => opponent(bottom()), 'top-right')}
          <div class="board-row"><Board picture={picture()} /></div>
          {card(bottom, 'bottom-left')}
          <div class={['status-banner', game.status().kind]}>{game.status().text}</div>
          <Show when={state()}>
            {(s) => <ColorPicker state={s()} locked={!game.canMove()} onPick={(c) => game.pick(c)} onHover={setHover} />}
          </Show>
        </div>
        <aside class="side-column">
          {online && <RemotePanel game={online} />}
          <MovesPanel game={game} />
          {online && <ChatPanel game={online} />}
        </aside>
      </div>
    </div>
  );
}
