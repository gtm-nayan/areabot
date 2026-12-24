import { createSignal } from 'solid-js';
import { BoardChoice } from './BoardChoice.tsx';
import { JoinForm } from './JoinForm.tsx';
import { Tiles } from './Tiles.tsx';

/** The tiles, and below them the board to play on and the box to join a friend's game. */
export function PlayArea() {
  const [message, setMessage] = createSignal('');
  return (
    <section class="play-area" aria-label="Play">
      <Tiles />
      <div class="play-bar">
        <BoardChoice />
        <JoinForm onError={setMessage} />
      </div>
      <div class="form-msg" role="alert">{message()}</div>
    </section>
  );
}
