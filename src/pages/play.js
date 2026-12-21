// The game page: against the computer, two players on one screen, or
// against a friend in another browser (remote.js, over room.js).

import { P1, P2, COLORS, opponent, generateGrid, createGame, legalMoves } from '../engine/board.js';
import { createRoot, play, lineFrom, turnOf } from '../game/tree.js';
import { $, h, chip, keepInView, typing } from '../game/dom.js';
import { BoardView } from '../game/board-view.js';
import { renderScores, renderPicker } from '../game/panels.js';
import { createEngine, searchRequest } from '../game/engine.js';
import { analysisUrl, boardParam, remoteUrl, validRoom } from '../game/links.js';
import { RemoteMatch } from '../game/remote.js';

const params = new URLSearchParams(location.search);
const mode = ['ai', 'local', 'remote'].includes(params.get('mode')) ? params.get('mode') : 'local';
const board = boardParam(params.get('board'));
const MIN_AI_DELAY = 350; // ms, so the computer's moves are visible

const view = new BoardView($('boardCanvas'));
let root = null; // the game: a tree with a single line (tree.js)
let current = null; // the position on the board
let hoverColor = null;

const last = () => lineFrom(root).at(-1);
const atEnd = () => current === last();

// Against the computer.
const side = params.get('side');
const fixedSide = side === '2' ? P2 : side === '1' ? P1 : null; // null: at random, each game
let human = fixedSide ?? P1;
// Difficulty: a cap on how many full turns ahead the computer looks. Hard
// searches as deep as its time allows; ?time= alone (older links) does too.
const LEVELS = {
  easy: { name: 'Easy', maxDepth: 1, timeMs: 500 },
  normal: { name: 'Normal', maxDepth: 3, timeMs: 1000 },
  hard: { name: 'Hard', maxDepth: 63, timeMs: 1000 },
};
const level = LEVELS[params.get('level')] ?? null;
const thinkTime = level?.timeMs ?? Math.min(10000, Math.max(100, Number(params.get('time')) || 1000));
const maxDepth = level?.maxDepth ?? 63;
const engine = mode === 'ai' ? createEngine() : null;
let ai = null; // { depth } while the computer thinks
let aiJob = 0;

// Online.
const room = (params.get('room') ?? '').toLowerCase();
let match = null;
let send = () => {};
let roomError = null;
let gameKey = null; // which of the match's games the tree shows

function names() {
  if (mode === 'ai') return { [human]: 'You', [opponent(human)]: 'Computer' };
  if (match?.game) return { [match.game.seat]: 'You', [opponent(match.game.seat)]: 'Opponent' };
  return { [P1]: 'Player 1', [P2]: 'Player 2' };
}

const wins = (name) => `${name} ${name === 'You' ? 'win' : 'wins'}`;

// ---------- game flow ----------

function newGame() {
  if (mode === 'ai' && !fixedSide) human = Math.random() < 0.5 ? P1 : P2;
  root = createRoot(createGame(generateGrid(board ?? 'random'), Math.random() < 0.5 ? P1 : P2));
  current = root;
  refresh();
}

/** Whether the user may move in the position on the board. */
function canMove() {
  const { state } = current;
  if (state.result) return false;
  if (mode === 'ai') return state.toMove === human;
  if (mode === 'remote') return atEnd() && match.myTurn;
  return true;
}

function pick(color) {
  if (!root || !canMove() || !legalMoves(current.state).includes(color)) return;
  if (mode === 'remote') {
    match.play(color); // the match reports it back, and followMatch() shows it
    return;
  }
  current.children.length = 0; // a move from an earlier position replaces what followed
  current = play(current, color);
  refresh();
}

function goTo(node) {
  if (!node || node === current) return;
  current = node;
  refresh();
}

/** Where Undo goes: one move back, or back to the user's last turn against the computer. */
function undoTarget() {
  if (mode === 'remote' || !root) return null;
  let n = current.parent;
  while (n && mode === 'ai' && n.state.toMove !== human) n = n.parent;
  return n;
}

function undo() {
  const n = undoTarget();
  if (!n) return;
  n.children.length = 0;
  current = n;
  refresh();
}

/** Re-render, and let the computer move if it is its turn. */
function refresh() {
  stopComputer();
  hoverColor = null;
  render();
  maybeComputerMove();
}

// ---------- the computer ----------

function maybeComputerMove() {
  const node = current;
  if (mode !== 'ai' || node.state.result || node.state.toMove === human || node.children.length) return;
  const job = ++aiJob;
  const started = performance.now();
  ai = { depth: 0 };
  engine.search(searchRequest(node.state, { timeMs: thinkTime, maxDepth }), (info) => {
    if (job !== aiJob) return;
    ai.depth = info.depth;
    renderStatus();
  }).then((r) => {
    if (job !== aiJob || !r) return;
    setTimeout(() => {
      if (job !== aiJob || current !== node) return;
      current = play(node, r.move);
      refresh();
    }, Math.max(0, MIN_AI_DELAY - (performance.now() - started)));
  }, showError);
}

function stopComputer() {
  if (!ai) return;
  aiJob++;
  ai = null;
  engine.cancel();
}

function showError(e) {
  console.error(e);
  const banner = $('statusBanner');
  banner.textContent = `Engine error: ${e.message ?? e}`;
  banner.className = 'status-banner over';
}

// ---------- online ----------

function startRemote() {
  const key = `areabot.remote.${room}`;
  $('inviteLink').value = new URL(remoteUrl(room, board), location.href).href;
  let saved = null;
  try {
    saved = JSON.parse(sessionStorage.getItem(key));
  } catch {
    saved = null;
  }
  match = new RemoteMatch({
    board,
    saved,
    send: (msg) => send(msg),
    onChange: () => {
      if (match.game) sessionStorage.setItem(key, JSON.stringify(match.save()));
      followMatch();
    },
  });
  import('../game/room.js').then(({ openRoom }) => openRoom(room, {
    onPeer: (up) => {
      if (up) {
        roomError = null;
        match.peerJoined();
      } else {
        match.peerLeft();
      }
    },
    onMessage: (msg) => match.receive(msg),
    onError: (text) => {
      roomError = text;
      render();
    },
  })).then((conn) => { send = conn.send; }, (e) => {
    roomError = `Could not start the connection: ${e.message}`;
    render();
  });
  render();
}

/** Show the match's game: a new tree for a new game, else its new moves. */
function followMatch() {
  const g = match.game;
  if (!g) {
    render();
    return;
  }
  const key = `${g.mine}:${g.theirs}`;
  if (key !== gameKey) {
    gameKey = key;
    root = createRoot(createGame(g.grid, g.first));
    current = root;
  }
  const follow = atEnd();
  let n = last();
  for (const m of g.moves.slice(n.ply)) n = play(n, m);
  if (follow) current = n;
  refresh();
}

// ---------- rendering ----------

function render() {
  renderRemote();
  renderActions();
  renderStatus();
  renderSeats();
  $('colorPicker').hidden = !root;
  if (!root) {
    $('moveList').replaceChildren(h('div', { class: 'tree-empty' }, 'The game starts when your opponent joins.'));
    return;
  }
  renderScores(current.state, names());
  renderPicker($('colorPicker'), current.state, {
    locked: !canMove(),
    gains: false, // no capture counts while playing (the analysis board shows them)
    onPick: pick,
    onHover: (c) => {
      hoverColor = c;
      draw();
    },
  });
  renderMoves();
  draw();
}

/** This browser's player, if it has one (not on a shared screen). */
function mySeat() {
  if (mode === 'ai') return human;
  return match?.game?.seat ?? null;
}

/** The board turns 180° for Player 2, so your corner is always at the bottom. */
const flipped = () => mySeat() === P2;

const draw = () => view.draw(root && { state: current.state, hover: canMove() ? hoverColor : null, flip: flipped() });

/** Each player's score box beside their corner: the bottom player's (yours) below the board. */
function renderSeats() {
  const bottom = flipped() ? P2 : P1;
  const [below, above] = bottom === P1 ? [$('p1Card'), $('p2Card')] : [$('p2Card'), $('p1Card')];
  $('boardRow').before(above);
  $('boardRow').after(below);
  below.hidden = above.hidden = !root; // online, nobody has a seat until the board is agreed
  $('p1Corner').textContent = bottom === P1 ? 'bottom-left' : 'top-right';
  $('p2Corner').textContent = bottom === P2 ? 'bottom-left' : 'top-right';
}

function renderStatus() {
  const el = $('statusBanner');
  el.className = 'status-banner';
  el.textContent = statusText(el);
}

function statusText(el) {
  if (!root) {
    if (match?.error || roomError) return 'The game could not start.';
    return match?.connected ? 'Connected · agreeing on a board…' : 'Waiting for your opponent to open the link…';
  }
  const { state } = current;
  const nm = names();
  if (state.result) {
    el.classList.add('over');
    const w = state.result.winner;
    return state.result.draw
      ? `Draw, ${state.counts[P1]} – ${state.counts[P2]}`
      : `${wins(nm[w])}, ${state.counts[w]} – ${state.counts[opponent(w)]}`;
  }
  if (!atEnd()) {
    el.classList.add('viewing');
    return `Viewing turn ${turnOf(current) || 0} · ⏭ returns to the game`;
  }
  const opening = current.ply === 0 ? ' · picked at random to start' : '';
  if (mode === 'ai') {
    return state.toMove === human ? `Your move${opening}` : `Computer is thinking…${ai?.depth ? ` depth ${ai.depth}` : ''}`;
  }
  if (mode === 'remote') {
    if (!match.connected) return 'Your opponent is away · waiting for them to come back';
    return match.myTurn ? `Your move${opening}` : `Waiting for your opponent's move${opening}`;
  }
  return `${nm[state.toMove]} to move${opening}`;
}

function moveCell(n) {
  return h('button', {
    type: 'button',
    class: `move-cell${n === current ? ' current' : ''}`,
    dataset: { ply: n.ply },
    title: `${names()[n.player]}: ${COLORS[n.move].name}, +${n.gained} cells`,
  },
  chip(n.move),
  h('span', { class: 'mc-name' }, COLORS[n.move].name),
  h('span', { class: 'mc-gain' }, `+${n.gained}`));
}

function renderMoves() {
  const el = $('moveList');
  const line = lineFrom(root);
  const first = root.state.toMove;
  const nm = names();
  const rows = [h('div', { class: 'tree-head' },
    h('span', {}, ''),
    ...[first, opponent(first)].map((p) => h('span', {}, h('span', { class: `marker marker-p${p}` }), ` ${nm[p]}`)))];
  for (let i = 1; i < line.length; i += 2) {
    rows.push(h('div', { class: 'move-row' },
      h('span', { class: 'turn' }, turnOf(line[i])),
      moveCell(line[i]),
      line[i + 1] ? moveCell(line[i + 1]) : h('span', { class: 'move-cell empty' })));
  }
  if (line.length === 1) rows.push(h('div', { class: 'tree-empty' }, 'No moves yet'));
  const end = line.at(-1).state;
  if (end.result) {
    const what = end.result.draw ? 'Draw' : wins(nm[end.result.winner]);
    rows.push(h('div', { class: 'tree-result' }, `${what}, ${end.counts[P1]} – ${end.counts[P2]}`));
  }
  el.replaceChildren(...rows);
  keepInView(el, atEnd());
}

function renderActions() {
  const over = !!root && !!last().state.result;
  $('undoBtn').hidden = mode === 'remote';
  $('undoBtn').disabled = !undoTarget();
  $('newGameBtn').hidden = mode === 'remote';
  const rematch = $('rematchBtn');
  rematch.hidden = !(mode === 'remote' && over);
  if (!rematch.hidden) {
    rematch.disabled = match.rematch.mine || !match.connected;
    rematch.textContent = match.rematch.mine ? 'Rematch asked…' : match.rematch.theirs ? 'Accept rematch' : 'Rematch';
  }
  // Analysis in another tab, so the game stays open; online, only once it's over.
  const link = $('analyzeLink');
  link.hidden = !root?.children.length || (mode === 'remote' && !over);
  if (!link.hidden) link.href = analysisUrl(root);
  $('firstBtn').disabled = $('prevBtn').disabled = !current?.parent;
  $('nextBtn').disabled = $('lastBtn').disabled = !current?.children.length;
}

function renderRemote() {
  if (mode !== 'remote') return;
  $('remotePanel').hidden = false;
  const on = !!match?.connected;
  $('connDot').className = `conn-dot ${on ? 'on' : ''}`;
  $('connText').textContent = on ? 'Opponent connected' : match?.game ? 'Opponent away' : 'Waiting for your opponent';
  $('inviteBox').hidden = !match || !!match.game;
  const error = match?.error ?? roomError;
  $('remoteError').hidden = !error;
  $('remoteError').textContent = error ?? '';
}

// ---------- wiring ----------

$('modeLabel').textContent = {
  ai: `Against the computer · ${level ? level.name : `${thinkTime / 1000} s a move`}`,
  local: 'Two players, one screen',
  remote: `Online game · room ${room}`,
}[mode];

$('moveList').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-ply]');
  if (btn) goTo(lineFrom(root)[Number(btn.dataset.ply)]);
});
$('undoBtn').addEventListener('click', undo);
$('newGameBtn').addEventListener('click', newGame);
$('rematchBtn').addEventListener('click', () => match.requestRematch());
$('firstBtn').addEventListener('click', () => goTo(root));
$('prevBtn').addEventListener('click', () => goTo(current.parent));
$('nextBtn').addEventListener('click', () => goTo(current.children[0]));
$('lastBtn').addEventListener('click', () => goTo(last()));
$('copyInviteBtn').addEventListener('click', () => {
  const input = $('inviteLink');
  const btn = $('copyInviteBtn');
  input.select();
  navigator.clipboard?.writeText(input.value).then(() => {
    btn.textContent = 'Copied';
    setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
  }, () => {});
});

addEventListener('keydown', (e) => {
  if (typing(e)) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    undo();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey || !root) return;
  const keys = {
    ArrowLeft: () => goTo(current.parent),
    ArrowRight: () => goTo(current.children[0]),
    ArrowUp: () => goTo(root),
    Home: () => goTo(root),
    ArrowDown: () => goTo(last()),
    End: () => goTo(last()),
  };
  if (keys[e.key]) {
    e.preventDefault();
    keys[e.key]();
    return;
  }
  const n = Number(e.key);
  if (n >= 1 && n <= COLORS.length) pick(n - 1);
});

if (mode !== 'remote') newGame();
else if (validRoom(room)) startRemote();
else {
  roomError = 'This link has no valid room code. Start a game from the home page.';
  render();
}
