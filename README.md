# Areabot

A two-player territorial **Flood-It / area-capture** game on a colored grid, with a search-based AI opponent.

## Running

```bash
pnpm install
pnpm dev
```

The project uses pnpm (pinned in `package.json`'s `packageManager`). The AI is written in Rust (`engine-rs/`) and runs in the browser as WebAssembly. `pnpm dev`, `pnpm build` and `pnpm test` first build it with `pnpm build:wasm` (`scripts/build-wasm.sh`). That needs Rust's `nightly-2026-01-01` toolchain with its `rust-src` component: stable Rust has no multi-threaded WebAssembly standard library (`AREABOT_WASM_TOOLCHAIN` picks another nightly). The AI searches on up to 4 threads when the page is cross-origin isolated. The dev and preview servers send the two headers this needs (`vite.config.ts`). Hosts that can't send headers, such as GitHub Pages, get them from a service worker, [coi-serviceworker](https://github.com/gzuidhof/coi-serviceworker) (`public/coi-serviceworker.js`, MIT). Without either, the AI runs single-threaded.

### Deploying

The game is static files, hosted on GitHub Pages at https://gtm-nayan.github.io/areabot/. Every push to `main` runs `.github/workflows/pages.yml`: it installs pnpm, Node and both Rust toolchains, runs `pnpm test` (which builds the WebAssembly first), builds the pages and deploys `dist/`. The build uses relative paths (`base: './'`), so it works under any subfolder.

- **Threads on GitHub Pages.** On a visitor's first visit, coi-serviceworker registers and reloads the page once; after that the page is cross-origin isolated and the AI uses up to 8 threads. Where service workers are off (Firefox private windows, some locked-down browsers) the AI runs on one thread instead. Online play is unaffected either way: its WebSockets to the Nostr relays don't need the headers.

## Game Rules

### Overview

Two players compete to **own cells** on a grid. On each turn, a player picks a new **active color**, which may expand their territory into adjacent unowned cells of that color. The first player to control a **strict majority** of the board wins.

### Board & Colors

- **Grid size:** 40 × 27 (**1,080 cells**)
- **Colors:** Blue, Yellow, Green, Purple, Red (5 colors total)
- **Adjacency:** Orthogonal only (up, down, left, right — no diagonals)
- **Underlying colors are permanent:** Each cell has a fixed color on the board. Moves change **ownership** and each player's **active color**, not the underlying grid.

### Setup

1. Every cell is assigned a color. By default this is random; an optional **Half + Rotate 180°** mode fills only half the board randomly and mirrors it, producing a symmetric layout.
2. **Player 1** starts at the **bottom-left** corner.
3. **Player 2** starts at the **top-right** corner.
4. Each player's **starting active color** is the underlying color of their corner cell.
5. Corner colors are always forced to differ so both players start with distinct active colors.
6. **Initial territory:** From each corner, the player automatically captures all **connected unowned cells** of their starting color (flood-fill). That blob is their starting territory.
7. **Distinct colors invariant:** Players always have different active colors — at setup and after every move.

### Turns

- Players alternate; **Random player goes first**.
- On your turn, you **choose one color** as your new active color.

#### Valid moves

You may choose any of the 5 colors **except**:

- your own current active color, and
- your opponent's current active color

Because both players always have different active colors, you always have exactly **3 choices**.

#### What a move does

1. Set your **active color** to the chosen color.
2. **Capture** every **unowned** cell that is:
   - **orthogonally adjacent** to any cell you already own, and
   - has underlying color equal to your new active color.
3. Captures **chain**: newly captured cells can trigger further captures of the same color.

#### Moves that capture nothing

These are **still legal**. The UI only disables colors that match either player's current active color.

### Scoring & Display

- **Territory count** = number of cells you own.
- **Owned cells** are drawn in your **current active color** (not the underlying grid color).
- **Unowned cells** show their underlying grid color.
- Ownership markers: white dot (Player 1), black dot (Player 2).

### Win Condition

The first player to own at least **541 cells** wins:

```
TARGET_WIN = floor(1080 / 2) + 1 = 541
```

That is a strict majority (more than 50% of the board).

### Draw Condition

The only draw is a **540–540 split** when all 1,080 cells are owned and neither player reached 541. Because players always have exactly 3 legal color choices, there is no other way to end in a tie.

### Pages and play modes

The app has three pages, in a light theme after Lichess's (warm gray page, white boxes, blue for actions; `src/game/style.css`):

- **Home** (`index.html`): the name in cells of the game's colors, flooding in from the bottom-left (click it to flood again), then one-click tiles to start, after Lichess's quick-pairing grid:
  - **Easy / Normal / Hard** against the computer. The levels cap how far ahead it looks: 1 full turn, 3 full turns, or as deep as 1 s allows (19–21 turns on 4 threads). In the Rust arena, depth 3 beat depth 1 on 38 of 40 board pairs (+114 cells a pair), and a full 1 s search beat depth 3 on 29 of 40 (+48).
  - **Anyone** finds a random opponent online: whoever else is looking at the same time.
  - **Friend** opens an online game with a new room code and a link to send; the friend opens the link, or pastes it or the code into "Join".
  - **Same screen** for two players on one device, and **Analysis** for the analysis board.
  - **Board**, the type of board, applies to every tile and is remembered in `localStorage`.
  - **How to play**: three small animated boards: the ringed cells a color would take, one territory flooding turn after turn, and two territories racing to half.
- **Game** (`play.html`): the board, the scores and the move list. The settings travel in the URL (`?mode=ai&level=normal&board=random`, `?mode=local`, `?mode=remote&room=…`, `?mode=random`; `?time=` instead of `level` gives the full-depth engine that many milliseconds a move). The color buttons don't say how many cells each move would capture (the analysis board does); hovering one still rings the cells it would take. Against the computer you are always Player 1; online, Player 1 is whoever joined first. Who moves first is random every game. Your corner is always at the bottom: for Player 2 in an online game the board is turned 180°, so your top-right corner shows bottom-left. Each player's score box (cells, progress to 541, current color) sits beside their corner: yours below the board, your opponent's above. On one screen, and on the analysis board, Player 1 stays at the bottom. You can step back through the moves (◀ ▶, arrow keys, or click a move). Against the computer or on one screen, **Undo** (Ctrl+Z) takes back the last move (against the computer, back to your last turn), and playing a different move from an earlier position replaces what followed. **Resign** gives up the game (on one screen, for the player to move): online it asks for a second click, elsewhere Undo takes it back. **Analyze ↗** opens the game on the analysis board in a new tab (online, once the game is over).
- **Analysis board** (`analysis.html`): see below. The game's main line is kept in the URL fragment (`#first=…&moves=…&grid=…`), so a reload or a shared link opens the same game.

### Online play

Online games need no server of ours and no account: the two browsers exchange messages through public [Nostr](https://nostr.com/) relays (`src/game/channel.ts`, with `room.ts` for a game and `lobby.ts` for matchmaking on top).

- **How.** Each browser publishes its messages as Nostr events to six public relays and subscribes to the other's there. The events are ephemeral (kinds 20000–29999), which relays pass on and don't keep (though most replay the last few seconds' to whoever subscribes). A hash of the room code names the room, and the room code keys AES-GCM encryption, so relays see only scrambled data. Each event is signed (Schnorr over secp256k1, `@noble/secp256k1`) with a key made for that page load, as Nostr requires.
- **Reliable delivery.** Relays can drop, repeat or reorder events, and every message goes to all six. So each side numbers its messages, resends them until the other side acknowledges them, and delivers what it receives in order and exactly once. A heartbeat every 4 s shows whether the other side is there (after 15 s of silence it counts as away); a reload is a new session, which the other side treats as its opponent leaving and coming back. A session counts only once it has answered this one by name: relays may replay messages of sessions that have ended, and a reloaded page would otherwise take its own earlier session for its opponent.
- **Speed.** In testing, a game connected about 1–2 seconds after both pages opened, a reloaded page reconnected in under a second, and each move reached the other side in about 0.2 seconds.
- **Why not a direct WebRTC link.** That was tried first (with [Trystero](https://github.com/dmotz/trystero)). It failed between two private windows on one computer in some browsers and on some networks: when neither browser offers a local address and the router won't loop traffic back to its own public address, or when a network blocks UDP. Only a TURN relay server, which needs an account, fixes that. Relays reachable over WebSockets work on almost any network, and the extra 0.2 s per move doesn't matter in a turn-based game.
- **The relays.** Picked from 32 public relays tested from here: they passed ephemeral events along in 0.2–0.5 s. Some relays refuse ephemeral events, and any can go down, so the game uses six at once; it needs only one. If none can be reached for 10 s, it shows an error. The list is `RELAYS` in `src/game/channel.ts`.
- **Random opponents.** Everyone who picked **Anyone** announces itself every 2.5 s on one shared channel, the lobby (`src/game/lobby.ts`), saying who it wants to play. Everyone wants whoever has already settled on them, or else the smallest id still free, so the players sort themselves into pairs with nobody in charge. Two that want each other compute the same room code from their keys (ECDH), so nobody else in the lobby can join or read their game, and meet there. If the other never shows up within 20 s, or leaves before the game starts, the search goes on. In testing, two tabs were in a game about 4 s after the second one opened. It only works while someone else is looking too: the page says how many are, and the tab's title changes when a game starts. The dev server uses a lobby of its own.
- **Chat.** Online games have a chat next to the move list (`src/pages/play/chat-log.ts`), sent through the room and so encrypted like the moves. Messages are plain text, up to 300 characters. **Mute** drops the opponent's messages from then on. Each tab keeps the log in `sessionStorage`; there is no moderation and no record anywhere else. Messages that arrive while the tab is hidden are counted in its title.
- **A fair board.** Boards often favor one corner, so neither player gets to pick the board (`src/game/remote.ts`). Each side picks a random number and first sends only its hash, then both reveal. The hash of the two numbers decides the board and who moves first. A side that receives a number not matching its hash shows an error.
- **Seats.** Player 1 is whoever opened the game, or started looking for an opponent, first. Each side says how long it had been waiting when the two met, which works even if their clocks disagree. Reloads and rematches keep the seats. Versions of the site from before this seat players differently, so if one side still has one open, the other shows an error asking both to reload.
- **Checking moves.** Each side replays and checks every move it receives; an illegal or out-of-turn move is refused and shown as an error.
- **Reloads and dropped connections.** Each tab keeps its game in `sessionStorage`. When the two sides reconnect, they exchange the game and the one that is behind catches up. A side that lost its game entirely gets it back from the other.
- **Resigning.** Either side can resign on either turn. A move that crosses the resignation still counts, and wins if it ends the game. If both resign at once, it counts for the one to move, so both sides see the same result.
- **Rematch.** After a game, a new one (new random numbers, new board) starts once both players press Rematch.
- **Limits.** Nothing stops a player from consulting the engine in another tab, or from walking away (the other side then gets a **New opponent** button in random games). Anyone with the link can join the room. The lobby is public: its code is in this source, so anyone could flood it with fake players.

### Analysis board

Modelled on lichess's analysis board:

- **Engine panel.** Switch it on with the toggle or **L**. It searches the position on the board until the time in its settings (⚙: 5 s to no limit) and shows the score, depth and speed. It also shows **every legal move** (all 3) with its own score and expected line. Scoring every move searches each with an open window (`multi_pv` in the Rust engine), which costs about 25% more work to the same depth. "Lines: 1" in ⚙ goes back to finding only the best. Hover over a move in a line to see that position on the board; click it to play the line up to there. **Space** plays the best move. The color buttons show each move's score too.
- **Eval bar** beside the board: P1's winning chances (white, from the bottom) against P2's (black, from the top).
- **Best move on the board.** A dashed outline around what the engine's best move would capture, in place of lichess's arrow. It can be turned off in ⚙.
- **Move tree.** On the analysis board a new move starts a **variation** instead of replacing the game. Variations show inline under the move they branch from, with nested ones in parentheses. Right-click a move, or use the buttons under the list, to make it the main line or delete it. Navigation: ← → one move, ↑/Home the start, ↓/End the end of the line. **New board** (top right) starts over on a fresh board of the chosen type.
- **Analyze game** searches every position of the main line with all 3 moves scored (0.5 s each by default, set in ⚙). Your own analysis counts too: a position you looked at with the engine on, all 3 moves scored (the "Lines: 3" default), for at least that long is analyzed already. So moves get marked as you browse or try them, without pressing the button, and it only searches the positions you haven't looked at. A deeper analysis always replaces a shallower one, whichever came first. What it shows:
  - Every move shows the score after it, and moves that gave away winning chances are marked like lichess: **?!** inaccuracy, **?** mistake, **??** blunder. Each of those gets a comment with the better move's line, which you can click to play.
  - A graph of P1's winning chances over the game, with the marked moves as dots. Click it to go to a move.
  - Per player: accuracy (lichess's per-move formula, averaged) and the number of each kind of mark. Click a count to go to the next such move.
- **Game records.** ⇅ copies the game's main line as a record in the `test-cases/` format, or loads one (pasted or from a file) onto the analysis board.

**Scores.** Scores are in cells from P1's side: "+42" means P1 is ahead by about 42. "#5" / "#−5" is a forced win for P1 / P2 within that many of the winner's turns. "P1✓" / "P2✓" means sealed territory has already decided the game.

The app adds a **15-cell tempo** for the side to move to every unproven score. Every position the engine scores has the same player to move, so its own scores leave out what having the move is worth. That doesn't change the engine's choice of move, but it made the shown score swing by 36 cells on average from one move to the next. 160 self-play games (9,883 positions, 100 ms searches, 15% random moves) put the tempo at 15 cells:

- **Winning chances.** The side to move went on to win 1 / (1 + e^(−(score + 15)/30)) of the time. That curve drives the eval bar, the graph and the move marks.
- **Calibration.** It matches the observed win rate within a few percent across score bands. On held-out games the 15-cell tempo predicted results better than no tempo (log loss 0.255 vs 0.265).

The marks use lichess's thresholds on that scale: a move that loses 0.1 / 0.2 / 0.3 of winning chances (on −1 to 1) is an inaccuracy / mistake / blunder. Near an even position the curve is steep, so 10 cells can be an inaccuracy. Far ahead, the same loss barely matters.

**Stopping searches.** Moving around the board stops the current search without restarting the engine. The page and the engine worker share a counter that the search checks every 1,024 positions. That keeps the helper threads and the engine's table of searched positions alive between positions. Without cross-origin isolation (no shared memory), the page stops a search by restarting the worker instead.

**Building on the moves around it.** The engine scores the positions at the end of a search with the same player to move, and a stored result only helps a search that ends on the same player. Normally that is whoever is to move now, which alternates: so stepping one move forward or back reused nothing, only two moves did. On the analysis board every search ends on Player 1's turn instead (`end_on` in the Rust engine), going one move further when Player 2 is to move. Then each position is part of the search of the one before it. Its scores leave out Player 1's tempo rather than the mover's, so the page converts them (`toOwnTurn` in `score.ts`). Time to each depth on a 67-move game (WebAssembly in Node, 8 threads, all 3 moves scored, mean of 4 positions), after 2.5 s on another move:

| Coming from | Depth 14, before | now | Depth 16, before | now |
|---|---|---|---|---|
| Nothing (new engine) | 190 ms | 194 ms | 440 ms | 535 ms |
| The move before | 192 ms | **65 ms** | 427 ms | **196 ms** |
| The move after | 168 ms | **81 ms** | 443 ms | **262 ms** |
| Two moves before | 51 ms | 50 ms | 183 ms | 186 ms |

Game analysis gains too: at 0.25 s a move it reached depth 14.1 on average instead of 13.4. Going through the game backwards reached 14.2, not enough to give up seeing the marks appear from the start. The game page keeps the normal searches, as the computer's turns are two moves apart anyway. In matches the two play alike: −1.4 ± 4.2 cells per pair on the close board, +2.9 ± 4.0 on random ones.

**A bigger table.** The analysis board's engine keeps 2^24 searched positions (192 MB) instead of the game page's 2^20 (12 MB). Analyzing a position also searches the positions a few moves later, so with a table that big, that work is still there when you move on. With the small one, long or three-line searches overwrite it. Measured in the browser on 4 threads, scoring all 3 moves, after analyzing move 1 and then jumping to move 5:

| Before jumping to move 5 | Move 5 reached depth 18, 12 MB | 192 MB |
|---|---|---|
| Nothing (new engine) | 5.1 s | 2.0 s |
| 3 s at move 1 | 2.0 s | 0.45 s |
| 15 s at move 1 | 3.7 s | 0.46 s (depth 20 at 1.9 s) |

The game page keeps 12 MB: its 1-second, single-line searches reached the same depth either way (average 16.9 vs 17.1 over a game). If the browser can't spare 192 MB (a phone, say), the engine falls back to 12 MB.

### Rules Not Implemented

- No pass move
- No requirement to capture at least one cell per turn
- No move limit or turn timer for human players

## Engine

The AI is an alpha-beta searcher with a territorial evaluation, chosen to fit the game. It is written in Rust (`engine-rs/`) and runs in the app as WebAssembly (see "WebAssembly" below). It started as a JavaScript engine; the Rust engine began as a port of it that searched identically, node for node, and then replaced it. Some results below were measured with the JS engine and its tools (`bench.js`, `arena.js`, `tune.js`); because the two searched identically, they carry over.

- **Region graph.** Captures chain through same-colored cells, and two adjacent same-color components can't exist, so ownership always changes one whole component at a time. The board collapses into a few hundred regions, and a move is "take every unowned region of color *c* that borders my territory": a single step on the graph. Positions are bitsets over regions, so making and unmaking a move takes a handful of word operations.
- **Search.** The game is deterministic, perfect-information and zero-sum, with exactly 3 moves per turn. That suits negamax alpha-beta: iterative deepening, principal variation search (null windows after the first move, root included), a Zobrist-hashed transposition table, and move ordering by the table's best move and then immediate gain. The best move is tried first at 94% of cutoffs.
- **Selective search (late move reductions).** An exhaustive alpha-beta search can't grow by less than √3 ≈ 1.73× per ply with 3 moves, and the engine was already there (2.9× per round). As in Stockfish, going deeper means searching unlikely moves less: moves 2–3 are searched a round shallower (the 3rd two rounds shallower when deep) and re-searched at full depth only if they beat the best so far. ProbCut then cuts a node when a search two rounds shallower already beats the bound by 20 cells. Two game-specific rules keep it accurate. Positions on the expected line (open-window nodes) are never reduced, and neither is the **blocking move**: taking the color the opponent most wants next, this game's main tactic. Reductions are whole rounds, so every position is still scored with the same player to move. Near a proven result the search is exhaustive, to find the fastest win or biggest margin; mate distance pruning and a limit on what a player could still capture trim it without changing results.
- **Multi-threaded search (Lazy SMP + ABDADA).** Several threads search the same position and share one transposition table in shared memory, the way Stockfish does. With only 3 moves and the best one usually first, plain sharing mostly makes the threads repeat each other. So threads also advertise which positions they're currently searching (ABDADA, in Tom Kerrigan's simplified form), and a thread defers a move that another thread is already busy with. Where every move needs searching anyway, that includes the first one, so the threads spread out at once. And every 256 positions a thread checks whether another one has finished a position above it, and if so drops the rest of its work there. Threads can write the same table entry at once without locks: each entry's check key is XORed with its contents, so a torn entry fails the check rather than returning garbage. The app uses up to 8 threads (leaving two cores free if that still leaves four) when the page is cross-origin isolated (the Vite dev and preview servers send the headers) and falls back to a single-threaded build otherwise.
- **Depth counts full turns.** Depth 1 is the position right before your next turn: your move, then the opponent's best reply. Depth 2 is the position right before your turn after that, and so on. Positions are only ever scored with the same player to move, so the score doesn't flatter whoever happened to move last. In the app's WebAssembly build the engine reaches about depth 11–15 in 100 ms and 15–20 in 1 s on 4 threads (one less on one thread), from the opening through the middle game. Depth is measured along the expected line; side lines are searched less deeply.
- **Evaluation** (in cells, for the side to move): current territory difference plus a **Voronoi split** of the unowned regions. Each region counts for whichever player can reach it in fewer region-steps. It's computed in one breadth-first search from both players' territory at once, on region bitsets: each layer grows by OR-ing neighbor rows. A region's neighbors have nearby region numbers, so each row is a narrow window of a few words.
- **Proven results.** A region that only one player can ever reach is already theirs: the opponent can't get adjacent to it. If a player's cells plus such regions reach 541, the game is decided. Once no region is reachable by both players, the final score is exact. Search treats these as wins or losses, and the UI shows "wins (territory sealed)".

Self-play results (the JS arena, 100 ms/move, early in development). Every board is played twice with the engines swapping sides. "Pairs" counts boards where the first engine won both games, where they split, and where the second engine won both.

| Matchup | Boards | Score | Pairs (won both / split / lost both) | Better net margin |
|---|---|---|---|---|
| Search, material-only eval vs greedy | 12 | 92% | 10 / 2 / 0 | — |
| Search, Voronoi eval vs search, material-only eval | 30 | 61% | 6 / 23 / 0 (+1 draw) | 20 of 30 boards, +19 cells/game |
| Voronoi weight 0.5 vs 1.0 | 20 | 53% | 1 / 19 / 0 | 11 of 20, +7 cells/game |

Between two search engines, most boards split: the board favors one side whichever engine plays it. So raw win % mostly measures board luck. The net-margin column sums each engine's margin over both seats of a board, which cancels that bias. The Voronoi evaluation wins on that measure, even though the material-only engine searches about 2 turns deeper in the same time (7.7 vs 5.7). The Voronoi weight makes no clear difference.

### What makes it stronger (measured)

Options named in camelCase below (`nmpDepth`, `rfpMargin`, `aspiration`, `orderBlock`, `proofDepth`, weight fitting) were JS engine options; they went with the JS engine. Rust options are in snake_case.

Games last about 33 rounds. The result is usually proven by around round 21–25, so the game is decided in roughly rounds 8–22. Within 1 s the engine sees 12–13 rounds ahead, so from about round 9 its search reaches the point where the result is proven.

How the game works shapes what pays off:

- **It snowballs.** A turn takes every frontier region of one color, so growth scales with frontier length, and an early lead compounds. The layout near each corner sets the early growth rate, so between two competent engines the board decides most games: nearly every board pair splits.
- **The players interact in three ways only:** racing for contested regions, sealing areas off (which proves them), and blocking a color. In the opening they're far apart and only blocking couples them.
- **The evaluation is 65× the cost of a move** (8 µs vs 0.12 µs), so the number of leaves is everything. That's why cutting the tree pays and per-node tricks don't.
- **Passing is never nearly free.** Every turn grabs territory, so null-move pruning (assume a pass, see if you're still fine) seldom cuts. Only 29% of tries succeed.

| Idea | How it was tested | Result | Kept? |
|---|---|---|---|
| More depth | arena, full-width depth 7 vs 5, 60 boards | +18.2 ± 6.1 cells per board pair (z = 3.0); boards won outright 6–0 | — (what speed buys) |
| **Late move reductions, not at PV nodes, never on the blocking move** | `bench.js` depth 8; arena vs full-width at fixed depth 7 (accuracy) and at equal time | 3.8× fewer nodes, same move 16/16. Accuracy at depth 7: +7.1 ± 4.9 (no loss). Equal time: +11.9 ± 4.3 at 100 ms (z = 2.75), +0.7 ± 4.5 at 250 ms (90 boards) | **yes** |
| Plain late move reductions (every non-first move) | same | 3.5× fewer nodes, but −6.9 ± 5.5 at fixed depth 7: it loses as much as it gains | no |
| **ProbCut** (from 6 plies left: a null-window search 2 rounds shallower against beta + 20 cells; if it holds, cut) | Rust bench to depth 13; Rust arena at equal time, close board (random openings) and 160 random boards | 4.4× faster to depth 13 (10.6 s → 2.4 s; same move 12/16), 1.3× in JS at depth 12. Close board: +17.6 ± 3.9 at 100 ms, +10.0 ± 4.2 at 300 ms. Random boards: −3.0 ± 3.1 at 100 ms, +7.0 ± 3.9 at 300 ms. Never a measured loss; gains grow with think time | **yes** (`probcut`, `probcutMargin`) |
| ProbCut settings | Rust arena, close board, 160 pairs at 100 ms each | Margin 10 cells prunes too much (+4.0, +5.9 vs current). From 6 plies beat from 8 (+7.3 ± 3.5) and from 10 (+4.6 ± 3.4) head to head | 6 plies, 20 cells |
| Deeper reductions: 2nd move by 2 rounds from 9 plies, or 3rd by 3 rounds, or log-scaled (Stockfish's ln depth × ln move) | Rust bench to depth 13; arena | Up to 3.4× faster to depth 13, but with ProbCut −7.3 ± 3.9 at fixed depth 10 and no equal-time gain (+5.0 ± 4.1; 2nd + 3rd: −6.8 ± 5.6) | no (`lmr_deep2_from`, `lmr_deep3_from`, `lmr_log`, Rust only) |
| Late move pruning (skip the 3rd move near the leaves unless it blocks) | Rust bench | 45% *more* nodes: the skipped replies make moves look better, and the fail-highs force re-searches | no (`lmp`, Rust only) |
| **Mate distance pruning** (skip lines that can't end the game sooner than a game end already found) | Rust and JS bench depths 4–14 | Same move and score everywhere, JS and Rust still identical. Acts only once a game end is in reach: depth 14 searches 46.6M → 39.0M positions (11.1 s → 8.5 s), the slowest proof 8.7 s → 6.1 s | **yes** (`mdp`) |
| **Capture limit** (around proven results, skip a position if the player couldn't do well enough even with the other out of the way: a region *j* steps away takes *j* moves to reach, and each move takes one color) | Native bench depths 12 and 14, Chrome; full-width searches with and without; Rust arena, 100 ms, 160 pairs each | Exact: without selective search, same scores everywhere. With it, same move 16/16 and one score estimate changed. 80% of interior nodes at depth 12 were around proven results. Depth 12: 5.4M → 3.3M positions, 1.25× faster; depth 14: 39.0M → 18.4M, 1.85× (Chrome 1.8×), slowest proof 6.1 s → 2.4 s, though one position took twice as long (0.16 s → 0.31 s). No difference in matches: +2.1 ± 2.3 on the close board, −3.1 ± 2.7 on random boards | **yes** (`capture_limit`) |
| Checking for sealed territory at inner nodes too, not only at the leaves | Native bench depth 12 | Exact, but only 1% fewer nodes, and 20–50% slower | no |
| Capping proof searches: reductions also in windows around proven results, or every proven win scored alike | Rust bench depth 14 and 16; Rust arena at equal time, close board and 160 random boards, 100 and 300 ms | Removes the spikes (depth 14: 11.1 s → 3.1 s or 2.0 s; depth 16: over 90 s → 12 s), but loses margin in every test: reductions −9.6 to −12.7 per pair (z ≈ −3), flat wins −25 to −37 (z ≈ −7 to −9). Proofs come no sooner in wall time; with reductions they're found 1–3 turns deeper | no (`lmr_decided`, `flat_proofs`, Rust only) |
| Enhanced transposition cutoffs, internal iterative deepening, two-slot table buckets | Rust bench depth 10; arena | ETC: no change (91% of cutoffs already come from the first move). IID: 9–12% more nodes. Buckets: 2% fewer nodes, +0.8 ± 4.7 at equal time | no (`etc`, `iid`, `tt_buckets`, Rust only) |
| Principal variation search | `bench.js`, identical results | 6% fewer nodes, 8% faster; at the root another 4% | yes |
| Null-move pruning | `bench.js` depth 8 | 23% fewer nodes, but 2 of 16 moves change | no (`nmpDepth` option) |
| Reverse futility pruning | `bench.js` depth 8 | 10–13% fewer nodes, no time saved (extra evaluations) | no (`rfpMargin` option) |
| Aspiration windows | `bench.js` depth 8 | −9% to +29% nodes depending on width | no (`aspiration` option) |
| Ordering by gain + gain denied to the opponent | `bench.js`, full width | first-move cutoffs drop 93.9% → 91–93% | no (`orderBlock` option) |
| Frontier (free cells bordering your territory) for the early game: as move ordering (cells captured + your frontier after the move), and as an evaluation term (frontier difference × 0.25 / 0.5 / 1) | Rust, 12 self-play games: 1 s searches by phase, then depth 15 in rounds 0–11; Rust arena at 100 ms, close board, 160 pairs each | The early game is where the search goes *deepest* (depth 17 in 1 s at rounds 0–3, 10.5–13 at rounds 12–19, where proofs blow up), just with 2.4× slower evaluations (the whole board is empty). Ordering: first-move cutoffs 88.5% → 92.9% and 5–13% fewer nodes, but computing frontiers costs as much time as it saves; −3.3 ± 3.4 in the arena. Evaluation: +1.5 ± 3.3, −5.8 ± 2.8, −14.0 ± 3.7: the territory count already values the frontier, and more weight makes it spread thin | no (removed) |
| Flat adjacency + owned-region marks in the evaluation | `bench.js`, identical results | 12% faster | yes |
| Checking for proven results at inner nodes | `bench.js` | <1% fewer nodes, 30% slower | no (`proofDepth` option) |
| Caching evaluations by territory | count of repeated leaf positions | 0–6% repeats | no |
| Weights fitted to game outcomes (logistic) | `tune.js` prediction, then arena | log loss 0.338 → 0.328; arena 46–47% in wins, +5 cells/game | no |
| Greedy playout as the evaluation | prediction of the winner | 83.7% vs 86.5% for Voronoi | no |

The current evaluation predicts the eventual winner of undecided self-play positions 86.5% of the time. No linear re-weighting of its parts, extra feature (frontier size, best capture, side to move) or playout beat it by a meaningful margin. Search depth is the lever that still pays. Late move reductions bought about 4 rounds at 1 s, but at longer think times the measured gain shrinks toward zero.

Not tried yet: an incremental evaluation (the NNUE idea). A capture shifts distances across a whole wedge of regions behind it, and losing regions lengthens the opponent's paths, which is the expensive direction to update, so the likely gain is 1.5–2× for a lot of complexity.

#### Parallel search

Measured with the JS engine, whose design the Rust engine took over (see "Multi-threaded search" under the Rust engine for its numbers). Wall-clock time to depth 10 on the `bench.js` positions (10-core Mac: 4 performance + 6 efficiency cores):

| Threads | Plain Lazy SMP (shared table) | + ABDADA, depths staggered | + ABDADA, same depth (default) |
|---|---|---|---|
| 1 | 3.83–3.90 s | | |
| 2 | 4.28 s | 2.54 s | 2.47 s |
| 4 | 3.30 s | 2.02–2.14 s | **1.80 s (2.15×)** |
| 6 | | | 2.07–2.25 s |
| 8 | 3.07 s | 2.04 s | 2.11–2.33 s |

- **Plain Lazy SMP barely helps here.** In a 3-move tree with good ordering, every thread walks the same main line.
- **ABDADA splits the sibling moves between threads, roughly doubling the gain.**
- **Staggering helper depths (Stockfish's former skip tables) hurts once ABDADA is on.** ABDADA's sibling splitting already gives the threads different work.
- **Past 4 threads it gets slower:** the extra threads land on efficiency cores.
- **The shared memory itself costs nothing:** one thread on a `SharedArrayBuffer` table runs as fast as on a plain one.

What the speedup buys:

| Test | 1 thread | 4 threads |
|---|---|---|
| Depth reached in 1 s (6 positions) | 12–13 | 13–14 (+1 to +2) |
| Search speed | ~255k nodes/s | ~1,040k nodes/s (most of it overlapping work) |
| Avg depth in 100 ms arena games | 7.1 | 7.6 |
| Match at 100 ms/move, 60 boards with sides swapped | | net **−2.9 ± 4.5** cells per board pair: no measurable difference (58 of 60 boards split 1–1) |

At 100 ms per move, the cost of waking the helper threads eats most of the gain (+0.5 rounds). At 1 s and above, it's worth a full round or more. Extra depth this deep has stopped deciding games, though (see the late-move-reduction results above), so expect deeper analysis rather than more wins.

#### Rust engine

`engine-rs/` began as a port of the JS engine to Rust, with the same region numbering, hash keys and transposition table, so a fixed-depth single-threaded search visited exactly the same positions and returned the same move and score. That was checked on the 16 bench positions at depths 8–14 after every change, until the JS engine was replaced. It left out the JS experiments that were off by default. It can also search on several threads (see "Multi-threaded search" below).

Time on the 16 bench positions (`test-cases/bench-positions.txt`; Node 22 vs native, Apple Silicon), while both engines existed. Every change below keeps the search identical, node for node:

| Version | JS, depth 8 | Rust, depth 8 | Rust, depth 10 |
|---|---|---|---|
| Straight port | 0.75 s | 0.48 s | 2.41 s |
| Branch-free BFS and tally | 0.65 s | 0.36 s | 1.77 s |
| One-pass bitset evaluation + the rest below | **0.36 s** | **0.12 s** | **0.59 s** |

Rust is now 3× faster than JS, at about 2 million positions a second. JS is 2× faster than it was, about 540k positions a second in a 1 s search.

- **One search instead of two.** The evaluation ran one breadth-first search per player, then compared distances. It now runs one search from both sides at once and labels each region by who arrives first, or both. That gives the same answer.
- **Bitsets with narrow windows.** Each search layer grows by OR-ing the neighbor rows of its regions. Rows are mostly zeros: regions are numbered in reading order, so a region's neighbors have nearby numbers. Each row is therefore stored as a 4-word window (6 words in JS's 32-bit words) instead of the full row of about 11 words (21 in JS).
- **The "only one player can reach it" check runs only when it could matter.** A proven win needs a player's cells plus the regions they reach first to total 541 or more. When that happens, the check floods from the contact line and stops as soon as the other player can reach more than the leader's margin.
- **Move ordering counts all five colors' gains in one pass.** In Rust they're summed in one 64-bit integer, 12 bits per color.
- **The blocking move is worked out only when a reduction needs it.** That never happens at the shallowest, most numerous nodes.
- **Branch-free inner loops.** Whether a region has been reached yet is unpredictable, so the old branch was often mispredicted.
- **No effect:** compiling for the exact CPU (`target-cpu=native`), and merging two masks in the bitset search.
- **What it buys:** Rust's 3× over JS is worth about a round of depth at the same thinking time. The parallel-search numbers above were measured before these speedups.

`cargo test` (in `engine-rs/`) checks the one-pass evaluation against the original two-search version, on every position of random games played to the end.

**Profile** (macOS `sample` on the depth-14 bench, turned into a flamegraph by `engine-rs/scripts/flamegraph.mjs`; `cargo flamegraph` needs root on macOS). Self time before the changes below: 45% OR-ing neighbor rows in the evaluation's search (`spread`), 17.5% its layer bookkeeping (`analyze`), 17% `make_move`, 8% `gains` (move ordering), 4% the proven-win flood. The evaluation is 62% in all.

What that led to (depth-14 bench, 46.6 million positions, identical node for node to JS; the machine's timings vary by about 4% between runs):

| Change | Depth 14 | Kept? |
|---|---|---|
| Before | 14.1–14.4 s | |
| **Neighbor windows aligned to each region's own word.** All 64 regions in a word share one 4-word window (two words before to one after: 98.6% of rows fit; the rest take a slow path). Their rows are OR-ed in two NEON registers, and memory is written once per word instead of a read-modify-write per region, which also avoids store-to-load forwarding stalls on overlapping windows. Per-region tables are a fixed 2048 long, so the hot loops have no bounds checks | 12.0–12.3 s | **yes** |
| **Skip empty words in each layer.** An evaluation is only 5.4 layers, with 6 of 11 words active per layer and 192 regions visited, so the fixed per-word work was as costly as the regions themselves | 10.9–11.1 s | **yes** |
| Counting the flood's cells before taking its next step | 11.7–12.0 s | no: the flood rarely stops at once, so it walked the bits twice |
| Keeping the gain sums up to date in `make_move` instead of rescanning the frontier | 5% slower, alternating runs | no: every node pays the upkeep, only interior nodes read it |

The inner loop is now 13 instructions per region, bounded by the `x &= x - 1` bit-clear chain (about 2 cycles a region on Apple M5). Splitting a word into two interleaved chains would add instructions for at most ~5%. The remaining time is the evaluation visiting each free region once, which only an algorithmic change (an incremental evaluation) would cut.

```bash
# Profile: build with symbols and the hot functions out of line, sample it, draw the flamegraph
CARGO_PROFILE_RELEASE_DEBUG=true cargo build --release --features profile --target-dir engine-rs/target/prof --manifest-path engine-rs/Cargo.toml
engine-rs/target/prof/release/bench test-cases/bench-positions.txt --depth 14 --stats & sleep 1; sample $! 10 1 -f trace.txt
node engine-rs/scripts/flamegraph.mjs trace.txt flamegraph.svg
```

With `--features profile`, `--stats` also prints evaluation search counts (layers, active words, regions visited).

**Multi-threaded search** (`ParallelEngine`, the JS design ported): every thread searches the same position at the same depths. They share the transposition table, lock-free: relaxed atomics, with the key stored XOR-ed with the entry so a torn read fails the check. They also share an ABDADA "currently searching" table, so a thread defers a sibling move another thread is busy with. The main thread's end raises a stop flag, and the deepest completed result among the threads is used. One thread is exactly the plain engine: same nodes, still identical to JS. `cargo test` checks that, that 4-thread games play legal moves and stop on time, and that 4 threads find the same proven wins and losses as one.

| Test (10-core M5: 4 performance + 6 efficiency cores) | 1 thread | 2 | 4 | 8 |
|---|---|---|---|---|
| Bench depth 12, 16 positions | 1.33 s | 1.24 s | **0.70 s (1.9×)** | |
| Depth 14, the 8 positions with no forced result | 1.48 s | 0.90 s (1.65×) | ~0.65 s (2.0×) | 0.70 s (2.1×) |
| Depth reached in 2 s, summed over those 8 | 138 | | 144 | 143 |
| One minute on the close board's opening | depth 24 | | depth 25 (24 at 1.6× the speed) | |

- **Proofs make fixed-depth timings erratic.** Once a win is proven, the search drops reductions and ProbCut to find the fastest win or the biggest margin. That full-width search can take seconds (9 s for one position at depth 14 on one thread, 6 s with mate distance pruning, 2.4 s with the capture limit too), and which runs hit one is chance with several threads. Before the capture limit, a whole depth-14 bench took anywhere from 1.1 s to 26 s. Capping it removes the spikes but costs 10–37 cells per pair at equal time (see "What makes it stronger"), so it stays: in timed play the time limit already caps it.
- **Splitting the work better.** The table above is from before this. Threads used to always search the first move of every position together, and to finish work that another thread had already made pointless. Now they do neither. Time to depth 16, geometric mean over 6 early and middle-game positions:

  | Threads | 2 | 4 | 6 | 8 | 10 |
  |---|---|---|---|---|---|
  | Before, native | 1.67× | 1.97× | 1.81× | 2.08× | 2.10× |
  | Now, native | 1.71× | 2.21× | 2.29× | **2.72×** | 2.46× |
  | Before, Chrome (depth 15) | | 1.96× | 1.94× | 1.96× | 2.00× |
  | Now, Chrome (depth 15) | | 2.15× | 2.39× | **2.59×** | 2.25× |

  Play is as accurate: 8 threads vs 1, both at depth 9, −1.4 ± 3.7 cells per pair. What limits it now is selective search, not the splitting: without reductions and ProbCut, 4 threads search only 1.1× the positions of one and 8 threads are 3.9× as fast. With them, small differences in timing send each run down a different tree.
- **Thread ideas that didn't help.** MTD(f) (null windows only, so there is no main line to wait for) was 1.5× faster on one thread and 3× on four, but only because it reduces moves on the main line: −30 ± 4 cells per pair at equal depth, −20 ± 3 with the leading line protected. No measurable gain: looking up a position again between its moves, posting better main-line scores for the other threads to pick up, or sharing work closer to or further from the leaves. Letting some helpers work a depth ahead was slower.
- **Strength at 100 ms per move:** 4 threads vs 1 (before that change) on the close board, 160 pairs, **−1.3 ± 3.0** cells per pair: no difference, for +0.45 rounds of depth. Same as in JS: at short think times the gain is too small to show. It pays on long searches.

```bash
cargo run --release --manifest-path engine-rs/Cargo.toml --bin bench -- test-cases/bench-positions.txt --depth 12 --threads 4
pnpm arena threads=4 - --board test-cases/close-p2-first.json --pairs 160 --time 100
```

Given a full minute (`--time 60000 --all-time`), the Rust engine reaches these depths (full turns):

| Position | Before ProbCut, 12 MB table (as JS) | Before ProbCut, 192 MB table (`--tt-bits 24`) | ProbCut and the profiling speedups, 1 thread | Same, 4 threads |
|---|---|---|---|---|
| `close-p2-first.json` opening, P2 to move | depth 20, P1 +61 | depth 22, P1 +42 | **depth 24** (at 53.7 s), P1 +37 | **depth 25**; depth 24 at 32.9 s |
| Middle game (bench board 1, round 10) | depth 17, P2 +180 | depth 17, P2 +191 | depth 17 (at 18.5 s), P2 +183 | depth 17 (at 14.8 s), P2 +187 |
| Later (bench board 1, round 15) | P2 wins in 14 turns, proven at depth 14 in 19 s | proven at depth 15 in 26 s | — | — |

A minute is about 100–190 million positions, far more than the 1-million-entry table holds. A bigger table gained two depths on the opening, though not in the middle game.

The Rust arena (`engine-rs/src/bin/arena.rs`, `pnpm arena`) plays two option sets against each other, 8 games at a time, each opening twice with sides swapped, and reports net margin per pair ± SE. 160 pairs at 100 ms take 2 minutes. On the close board one more round of depth is worth +11 to +16 cells per pair at depths 8–11 (z = 3.1–4.7, 80 pairs each), so changes that buy depth without losing accuracy show up.

#### WebAssembly (what the app runs)

`scripts/build-wasm.sh` compiles `engine-rs` to two modules in `src/engine/`: `areabot.wasm`, with shared memory and atomics for threads, and `areabot-single.wasm` for pages without shared memory. `src/engine/wasm-engine.ts` drives them, in the browser's engine worker and in Node alike. A small interface in `engine-rs/src/wasm.rs` passes plain numbers and addresses: the board, the position and a result block.

- **Threads are workers.** Rust can't start threads in WebAssembly, so JS starts the helper workers (`helper-*.ts`). Each runs its own instance of the module over the one shared memory, with its own stack and thread-local storage carved out of it. They share the transposition table and stop flag exactly as native threads do.
- **The clock comes from the host.** Rust's standard clock doesn't exist in WebAssembly, so search deadlines use `performance.now()`.
- **Same search as native.** At fixed depth the WebAssembly build visits exactly the same positions and returns the same move and score as the native engine. Checked on the 16 bench positions at depths 8 and 12 for both builds; `pnpm test` checks the two builds against each other.
- **Node understates it.** On ARM, Node 26 (V8 14.6) runs "count trailing zeros" in WebAssembly as a call to a C function, and the engine's inner loops do that for every region. Chrome 156 and 159 don't. The bench positions to depth 10 on one thread, on an Apple M5: 1.0 s in Node, 0.71 s in Chrome, 0.59 s native. So compare WebAssembly builds in a browser: avoiding that instruction made Node 1.35× faster and Chrome 2% slower. In Chrome, compiler flags (inlining, relaxed SIMD) and explicit SIMD changed nothing, and clearing the evaluation's bitsets without `memory.fill` gained 5%, not enough for the unsafe code it takes.

Measured in Node, before the capture limit:

| The 16 bench positions | WebAssembly | Native | Old JS engine |
|---|---|---|---|
| Depth 14, 1 thread | 14.3–14.6 s (60% of native) | 8.5 s | 32.1 s |
| Depth 12, 1 thread | 2.4 s | 1.4–1.5 s | |
| Depth 12, 2 threads | 1.7 s | | |
| Depth 12, 4 threads | 1.1 s (2.2× one thread) | 0.6 s | |

On 4 threads the app's AI reached depth 19–21 within its 1 s in the opening. Multi-threaded fixed-depth runs to depth 14 are erratic, as natively, because of proof searches.

### Command line

The engine is tested from the command line: the native Rust tools for speed and matches, and the WebAssembly build for what the app runs.

```bash
pnpm test                                 # type checks, JS tests (rules, WebAssembly engine, online play) and cargo test
pnpm test:flaky                           # the online-play tests, including those that can fail on a busy machine
pnpm arena probcut=0 - --board test-cases/close-p2-first.json --pairs 160 --time 100   # engine vs engine (native)
node scripts/analyze.ts test-cases/close-off.json --ply 20 --time 1000   # search one position (WebAssembly)
pnpm bench --depth 12 --threads 4         # WebAssembly benchmark on the bench positions (--tt-bits 24: 192 MB table)
# Native benchmark, same output format as pnpm bench, so the two can be diffed
cargo run --release --manifest-path engine-rs/Cargo.toml --bin bench -- test-cases/bench-positions.txt --depth 8
# Native, timed, printing each depth: a game record or the bench positions (--pos K for one)
cargo run --release --manifest-path engine-rs/Cargo.toml --bin bench -- test-cases/close-p2-first.json --time 60000 --all-time
```

Tests that depend on real time passing, and so can fail by chance on a busy machine, are written with `flaky(…)` (`src/game/fake-relays.ts`) instead of `it(…)`. `pnpm test` skips them, and so does the deploy workflow. Run them after changing the matchmaking.

Rust bench and arena options (`--opts` / player specs): any field of `Options` in `engine-rs/src/lib.rs`, e.g. `probcut=0`, `probcut_margin=30`, `tt_bits=24`, `voronoi_weight=0` (material only). An arena player may also set its own `depth=D`, `time=MS` or `threads=T`; `-` is the default engine. `--boards FILE` takes one grid per line instead of `--board` (`test-cases/random-boards.txt` has 160), and `--stats` on the bench prints where cutoffs happen.

A random board can favor one corner, so the arena plays every board twice with the engines swapping sides: each engine plays it once as P1 (who moves first) and once as P2. It reports each board pair as won both, split, or lost both. A split means the board or the side decided that pair, not the engines. Between two decent engines nearly every pair splits, so raw win % can't tell them apart. The arena therefore also reports the mean net margin per board pair with its standard error and z-score (|z| > 2 is roughly significant), and how many pairs each engine did better on. Expect to need about 60 boards to see a real difference. `--depth N` (full turns) without `--time` runs fixed-depth, deterministic searches.

`--board FILE` plays every game on one board, a record with its first mover (`first`). Each pair starts from a different random opening of `--opening N` plies (default 6), with seats swapped as usual. `test-cases/close-p2-first.json` is a board that is close when P2 moves first; it was read from a screenshot. On it, the engine playing itself still wins as P1, but by 35–80 cells instead of about 170 when P1 moves first. It separates engines about twice as well as random boards, so a quarter of the games give the same confidence:

| Test (fixed depth, seats swapped) | On the close board, random openings | On random boards |
|---|---|---|
| depth 5 vs 3, 30 pairs | +57.7 ± 8.1 per pair (z = 7.2), won both 8–0 | +30.3 ± 8.3 (z = 3.7), won both 4–0 |
| depth 5 vs 4, 40 pairs | +39.5 ± 5.3 per pair (z = 7.5), won both 8–0 | +23.3 ± 6.7 (z = 3.5), won both 3–1 |

The table was measured with the JS arena. The same test with the Rust arena:

```bash
pnpm arena depth=5 depth=4 --board test-cases/close-p2-first.json --pairs 40
```

It is still one board, so confirm a change that helps there on random boards before keeping it.

`analyze.ts` replays a game record (`{ grid, moves }`, like `test-cases/*.json`), working out who moved first from which moves are legal unless `--first` is given. It prints each search depth with its score, node count and expected line. Without a record, it analyzes a random opening (`--seed`). It runs the WebAssembly build, as the app does.

## Project Structure

The pages are written in TypeScript with [Solid 2](https://www.solidjs.com/). TypeScript only checks types (`pnpm typecheck`, also part of `pnpm test` and `pnpm build`): Vite and Node strip them, so imports name the `.ts` file itself and the scripts run without a build step. Game and engine state lives in plain classes, in `live()` values (`src/components/live.ts`) that components follow and other code reads like any variable.

- `src/engine/board.ts` — rules: board setup, legal moves, captures, win/draw. Boards can be any size (the home page's demos play on small ones); the engine only takes the full one
- `engine-rs/` — the engine, in Rust: region graph, evaluation, alpha-beta search, multi-threaded search (`src/lib.rs`), the WebAssembly interface (`src/wasm.rs`), the native benchmark and arena (`src/bin/`), and a flamegraph script for macOS `sample` output (`scripts/flamegraph.mjs`); `cargo test` for its unit tests
- `scripts/build-wasm.sh` — builds `engine-rs` into `src/engine/areabot.wasm` (threads) and `areabot-single.wasm` (not checked in)
- `public/coi-serviceworker.js` — coi-serviceworker 0.1.7 (MIT, license beside it), copied as published: makes pages cross-origin isolated on hosts that can't send the headers
- `.github/workflows/pages.yml` — tests, builds and deploys to GitHub Pages on every push to `main`
- `src/engine/wasm-engine.ts` — runs the WebAssembly engine, starting helper threads for multi-threaded search
- `src/engine/worker.ts`, `src/engine/search-server.ts` — the app's engine worker: one search at a time, skipping or stopping the ones the page no longer wants (`worker-node.ts` runs it in Node for tests)
- `src/engine/engine-client.ts` — the page's side of the engine worker: start and cancel searches
- `src/engine/helper-*.ts`, `src/engine/spawn-node.ts` — helper threads for browsers (Web Workers) and Node (`worker_threads`); `worker-handle.ts` gives both kinds of worker one interface
- `src/engine/rng.ts` — seeded random numbers for tests and scripts
- `src/engine/score.ts` — scores: descriptions ("P1 +40", "#3"), the tempo, winning chances, move judgements
- `src/game/tree.ts` — the move tree (main line and variations) and game records
- `src/game/remote.ts` — online games: agreeing on a fair board, checking moves, reconnecting, rematches (no DOM or networking; tested in `remote.test.ts`)
- `src/game/room.ts`, `lobby.ts`, `channel.ts` — the connection for online games: ordered messages between two players, matchmaking, and the encrypted Nostr channel under both (tested against the relays in `fake-relays.ts`)
- `src/game/board-view.ts`, `dom.ts` — drawing the board on a canvas; small DOM and text helpers
- `src/game/engine.ts`, `links.ts` — the engine worker for the pages; links between pages and room codes
- `src/game/style.css` — styles for all pages
- `index.html`, `play.html`, `analysis.html` — the three pages. Each is an empty shell that loads `src/pages/<page>.tsx`, which renders the components in `src/pages/<page>/`
- `src/components/` — components the pages share: the board, score cards, color buttons, the move list, move navigation, keyboard shortcuts
- `src/pages/home/` — the logo, the tiles and their options, and the how-to-play demos
- `src/pages/play/` — the game page. `game.ts` is what every kind of game shares; `local-game.ts`, `computer-game.ts` and `online-game.ts` add their own rules, and the components show whichever one is running
- `src/pages/analysis/` — the analysis board. `session.ts` holds the game and runs the engine; `verdicts.ts` turns its analyses into scores and move marks; the components show them
- `scripts/analyze.ts` — run the engine on one position from the command line
- `scripts/bench-wasm.ts` — WebAssembly benchmark (`pnpm bench`), same output as the native one
- `test-cases/` — game records, the 16 bench positions and 160 random boards for the arena
