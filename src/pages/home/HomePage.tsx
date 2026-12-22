// Home page: quick-start tiles (with options for side and board), joining an
// online game, the pixel logo and the animated "how to play" steps.

import { HowToPlay } from './HowToPlay.tsx';
import { PixelLogo } from './PixelLogo.tsx';
import { PlayArea } from './PlayArea.tsx';

export function HomePage() {
  return (
    <div class="container home">
      <section class="home-hero">
        <h1>Areabot</h1>
        <PixelLogo />
        <p class="tagline">
          Flood the board from your corner. <span class="dim">First to 541 of the 1,080 cells wins.</span>
        </p>
      </section>
      <PlayArea />
      <HowToPlay />
    </div>
  );
}
