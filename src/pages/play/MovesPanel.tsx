import { Show } from 'solid-js';
import { MoveCell } from '../../components/MoveCell.tsx';
import { MoveList, MoveRow } from '../../components/MoveList.tsx';
import { NavBar } from '../../components/NavBar.tsx';
import { outcome } from '../../game/dom.ts';
import type { MoveNode } from '../../game/tree.ts';
import type { Game } from './game.ts';
import { GameActions } from './GameActions.tsx';
import { OnlineGame } from './online-game.ts';

/** The moves so far, what can be done about the game, and looking back through it. */
export function MovesPanel(props: { game: Game }) {
  const { game } = props; // the same for as long as the page is open
  const cell = (n: () => MoveNode) => (
    <MoveCell node={n()} player={game.names()[n().player]} current={n() === game.view()?.current} onSelect={() => game.goTo(n())} />
  );
  const waiting = game instanceof OnlineGame && game.random
    ? 'The game starts as soon as someone else is looking too.'
    : 'The game starts when your opponent joins.';
  return (
    <section class="panel moves-panel">
      <Show when={game.view()} fallback={<div class="move-tree"><div class="tree-empty">{waiting}</div></div>}>
        {(view) => (
          <MoveList root={view().root} current={view().current} names={game.names()} result={game.over() ? outcome(game.last()!.state, game.names()) : null}>
            {(turn) => (
              <MoveRow
                move={turn()[0]}
                first={cell(() => turn()[0])}
                second={<Show when={turn()[1]} fallback={<span class="move-cell empty" />}>{cell}</Show>}
              />
            )}
          </MoveList>
        )}
      </Show>
      <GameActions game={game} />
      <NavBar current={game.view()?.current} goTo={(n) => game.goTo(n)} />
    </section>
  );
}
