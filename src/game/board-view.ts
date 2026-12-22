// The board, drawn on a canvas.

import {
  COLORS, P1, P2, NONE, cloneState, applyMove, legalMoves, type Color, type GameState, type Player,
} from '../engine/board.ts';

const MARKER = { [P1]: '#ffffff', [P2]: '#111111' };

export interface BoardPicture {
  state: GameState;
  hover?: Color | null; // a color whose capture to ring
  best?: Color | null; // a move to outline (the engine's suggestion)
  flip?: boolean; // turn the board 180°, so Player 2's corner is at the bottom-left
}

/** The cells `color` would capture for the side to move, marked with that player; NONE elsewhere. */
function captured(state: GameState, color: Color): Uint8Array {
  const next = cloneState(state);
  applyMove(next, color);
  return next.owner.map((o, i) => (o !== state.owner[i] ? o : NONE));
}

/** Draw the board over the whole of `canvas`. */
export function drawBoard(canvas: HTMLCanvasElement, { state, hover = null, best = null, flip = false }: BoardPicture): void {
  const ctx = canvas.getContext('2d')!;
  const { grid, owner, active, width } = state;
  const cell = canvas.width / width;
  const position = (i: number) => [(i % width) * cell, Math.floor(i / width) * cell];
  // Everything below draws in board coordinates; flipping is one transform.
  if (flip) ctx.setTransform(-1, 0, 0, -1, canvas.width, canvas.height);
  else ctx.setTransform(1, 0, 0, 1, 0, 0);

  /** A path along the edges between cells with different marks, and around the board if `frame`. */
  const trace = (marks: Uint8Array, frame: boolean) => {
    const height = marks.length / width;
    const at = (x: number, y: number) => (x < 0 || y < 0 || x >= width || y >= height ? NONE : marks[y * width + x]);
    ctx.beginPath();
    for (let y = 0; y <= height; y++) {
      for (let x = 0; x <= width; x++) {
        if (at(x, y) !== at(x - 1, y) && (frame || (x > 0 && x < width))) {
          ctx.moveTo(x * cell, y * cell);
          ctx.lineTo(x * cell, (y + 1) * cell);
        }
        if (at(x, y) !== at(x, y - 1) && (frame || (y > 0 && y < height))) {
          ctx.moveTo(x * cell, y * cell);
          ctx.lineTo((x + 1) * cell, y * cell);
        }
      }
    }
  };

  grid.forEach((color, i) => {
    const [x, y] = position(i);
    ctx.fillStyle = COLORS[owner[i] === NONE ? color : active[owner[i] as Player]].hex;
    ctx.fillRect(x, y, cell + 0.5, cell + 0.5);
  });
  ctx.strokeStyle = '#000';
  ctx.lineWidth = Math.max(1, cell * 0.12);
  trace(owner, false);
  ctx.stroke();

  // A dot on every owned cell, and a ring on those the hovered color would capture.
  const rings = hover !== null && legalMoves(state).includes(hover) ? captured(state, hover) : null;
  ctx.lineWidth = Math.max(1, cell * 0.09);
  owner.forEach((o, i) => {
    const marker = o || rings?.[i];
    if (!marker) return;
    const [x, y] = position(i);
    ctx.beginPath();
    ctx.arc(x + cell / 2, y + cell / 2, cell * (o ? 0.14 : 0.26), 0, Math.PI * 2);
    ctx.fillStyle = ctx.strokeStyle = MARKER[marker as Player];
    if (o) ctx.fill();
    else ctx.stroke();
  });

  // The engine's best move: an outline around what it captures (lichess's arrow).
  if (hover === null && best !== null) {
    trace(captured(state, best), true);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
    ctx.lineWidth = Math.max(2, cell * 0.3);
    ctx.stroke();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = Math.max(1, cell * 0.12);
    ctx.setLineDash([cell * 0.45, cell * 0.3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}
