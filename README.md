# Areabot

A two-player territorial **Flood-It / area-capture** game on a colored grid, with a greedy AI opponent.

## Running

```bash
npm install
npm run dev
```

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

### Play Modes

- **Human (P1) vs AI (P2)**
- **Human vs Human**
- **AI vs AI**

### Rules Not Implemented

- No pass move
- No requirement to capture at least one cell per turn
- No move limit or turn timer for human players

## Project Structure

- `src/engine/` — board state, move generation, and greedy AI
- `src/game/` — UI and game loop
- `index.html` — main app entry point
