// The board, drawn on a canvas.

import {
  WIDTH, HEIGHT, CELLS, COLORS, P1, P2, NONE, cloneState, applyMove, legalMoves,
} from '../engine/board.js';

const MARKER = { [P1]: '#ffffff', [P2]: '#111111' };

/** Cells `color` would capture for the side to move. */
function captured(state, color) {
  const next = cloneState(state);
  applyMove(next, color);
  return next.owner.map((o, i) => (o !== state.owner[i] ? 1 : 0));
}

export class BoardView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.view = null;
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
  }

  resize() {
    const { canvas } = this;
    const cssWidth = canvas.parentElement.clientWidth - 16; // container padding
    const cssHeight = (cssWidth * HEIGHT) / WIDTH;
    const dpr = window.devicePixelRatio || 1;
    canvas.style.height = `${cssHeight}px`;
    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(cssHeight * dpr);
    this.draw(this.view);
  }

  /**
   * Draw `state`. `hover`: a color whose capture to ring; `best`: a move to
   * outline (the engine's suggestion); `flip`: turn the board 180°, so
   * Player 2's corner is at the bottom-left.
   */
  draw(view) {
    this.view = view;
    if (!view?.state || !this.canvas.width) return;
    const { state, hover = null, best = null, flip = false } = view;
    const { ctx } = this;
    const cell = this.canvas.width / WIDTH;
    const { grid, owner, active } = state;
    // Everything below draws in board coordinates; flipping is one transform.
    if (flip) ctx.setTransform(-1, 0, 0, -1, this.canvas.width, this.canvas.height);
    else ctx.setTransform(1, 0, 0, 1, 0, 0);

    // Rings: cells the hovered color would capture for the side to move.
    let rings = null;
    if (hover !== null && legalMoves(state).includes(hover)) {
      const next = cloneState(state);
      applyMove(next, hover);
      rings = next.owner;
    }

    const colorOf = (i) => (owner[i] === NONE ? grid[i] : active[owner[i]]);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    for (let i = 0; i < CELLS; i++) {
      ctx.fillStyle = COLORS[colorOf(i)].hex;
      ctx.fillRect((i % WIDTH) * cell, Math.floor(i / WIDTH) * cell, cell + 0.5, cell + 0.5);
    }

    // Territory borders: an edge wherever ownership changes.
    ctx.strokeStyle = '#000';
    ctx.lineWidth = Math.max(1, cell * 0.12);
    ctx.beginPath();
    for (let i = 0; i < CELLS; i++) {
      const x = (i % WIDTH) * cell;
      const y = Math.floor(i / WIDTH) * cell;
      if (i % WIDTH < WIDTH - 1 && owner[i] !== owner[i + 1] && (owner[i] || owner[i + 1])) {
        ctx.moveTo(x + cell, y);
        ctx.lineTo(x + cell, y + cell);
      }
      if (i < CELLS - WIDTH && owner[i] !== owner[i + WIDTH] && (owner[i] || owner[i + WIDTH])) {
        ctx.moveTo(x, y + cell);
        ctx.lineTo(x + cell, y + cell);
      }
    }
    ctx.stroke();

    // Ownership markers, and the hover rings.
    const r = cell * 0.14;
    for (let i = 0; i < CELLS; i++) {
      const cx = (i % WIDTH) * cell + cell / 2;
      const cy = Math.floor(i / WIDTH) * cell + cell / 2;
      if (owner[i] !== NONE) {
        ctx.fillStyle = MARKER[owner[i]];
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      } else if (rings && rings[i] !== NONE) {
        ctx.strokeStyle = MARKER[rings[i]];
        ctx.lineWidth = Math.max(1, cell * 0.09);
        ctx.beginPath();
        ctx.arc(cx, cy, cell * 0.26, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // The engine's best move: an outline around what it captures (lichess's arrow).
    if (hover === null && best !== null) {
      this.outline(captured(state, best), cell);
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

  /** Path along the outer edges of the marked cells. */
  outline(cells, cell) {
    const { ctx } = this;
    ctx.beginPath();
    for (let i = 0; i < CELLS; i++) {
      if (!cells[i]) continue;
      const col = i % WIDTH;
      const x = col * cell;
      const y = Math.floor(i / WIDTH) * cell;
      if (i < WIDTH || !cells[i - WIDTH]) { ctx.moveTo(x, y); ctx.lineTo(x + cell, y); }
      if (i >= CELLS - WIDTH || !cells[i + WIDTH]) { ctx.moveTo(x, y + cell); ctx.lineTo(x + cell, y + cell); }
      if (col === 0 || !cells[i - 1]) { ctx.moveTo(x, y); ctx.lineTo(x, y + cell); }
      if (col === WIDTH - 1 || !cells[i + 1]) { ctx.moveTo(x + cell, y); ctx.lineTo(x + cell, y + cell); }
    }
  }
}
