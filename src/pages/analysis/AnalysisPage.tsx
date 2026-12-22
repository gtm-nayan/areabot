// The analysis board, modelled on lichess's: the engine's lines, a move tree
// with variations, game analysis with move marks and a graph, and records.

import { createEffect, createSignal, Show } from 'solid-js';
import { P1, P2, type Color } from '../../engine/board.ts';
import { formatEval } from '../../engine/score.ts';
import { Board } from '../../components/Board.tsx';
import { ColorPicker } from '../../components/ColorPicker.tsx';
import { useKeys } from '../../components/keys.ts';
import { boardKeys, NavBar } from '../../components/NavBar.tsx';
import { PlayerCard } from '../../components/PlayerCard.tsx';
import { outcome, PLAYER_NAMES } from '../../game/dom.ts';
import { analysisUrl } from '../../game/links.ts';
import type { TreeNode } from '../../game/tree.ts';
import { AnalysisContext, type Preview } from './context.ts';
import { ContextMenu, type Menu } from './ContextMenu.tsx';
import { EnginePanel } from './EnginePanel.tsx';
import { EvalBar } from './EvalBar.tsx';
import { MoveTree } from './MoveTree.tsx';
import { NewBoard } from './NewBoard.tsx';
import { RecordPanel } from './RecordPanel.tsx';
import { ReviewPanel } from './ReviewPanel.tsx';
import type { AnalysisSession } from './session.ts';
import { TreeActions } from './TreeActions.tsx';
import { analysisOf, bestMove } from './verdicts.ts';

interface Props {
  session: AnalysisSession;
  linkError: string | null; // why the game in the URL didn't load
}

export function AnalysisPage(props: Props) {
  const { session } = props; // the same for as long as the page is open
  const current = () => session.view().current;
  const state = () => current().state;
  const goTo = (n: TreeNode) => session.goTo(n);

  // Under the pointer, until the position changes or the engine is switched off.
  const [hover, setHover] = createSignal<Color | null>(() => {
    session.view();
    return null;
  });
  const [preview, setPreview] = createSignal<Preview | null>(() => {
    session.view();
    session.settings();
    return null;
  });
  const [menu, setMenu] = createSignal<Menu | null>(null);
  const [recordOpen, setRecordOpen] = createSignal(!!props.linkError);

  const shownState = () => preview()?.state ?? state();
  const picture = () => preview() ?? { state: state(), hover: hover(), best: bestMove(session) };
  const evalOf = (c: Color): string | null => {
    const a = analysisOf(session, current());
    const line = a?.lines.find((l) => l.move === c) ?? (a?.move === c ? a : null);
    return a && line ? formatEval(line.score, a.toMove) : null;
  };
  const status = () => session.error()
    ?? (state().result ? outcome(state(), PLAYER_NAMES) : `${PLAYER_NAMES[state().toMove]} to move`);

  // The URL carries the main line, so a reload or a shared link keeps it.
  createEffect(() => analysisUrl(session.view().root), (url) => history.replaceState(null, '', url));

  useKeys({
    ...boardKeys(current, goTo, (c) => session.pick(c)),
    ' ': () => {
      const best = bestMove(session);
      if (best !== null) session.pick(best);
    },
    l: () => session.change({ engineOn: !session.settings().engineOn }),
    Escape: () => {
      setMenu(null);
      setPreview(null);
    },
  });

  return (
    <AnalysisContext
      value={{ session, setPreview, openMenu: (node, e) => { e.preventDefault(); setMenu({ node, x: e.clientX, y: e.clientY }); } }}
    >
      <div class="container">
        <NewBoard />
        <div class="scoreboard">
          <PlayerCard player={P1} state={shownState()} name={PLAYER_NAMES[P1]} corner="bottom-left" />
          <PlayerCard player={P2} state={shownState()} name={PLAYER_NAMES[P2]} corner="top-right" />
        </div>
        <div class="game-play-area">
          <div class="game-board-column">
            <div class="board-row">
              <Board picture={picture()}>
                <Show when={preview()}>{(p) => <div class="preview-badge">{p().label}</div>}</Show>
              </Board>
              <EvalBar />
            </div>
            <div class={['status-banner', { over: !!state().result || !!session.error() }]}>{status()}</div>
            <ColorPicker state={state()} gains best={bestMove(session)} evalOf={evalOf} onPick={(c) => session.pick(c)} onHover={setHover} />
            <ReviewPanel />
          </div>
          <aside class="side-column">
            <EnginePanel />
            <section class="panel moves-panel">
              <MoveTree />
              <TreeActions />
              <NavBar current={current()} goTo={goTo}>
                <button class="nav-btn" type="button" title="Copy or load a game record" onClick={() => setRecordOpen((open) => !open)}>⇅</button>
              </NavBar>
            </section>
            <RecordPanel open={recordOpen()} linkError={props.linkError} />
          </aside>
        </div>
      </div>
      <Show when={menu()}>{(m) => <ContextMenu menu={m()} onClose={() => setMenu(null)} />}</Show>
    </AnalysisContext>
  );
}
