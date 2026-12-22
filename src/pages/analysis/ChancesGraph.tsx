import { createSignal, For, Show } from 'solid-js';
import { COLORS } from '../../engine/board.ts';
import { useWidth } from '../../components/size.ts';
import { moveNumber } from '../../game/dom.ts';
import type { TreeNode } from '../../game/tree.ts';
import { useAnalysis } from './context.ts';
import { evalAfter, mistakeAt } from './verdicts.ts';

const HEIGHT = 120;
const PAD = { left: 26, right: 8, top: 8, bottom: 8 };
const BOTTOM = HEIGHT - PAD.bottom;
const JUDGEMENT_COLOR = { inaccuracy: '#167bb6', mistake: '#b37a00', blunder: '#d62929' }; // as in style.css

/** A position of the game and P1's winning chances there, in [−1, 1], if known. */
interface GraphPoint {
  node: TreeNode;
  chances: number | null;
}

const y = (chances: number) => PAD.top + ((1 - chances) / 2) * (BOTTOM - PAD.top);
const MIDDLE = y(0);

/** P1's winning chances by move. Pointing at a move describes it; a click goes there. */
export function ChancesGraph(props: { points: GraphPoint[] }) {
  const { session } = useAnalysis();
  const [boxWidth, box] = useWidth();
  const [pointed, setPointed] = createSignal<number | null>(null);

  const width = () => Math.max(200, boxWidth());
  const inner = () => width() - PAD.left - PAD.right;
  const moves = () => Math.max(1, props.points.length - 1);
  const x = (ply: number) => PAD.left + (ply / moves()) * inner();
  const known = () => props.points.flatMap(({ node, chances }) => (chances === null
    ? []
    : [{ node, x: x(node.ply), y: y(chances) }]));
  const line = () => known().map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join('L');
  const area = () => (known().length ? `M${known()[0].x},${MIDDLE}L${line()}L${known().at(-1)!.x},${MIDDLE}Z` : '');
  const current = () => props.points.find((p) => p.node === session.view().current);
  const mistakes = () => known().flatMap((p) => {
    const mistake = mistakeAt(session, p.node);
    return mistake ? [{ ...p, color: JUDGEMENT_COLOR[mistake.kind] }] : [];
  });

  const plyAt = (e: PointerEvent | MouseEvent) => {
    const px = e.clientX - (e.currentTarget as Element).getBoundingClientRect().left;
    return Math.max(0, Math.min(props.points.length - 1, Math.round(((px - PAD.left) / inner()) * moves())));
  };
  const tip = () => props.points[pointed() ?? -1];

  return (
    <div class="graph-wrap" ref={box}>
      <svg
        class="eval-graph"
        role="img"
        aria-label="P1's winning chances by move"
        viewBox={`0 0 ${width()} ${HEIGHT}`}
        width={width()}
        height={HEIGHT}
        onPointerMove={(e) => setPointed(plyAt(e))}
        onPointerLeave={() => setPointed(null)}
        onClick={(e) => session.goTo(props.points[plyAt(e)].node)}
      >
        <defs>
          <clipPath id="graphTop"><rect x="0" y="0" width={width()} height={MIDDLE} /></clipPath>
          <clipPath id="graphBottom"><rect x="0" y={MIDDLE} width={width()} height={HEIGHT - MIDDLE} /></clipPath>
        </defs>
        <path class="g-area-p1" d={area()} clip-path="url(#graphTop)" />
        <path class="g-area-p2" d={area()} clip-path="url(#graphBottom)" />
        <line class="g-mid" x1={PAD.left} x2={width() - PAD.right} y1={MIDDLE} y2={MIDDLE} />
        <text class="g-label" x="2" y={PAD.top + 8}>P1</text>
        <text class="g-label" x="2" y={MIDDLE + 4}>50%</text>
        <text class="g-label" x="2" y={BOTTOM}>P2</text>
        <path class="g-line" d={known().length ? `M${line()}` : ''} />
        <Show when={current()}>
          {(c) => (
            <>
              <line class="g-current" x1={x(c().node.ply)} x2={x(c().node.ply)} y1={PAD.top} y2={BOTTOM} />
              <Show when={c().chances !== null}>
                <circle class="g-current-dot" cx={x(c().node.ply)} cy={y(c().chances ?? 0)} r="4" />
              </Show>
            </>
          )}
        </Show>
        <For each={mistakes()} keyed={false}>
          {(m) => <circle class="g-dot" cx={m().x} cy={m().y} r="4" fill={m().color} />}
        </For>
        <Show when={tip()}>
          {(t) => <line class="g-cross" x1={x(t().node.ply)} x2={x(t().node.ply)} y1={PAD.top} y2={BOTTOM} />}
        </Show>
      </svg>
      <Show when={tip()}>
        {(t) => (
          <div class="graph-tip" style={{ left: `${Math.min(Math.max(0, x(t().node.ply) - 60), width() - 130)}px` }}>
            <PointDetails point={t()} />
          </div>
        )}
      </Show>
    </div>
  );
}

function PointDetails(props: { point: GraphPoint }) {
  const { session } = useAnalysis();
  const chances = () => (props.point.chances === null
    ? 'not analysed'
    : `${Math.round(((props.point.chances + 1) / 2) * 100)}% P1`);
  const move = () => {
    const { node } = props.point;
    if (!node.parent) return 'Start';
    const kind = mistakeAt(session, node)?.kind;
    return `${moveNumber(node.ply)} ${COLORS[node.move].name} (P${node.player})${kind ? ` · ${kind}` : ''}`;
  };
  return (
    <>
      <strong>{chances()} {props.point.node.parent && evalAfter(session, props.point.node)?.text}</strong>
      <div>{move()}</div>
    </>
  );
}
