import { render } from '@solidjs/web';
import { createGame } from './play/create-game.ts';
import { PlayPage } from './play/PlayPage.tsx';

const game = createGame(new URLSearchParams(location.search));
render(() => <PlayPage game={game} />, document.getElementById('app')!);
