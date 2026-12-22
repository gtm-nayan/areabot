// The animated boards of the "how to play" steps.

import { createEffect, createSignal, For, onSettled, Show } from 'solid-js';
import { COLORS, P1, P2, applyMove, createGame, generateGrid, legalMoves, previewGain, type Color, type GameState } from '../../engine/board.ts';
import { live, type Live } from '../../components/live.ts';
import { drawBoard, type BoardPicture } from '../../game/board-view.ts';
import { every } from './motion.ts';

const WIDTH = 12;
const HEIGHT = 8;
const PIXELS = 20 * devicePixelRatio; // a cell's size on the canvas

const newBoard = () => createGame(generateGrid('random', Math.random, WIDTH, HEIGHT), P1, WIDTH);

/** The move that takes the most (ties at random). */
const greedy = (s: GameState): Color => legalMoves(s)
  .map((color) => ({ color, gain: previewGain(s, color) + Math.random() }))
  .reduce((a, b) => (b.gain > a.gain ? b : a)).color;

function SmallBoard(props: BoardPicture) {
  let canvas!: HTMLCanvasElement;
  createEffect(() => ({ state: props.state, hover: props.hover }), (picture) => drawBoard(canvas, picture));
  return <canvas width={WIDTH * PIXELS} height={HEIGHT * PIXELS} ref={(el) => { canvas = el; }} />;
}

/** Game after game: `turn` plays every `ms` ms until it says the game is over; a new one starts `rest` turns later. */
function useGames(ms: number, rest: number, turn: (state: GameState) => boolean): Live<GameState> {
  const board = live(newBoard());
  let pause = 0;
  onSettled(() => every(ms, () => {
    if (pause) {
      if (--pause === 0) board.set(newBoard());
    } else {
      if (turn(board())) pause = rest;
      board.touch();
    }
  }));
  return board;
}

/** The three legal colors take turns being "hovered". */
export function PickDemo() {
  const state = newBoard();
  for (let i = 0; i < 6 && !state.result; i++) applyMove(state, greedy(state)); // so both territories have some shape
  const legal = legalMoves(state);
  const [picked, setPicked] = createSignal<Color | null>(null);
  let k = 0;
  onSettled(() => every(1300, () => setPicked(legal[k++ % legal.length] ?? null)));
  return (
    <>
      <SmallBoard state={state} hover={picked()} />
      <div class="step-picks">
        <For each={COLORS}>
          {({ hex }, c) => <span class={{ pick: picked() === c(), off: !legal.includes(c()) }} style={{ '--c': hex }} />}
        </For>
      </div>
    </>
  );
}

/** P1 alone takes the best color, turn after turn. */
export function FloodDemo() {
  const [taken, setTaken] = createSignal<{ on: GameState; color: Color; cells: number } | null>(null);
  const board = useGames(950, 3, (state) => {
    const color = greedy(state);
    const cells = applyMove(state, color);
    state.toMove = P1;
    setTaken({ on: state, color, cells });
    return !!state.result || cells === 0; // won, or boxed in
  });
  const last = () => (taken()?.on === board() ? taken() : null);
  return (
    <>
      <SmallBoard state={board()} />
      <div class="step-score">
        <Show when={last()} fallback="Your territory: bottom-left">
          {(t) => <>{COLORS[t().color].name}: <strong>+{t().cells}</strong> cells</>}
        </Show>
      </div>
    </>
  );
}

/** Both sides flood until one passes half. */
export function RaceDemo() {
  const board = useGames(600, 4, (state) => {
    applyMove(state, greedy(state));
    return !!state.result;
  });
  const cells = WIDTH * HEIGHT;
  const score = () => {
    const { result, counts } = board();
    if (result?.winner) return <><strong>Player {result.winner} wins</strong> with {counts[result.winner]} of {cells}</>;
    if (result) return <><strong>A draw</strong>: half each</>;
    return <>P1 <strong>{counts[P1]}</strong> · P2 <strong>{counts[P2]}</strong> of {cells}</>;
  };
  return (
    <>
      <SmallBoard state={board()} />
      <div class="step-score">{score()}</div>
    </>
  );
}
