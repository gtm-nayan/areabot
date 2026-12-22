import { CELLS, COLORS, TARGET_WIN, type GameState, type Player } from '../engine/board.ts';

interface Props {
  player: Player;
  state: GameState;
  name: string;
  corner: 'bottom-left' | 'top-right';
  compact?: boolean; // a single row, beside the board
}

/** A player's name, corner, color and progress to 541 cells. */
export function PlayerCard(props: Props) {
  const cells = () => props.state.counts[props.player];
  const share = () => `${((cells() / CELLS) * 100).toFixed(1)}%`;
  const color = () => COLORS[props.state.active[props.player]];
  return (
    <div
      class={['panel player-card', {
        'board-card': props.compact,
        'to-move': !props.state.result && props.state.toMove === props.player,
        winner: props.state.result?.winner === props.player,
      }]}
    >
      <div class="player-header">
        <span class={`marker marker-p${props.player}`} />
        <span class="player-name">{props.name}</span>
        <span class="player-corner">{props.corner}</span>
        <span class="color-swatch" title={color().name} style={{ background: color().hex }} />
      </div>
      <div class="progress-bar-bg">
        <div class="progress-bar-fill" style={{ width: share(), background: color().hex }} />
        <div class="progress-target" />
      </div>
      <div class="stat-text">
        <span>{`${cells()} ${cells() === 1 ? 'cell' : 'cells'} · ${Math.max(0, TARGET_WIN - cells())} to win`}</span>
        <span>{share()}</span>
      </div>
    </div>
  );
}
