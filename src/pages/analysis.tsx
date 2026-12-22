import { render } from '@solidjs/web';
import { recordFromHash } from '../game/links.ts';
import { fromRecord, randomGame, type RootNode } from '../game/tree.ts';
import { AnalysisPage } from './analysis/AnalysisPage.tsx';
import { AnalysisSession } from './analysis/session.ts';

// The game in the URL (the game page's Analyze link, or a reload), else a new board.
const record = recordFromHash();
let root: RootNode | null = null;
let linkError: string | null = null; // why the URL's game didn't load
try {
  if (record) root = fromRecord(record);
} catch (e) {
  linkError = (e as Error).message;
}
const session = new AnalysisSession(root ?? randomGame());
render(() => <AnalysisPage session={session} linkError={linkError} />, document.getElementById('app')!);
