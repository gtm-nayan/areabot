import { createEffect, type ParentProps } from 'solid-js';
import { drawBoard, type BoardPicture } from '../game/board-view.ts';
import { HEIGHT, WIDTH } from '../engine/board.ts';
import { useWidth } from './size.ts';

/** The game board, as wide as its column. Children are laid over it. */
export function Board(props: ParentProps<{ picture: BoardPicture | null }>) {
  let canvas!: HTMLCanvasElement;
  const [width, box] = useWidth();
  createEffect(() => ({ picture: props.picture, w: Math.round(width() * devicePixelRatio) }), ({ picture, w }) => {
    if (canvas.width !== w) { // resizing clears a canvas
      canvas.width = w;
      canvas.height = Math.round((w * HEIGHT) / WIDTH);
    }
    if (picture && w) drawBoard(canvas, picture);
  });
  return (
    <div class="panel canvas-container" ref={box}>
      <canvas style={{ 'aspect-ratio': `${WIDTH} / ${HEIGHT}` }} ref={(el) => { canvas = el; }} />
      {props.children}
    </div>
  );
}
