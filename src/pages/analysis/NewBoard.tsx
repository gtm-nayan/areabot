import { Header } from '../../components/Header.tsx';
import { boardParam } from '../../game/links.ts';
import { useAnalysis } from './context.ts';
import { randomGame } from '../../game/tree.ts';

/** The page's header, with a choice of new boards. */
export function NewBoard() {
  const { session } = useAnalysis();
  let select!: HTMLSelectElement;
  const start = () => session.open(randomGame(boardParam(select.value)));
  return (
    <Header subtitle="Analysis board">
      <div class="header-controls">
        <select aria-label="Board type" ref={(el) => { select = el; }} onChange={start}>
          <option value="random">Random</option>
          <option value="half-rotate">Half + Rotate 180°</option>
        </select>
        <button class="btn-primary" type="button" onClick={start}>New board</button>
      </div>
    </Header>
  );
}
