import { P1, legalMoves, type Color } from '../../engine/board.ts';
import { toOwnTurn } from '../../engine/score.ts';
import type { SearchLimits } from '../../engine/search-server.ts';
import type { ThinkResult } from '../../engine/wasm-engine.ts';
import { live } from '../../components/live.ts';
import { createEngine, searchRequest } from '../../game/engine.ts';
import { isMainline, mainline, makeMainline, pathTo, play, remove, type MoveNode, type RootNode, type TreeNode } from '../../game/tree.ts';
import { loadSettings, saveSettings, type Settings } from './settings.ts';
import { scoresAll } from './verdicts.ts';

interface SessionView {
  root: RootNode; // the main line is the game
  current: TreeNode; // the position on the board
}

/** Progress of the game analysis. */
interface Review {
  running: boolean;
  done: number;
  total: number;
}

/**
 * The game on the analysis board, and the engine working on it. One search
 * runs at a time: live analysis of the position on the board, which game
 * analysis pauses for its own searches.
 */
export class AnalysisSession {
  readonly settings = live<Settings>(loadSettings());
  readonly review = live<Review | null>(null); // while or after analysing the game
  readonly threads = live(1); // as the engine last reported
  readonly error = live<string | null>(null);
  readonly analyses = live(null); // touched as nodes' analyses change
  private readonly shown;
  private readonly searching = live<TreeNode | null>(null); // the node a live search is running for
  // A 192 MB table (2^24 positions; the game page keeps 12 MB): long and
  // multi-line searches overflow the small one, losing what earlier moves
  // found. Measured: depth 18 in 1.1–1.9 s instead of 5–7 s with 3 lines.
  private readonly engine = createEngine(24);

  constructor(root: RootNode) {
    this.shown = live<SessionView>({ root, current: root });
    this.open(root);
  }

  // ---------- the position and its analysis ----------

  view(): SessionView {
    return this.shown();
  }

  /** Whether live analysis is running for the position on the board. */
  thinking(): boolean {
    return this.searching() === this.view().current;
  }

  reviewing(): boolean {
    return this.review()?.running ?? false;
  }

  /** Whether the game has positions that game analysis hasn't covered. */
  hasUnreviewed(): boolean {
    this.analyses();
    const line = mainline(this.view().root);
    return line.length > 1 && line.some((n) => !n.state.result && !n.review);
  }

  // ---------- moving around ----------

  /** Put another game on the board, at `current`. */
  open(root: RootNode, current: TreeNode = root): void {
    const review = this.review();
    if (review) review.running = false;
    this.review.set(null);
    this.engine.cancel();
    this.show(current, root);
  }

  goTo(node: TreeNode): void {
    if (node !== this.view().current) this.show(node);
  }

  /** Play `color` from the current position: a new move starts a variation. */
  pick(color: Color): void {
    const { current } = this.view();
    if (legalMoves(current.state).includes(color)) this.show(play(current, color));
  }

  /** Play a line of moves from `from`, and go to its end. */
  playLine(from: TreeNode, moves: Color[]): void {
    this.goTo(moves.reduce<TreeNode>((n, move) => play(n, move), from));
  }

  promote(node: TreeNode): void {
    makeMainline(node);
    this.shown.touch();
  }

  /** Delete a move and everything after it. */
  delete(node: MoveNode): void {
    const { current } = this.view();
    const onPath = pathTo(current).includes(node);
    const parent = remove(node);
    this.show(onPath ? parent : current);
  }

  /** Put a position on the board and analyse it. */
  private show(current: TreeNode, root = this.view().root): void {
    this.shown.set({ root, current });
    this.restartSearch();
  }

  // ---------- live analysis ----------

  change(changes: Partial<Settings>): void {
    const settings = { ...this.settings(), ...changes };
    this.settings.set(settings);
    saveSettings(settings);
    if ('engineOn' in changes || 'lines' in changes || 'analysisTime' in changes) this.restartSearch();
  }

  toggleEngine(): void {
    this.change({ engineOn: !this.settings().engineOn });
  }

  private restartSearch(): void {
    this.searching.set(null);
    if (this.reviewing()) return; // it has the engine
    this.engine.cancel();
    const { current } = this.view();
    if (this.settings().engineOn && !current.state.result) this.search(current);
  }

  private async search(node: TreeNode): Promise<void> {
    const { analysisTime, lines } = this.settings();
    this.error.set(null);
    this.searching.set(node);
    const start = performance.now();
    // Any later search or cancel() resolves this one with null.
    try {
      const limits = { timeMs: analysisTime || null, multiPv: lines > 1 };
      const result = await this.analyse(node, limits, (progress) => this.keep(node, progress));
      if (!result) {
        this.countAsReview(node, performance.now() - start);
        return;
      }
      this.keep(node, result);
      this.searching.set(null);
    } catch (e) {
      this.fail(e);
    }
  }

  /**
   * Search a node's position. Every search ends on Player 1's turn, so that
   * each one builds on those of the moves around it: stepping a move forward
   * or back is then about twice as fast as starting over.
   */
  private async analyse(node: TreeNode, limits: SearchLimits, onProgress?: (result: ThinkResult) => void): Promise<ThinkResult | null> {
    const adjust = (result: ThinkResult): ThinkResult => (result.toMove === P1 ? result : {
      ...result,
      score: toOwnTurn(result.score),
      lines: result.lines.map((line) => ({ ...line, score: toOwnTurn(line.score) })),
    });
    const result = await this.engine.search(searchRequest(node.state, { ...limits, endOn: P1 }), onProgress && ((r) => onProgress(adjust(r))));
    return result && adjust(result);
  }

  /**
   * Keep a node's live analysis if it is deeper than the last (or has lines,
   * if wanted).
   */
  private keep(node: TreeNode, result: ThinkResult): void {
    const old = node.eval;
    const addsLines = this.settings().lines > 1 && result.lines.length > 0 && !old?.lines.length;
    if (!old || result.depth >= old.depth || addsLines) node.eval = result;
    this.countAsReview(node, result.ms);
    this.noteThreads(result);
  }

  /**
   * Live analysis that scored every move counts as the position's game
   * analysis too, which marks the moves played from it: once it ran for at
   * least as long as that takes, or if it goes deeper than the one there is.
   */
  private countAsReview(node: TreeNode, ms: number): void {
    if (scoresAll(node, node.eval) && (node.review ? node.eval.depth > node.review.depth : ms >= this.settings().reviewTime)) {
      node.review = node.eval;
    }
    this.analyses.touch();
  }

  private noteThreads({ threads }: ThinkResult): void {
    if (threads !== this.threads()) this.threads.set(threads);
  }

  private fail(e: unknown): void {
    console.error(e);
    this.searching.set(null);
    this.error.set(`Engine error: ${e instanceof Error ? e.message : e}`);
  }

  // ---------- game analysis ----------

  /** Analyse every position of the game that hasn't been, for the move marks and the graph. */
  async analyzeGame(): Promise<void> {
    if (this.reviewing()) return;
    // In game order. (From the last move back reached no deeper: 15.1 vs 15.3
    // average depth at 0.5 s a move on a 32-move game. Each search already
    // covers the move played next, so the table helps either way.)
    const nodes = mainline(this.view().root).filter((n) => !n.state.result && !n.review);
    const review: Review = { running: true, done: 0, total: nodes.length };
    const { reviewTime } = this.settings();
    this.engine.cancel();
    this.searching.set(null);
    this.error.set(null);
    this.review.set(review);
    try {
      for (const n of nodes) {
        const result = await this.analyse(n, { timeMs: reviewTime, multiPv: true });
        if (!review.running) return;
        if (result) {
          n.review = scoresAll(n, n.eval) && n.eval.depth > result.depth ? n.eval : result;
          this.noteThreads(result);
        }
        review.done++;
        this.review.touch();
        this.analyses.touch();
      }
      this.endReview(review);
    } catch (e) {
      this.endReview(review);
      this.fail(e);
    }
  }

  stopReview(): void {
    const review = this.review();
    if (!review?.running) return;
    this.engine.cancel();
    this.endReview(review);
  }

  private endReview(review: Review): void {
    review.running = false;
    this.review.touch();
    this.restartSearch();
  }

  // ---------- variations ----------

  isMainline(n: TreeNode): boolean {
    this.view();
    return isMainline(n);
  }

  /** The alternatives to a move, if it is the main one of them. */
  alternativesTo(n: MoveNode): MoveNode[] {
    this.view();
    const siblings = n.parent.children;
    return siblings[0] === n ? siblings.slice(1) : [];
  }
}
