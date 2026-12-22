// The game page: against the computer, two players on one screen, or online
// (remote.js, over room.js) against a friend or a random opponent (lobby.js).

import { P1, P2, COLORS, opponent, generateGrid, createGame, legalMoves } from '../engine/board.js';
import { createRoot, play, lineFrom, turnOf } from '../game/tree.js';
import { $, h, chip, keepInView, typing } from '../game/dom.js';
import { BoardView } from '../game/board-view.js';
import { renderScores, renderPicker } from '../game/panels.js';
import { createEngine, searchRequest } from '../game/engine.js';
import { analysisUrl, boardParam, randomUrl, remoteUrl, validRoom } from '../game/links.js';
import { RemoteMatch } from '../game/remote.js';
import { Chat } from '../game/chat.js';

const params = new URLSearchParams(location.search);
const random = params.get('mode') === 'random'; // online, against whoever else is looking
const mode = random ? 'remote' : ['ai', 'local', 'remote'].includes(params.get('mode')) ? params.get('mode') : 'local';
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
let room = (params.get('room') ?? '').toLowerCase();
let match = null;
let conn = null; // the open room
let connection = 0; // counts rooms and lobbies, so that a late callback of an earlier one is ignored
let lobby = null; // while looking for a random opponent
let looking = 0; // how many others are
let roomError = null;
const send = (msg) => conn?.send(msg);
const chat = mode === 'remote' ? new Chat({ send, onUnread: () => renderTitle() }) : null;
const pageTitle = document.title;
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
  const id = ++connection;
  const live = () => id === connection;
  match = new RemoteMatch({
    board,
    saved,
    send,
    onChange: () => {
      if (!live()) return;
      if (match.game) {
        sessionStorage.setItem(key, JSON.stringify(match.save()));
        // A reload should come back to this game, not look for another.
        if (random) history.replaceState(null, '', randomUrl(board, room));
      }
      followMatch();
    },
  });
  chat.open(room);
  import('../game/room.js').then(({ openRoom }) => openRoom(room, {
    onPeer: (up) => {
      if (!live()) return;
      if (up) {
        roomError = null;
        lobby?.close(); // the two have met
        lobby = null;
        match.peerJoined();
      } else if (random && !match.game) {
        findOpponent(); // gone before the game began
      } else {
        match.peerLeft();
      }
    },
    onMessage: (msg) => {
      if (!live()) return;
      if (msg?.t === 'chat') chat.receive(msg);
      else match.receive(msg);
    },
    onError: (text) => {
      if (live()) showRoomError(text);
    },
  })).then((c) => {
    if (live()) conn = c;
    else c.close();
  }, connectFailed);
  render();
}

function showRoomError(text) {
  roomError = text;
  render();
}

const connectFailed = (e) => showRoomError(`Could not start the connection: ${e.message}`);

/** Leave the current room, if any, before a game has started in it. */
function leaveRoom() {
  connection++;
  conn?.close();
  conn = null;
  match = null;
  room = '';
}

/** Look for a random opponent; once found, the two meet in a room of their own. */
function findOpponent() {
  leaveRoom();
  lobby?.close();
  lobby = null;
  looking = 0;
  render();
  import('../game/lobby.js').then(({ openLobby }) => openLobby({
    onMatch: (code) => {
      room = code;
      startRemote();
    },
    onLost: () => {
      leaveRoom();
      render();
    },
    onCount: (n) => {
      looking = n;
      roomError = null;
      render();
    },
    onError: showRoomError,
  }, { lobby: import.meta.env.DEV ? 'dev' : 'v1' })).then((l) => { lobby = l; }, connectFailed);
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
    $('moveList').replaceChildren(h('div', { class: 'tree-empty' }, random
      ? 'The game starts as soon as someone else is looking too.'
      : 'The game starts when your opponent joins.'));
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
  renderTitle();
}

/** Online, the tab's title says when there is something to come back for. */
function renderTitle() {
  if (mode !== 'remote') return;
  const what = !root ? (random ? 'Looking for an opponent…' : 'Waiting for your opponent…')
    : last().state.result ? 'Game over'
      : match?.myTurn ? '● Your move' : "Opponent's move";
  document.title = `${chat.unread ? `(${chat.unread}) ` : ''}${what} · ${pageTitle}`;
}

function statusText(el) {
  if (!root) {
    if (match?.error || roomError) return 'The game could not start.';
    if (match?.connected) return 'Connected · agreeing on a board…';
    if (random) return match ? 'Found an opponent · connecting…' : 'Looking for an opponent…';
    return 'Waiting for your opponent to open the link…';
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
  $('nextOpponentLink').hidden = !(random && root && (over || !match.connected));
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
  $('connText').textContent = on ? 'Opponent connected'
    : match?.game ? 'Opponent away'
      : !random ? 'Waiting for your opponent'
        : match ? 'Connecting to your opponent'
          : looking ? `${looking} other${looking === 1 ? '' : 's'} looking right now` : 'Nobody else is looking right now';
  $('inviteBox').hidden = random || !match || !!match.game;
  $('searchBox').hidden = !random || !!match;
  $('chatPanel').hidden = !on && !match?.game;
  chat.setConnected(on);
  const error = match?.error ?? roomError;
  $('remoteError').hidden = !error;
  $('remoteError').textContent = error ?? '';
}

// ---------- wiring ----------

$('modeLabel').textContent = {
  ai: `Against the computer · ${level ? level.name : `${thinkTime / 1000} s a move`}`,
  local: 'Two players, one screen',
  remote: random ? 'Online game · random opponent' : `Online game · room ${room}`,
}[mode];
$('nextOpponentLink').href = randomUrl(board);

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
else if (validRoom(room)) startRemote(); // with a random opponent too: a reload mid-game
else if (random) findOpponent();
else {
  roomError = 'This link has no valid room code. Start a game from the home page.';
  render();
}
