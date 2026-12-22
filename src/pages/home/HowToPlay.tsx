import type { ParentProps } from 'solid-js';
import { FloodDemo, PickDemo, RaceDemo } from './demos.tsx';

function Step(props: ParentProps<{ number: number; title: string }>) {
  return (
    <div class="panel step">
      <div class="step-head"><span class="step-num">{props.number}</span><h3>{props.title}</h3></div>
      {props.children}
    </div>
  );
}

/** The rules in three steps, each with an animated board. */
export function HowToPlay() {
  return (
    <section class="how">
      <h2>How to play</h2>
      <div class="steps">
        <Step number={1} title="Pick a color">
          <PickDemo />
          <p>You start in a corner. Each turn, pick one of the three colors neither player has right now. The ringed cells are what it would take.</p>
        </Step>
        <Step number={2} title="Flood">
          <FloodDemo />
          <p>Your territory turns that color and takes every touching cell of it, and every cell of it those touch, all in one go.</p>
        </Step>
        <Step number={3} title="Own more than half">
          <RaceDemo />
          <p>Your opponent floods from the far corner. Whoever owns more than half the board first wins: 541 of the 1,080 cells.</p>
        </Step>
      </div>
    </section>
  );
}
