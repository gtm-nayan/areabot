//! Areabot search engine: the region graph, the Voronoi evaluation with
//! proven results, and iterative-deepening negamax with a transposition
//! table, principal variation search, late move reductions with the
//! blocking-move rule, ProbCut and mate distance pruning.
//!
//! It began as a port of the app's former JS engine and searched
//! identically to it, node for node. The app now runs this crate as
//! WebAssembly (`src/wasm.rs`, built by `scripts/build-wasm.sh`); the
//! native build is for the benchmark and arena (`src/bin/`).
//!
//! `ParallelEngine` searches on several native threads (Lazy SMP + ABDADA):
//! every thread searches the same position and they share the transposition
//! table, lock-free. In WebAssembly the threads are workers started from JS
//! (`src/engine/wasm-engine.js`), with the same sharing.

use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU32, Ordering::Relaxed};
use std::sync::Arc;

#[cfg(target_arch = "wasm32")]
mod wasm;

/// Milliseconds on a monotonic clock: std's `Instant` natively, the host's
/// `performance.now()` in WebAssembly, where std has no clock.
#[cfg(not(target_arch = "wasm32"))]
fn now_ms() -> f64 {
    static START: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
    START.get_or_init(std::time::Instant::now).elapsed().as_secs_f64() * 1000.0
}

#[cfg(target_arch = "wasm32")]
fn now_ms() -> f64 {
    wasm::now_ms()
}

/// Whether the host asked to stop the running search (WebAssembly: the page
/// moved on). Checked with the clock, every 1024 nodes.
#[cfg(not(target_arch = "wasm32"))]
#[inline(always)]
fn host_cancelled() -> bool {
    false
}

#[cfg(target_arch = "wasm32")]
fn host_cancelled() -> bool {
    wasm::cancelled()
}

pub const WIDTH: usize = 40;
pub const HEIGHT: usize = 27;
pub const CELLS: usize = WIDTH * HEIGHT; // 1080
pub const TARGET_WIN: i32 = (CELLS / 2 + 1) as i32; // 541
pub const NUM_COLORS: usize = 5;
pub const P1: usize = 1;
pub const P2: usize = 2;
pub const COLOR_LETTERS: &[u8; NUM_COLORS] = b"BYGPR";
pub const COLOR_NAMES: [&str; NUM_COLORS] = ["Blue", "Yellow", "Green", "Purple", "Red"];

pub const MATE: i32 = 1_000_000; // actual game end, adjusted by ply
const MATE_BOUND: i32 = MATE - 10_000;
pub const KNOWN: i32 = 500_000; // result proven by territory separation
const KNOWN_BOUND: i32 = KNOWN - 10_000;
const INF: i32 = 2_000_000;
const MAX_PLY: i32 = 128;
/// 64-bit words in a region bitset, for the most regions a board can have.
const MAXW: usize = CELLS.div_ceil(64);
/// Bitsets carry 3 spare words, so a 4-word adjacency window (see
/// `Engine::win`) starting at any real word stays in bounds.
const BW: usize = MAXW + 3;
type Bits = [u64; BW];
/// Per-region tables are this long (a power of two above MAXW * 64), so
/// indexing them with `r & RMASK` needs no bounds check in the hot loops.
const MAXR: usize = 2048;
const RMASK: usize = MAXR - 1;
/// Word where the adjacency window of the regions in word i starts. All 64
/// regions of a word share it, so their rows can be OR-ed in registers.
#[inline(always)]
fn win_base(i: usize) -> usize {
    i.saturating_sub(2)
}
/// Bits per color in a packed gain sum (see `Engine::gains`): 1080 < 2^12.
const GAIN_BITS: usize = 12;
const GAIN_MASK: u64 = (1 << GAIN_BITS) - 1;
const EXACT: i32 = 0;
const LOWER: i32 = 1;
const UPPER: i32 = 2;

fn to_tt(v: i32, ply: i32) -> i32 {
    if v >= MATE_BOUND {
        v + ply
    } else if v <= -MATE_BOUND {
        v - ply
    } else {
        v
    }
}

fn from_tt(v: i32, ply: i32) -> i32 {
    if v >= MATE_BOUND {
        v - ply
    } else if v <= -MATE_BOUND {
        v + ply
    } else {
        v
    }
}

/// The value a table entry gives a search of `depth` plies with this window,
/// if it was searched deep enough and settles it. Same parity only: a result
/// must come from leaves where the same player is to move.
#[inline(always)]
fn usable(meta: i32, val: i32, depth: i32, alpha: i32, beta: i32, ply: i32) -> Option<i32> {
    let tt_depth = (meta & 255) - 1;
    if tt_depth < depth || (tt_depth - depth) & 1 != 0 {
        return None;
    }
    let v = from_tt(val, ply);
    let f = (meta >> 8) & 3;
    (f == EXACT || (f == LOWER && v >= beta) || (f == UPPER && v <= alpha)).then_some(v)
}

/// JS `Math.round`: halves round towards +infinity.
fn js_round(x: f64) -> i32 {
    (x + 0.5).floor() as i32
}

/// The JS engine's `mulberry32`, bit for bit, so the Zobrist keys match.
struct Mulberry32(u32);

impl Mulberry32 {
    fn next(&mut self) -> u32 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let s = self.0;
        let mut t = (s ^ (s >> 15)).wrapping_mul(1 | s);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        t ^ (t >> 14)
    }

    fn keys(&mut self, n: usize) -> Vec<u32> {
        (0..n).map(|_| self.next()).collect()
    }
}

/// Parse a grid string: one color letter (B Y G P R) per cell.
pub fn grid_from_str(s: &str) -> Result<Vec<u8>, String> {
    if s.len() != CELLS {
        return Err(format!("grid string must have {CELLS} characters, got {}", s.len()));
    }
    s.bytes()
        .map(|ch| {
            COLOR_LETTERS
                .iter()
                .position(|&l| l == ch)
                .map(|c| c as u8)
                .ok_or_else(|| format!("unknown color letter {:?}", ch as char))
        })
        .collect()
}

/// Orthogonal neighbors in board.js order: left, right, up, down.
fn neighbors(i: usize) -> impl Iterator<Item = usize> {
    let x = i % WIDTH;
    let mut out = [0usize; 4];
    let mut n = 0;
    if x > 0 {
        out[n] = i - 1;
        n += 1;
    }
    if x < WIDTH - 1 {
        out[n] = i + 1;
        n += 1;
    }
    if i >= WIDTH {
        out[n] = i - WIDTH;
        n += 1;
    }
    if i < CELLS - WIDTH {
        out[n] = i + WIDTH;
        n += 1;
    }
    out.into_iter().take(n)
}

/// The board collapsed into same-color connected components (regions.js).
/// Regions are numbered by their first cell in reading order.
pub struct Regions {
    pub count: usize,
    pub region_of: Vec<usize>,
    pub color: Vec<u8>,
    pub size: Vec<i32>,
    pub adj: Vec<Vec<usize>>, // sorted ascending
}

pub fn build_regions(grid: &[u8]) -> Regions {
    let mut region_of = vec![usize::MAX; CELLS];
    let mut color = Vec::new();
    let mut size = Vec::new();
    let mut stack = Vec::with_capacity(CELLS);
    for s in 0..CELLS {
        if region_of[s] != usize::MAX {
            continue;
        }
        let c = grid[s];
        let id = color.len();
        region_of[s] = id;
        stack.push(s);
        let mut n = 0;
        while let Some(i) = stack.pop() {
            n += 1;
            for j in neighbors(i) {
                if region_of[j] == usize::MAX && grid[j] == c {
                    region_of[j] = id;
                    stack.push(j);
                }
            }
        }
        color.push(c);
        size.push(n);
    }
    let count = color.len();
    let mut adj = vec![Vec::new(); count];
    for i in 0..CELLS {
        let a = region_of[i];
        for j in neighbors(i) {
            let b = region_of[j];
            if a != b {
                adj[a].push(b);
            }
        }
    }
    for list in &mut adj {
        list.sort_unstable();
        list.dedup();
    }
    Regions { count, region_of, color, size, adj }
}

/// Search options; defaults match the JS engine's defaults.
#[derive(Clone, Copy, Debug)]
pub struct Options {
    /// 0 = material only.
    pub voronoi_weight: f64,
    pub pvs: bool,
    /// Late move reductions from this many plies left (0 = off).
    pub lmr_depth: i32,
    pub lmr_deep_from: i32,
    pub lmr_deep2_from: i32,
    pub lmr_pv: bool,
    pub lmr_from: usize,
    pub lmr_skip_block: bool,
    /// Transposition table size: 2^tt_bits entries of 12 bytes. The JS
    /// engine's is 2^20 (12 MB); a different size gives a different (still
    /// correct) search.
    pub tt_bits: u32,
    /// With a time limit, don't start another depth once this fraction of
    /// the time is used (it would likely not finish). 1.0 = use it all.
    pub stop_fraction: f64,
    /// Experiments, all off by default (the search then matches the JS
    /// engine's exactly):
    /// 3rd move reduced by 6 plies (3 rounds) from this depth.
    pub lmr_deep3_from: i32,
    /// Enhanced transposition cutoff from this depth (0 = off): before
    /// searching, look up each child; one whose stored result already
    /// refutes the opponent gives the cutoff without a search.
    pub etc: i32,
    /// Internal iterative deepening from this depth (0 = off): with no move
    /// from the table, search 2 rounds shallower first to find one.
    pub iid: i32,
    /// Two-slot table buckets: one slot keeps the deepest recent result,
    /// the other always takes the newest.
    pub tt_buckets: bool,
    /// ProbCut from this depth (0 = off): a null-window search 2 rounds
    /// shallower against beta + probcut_margin; if it holds, cut. On by
    /// default (6 plies, 20 cells): 4.4× faster to depth 13 on the bench,
    /// no measured loss at equal time (see README).
    pub probcut: i32,
    pub probcut_margin: i32,
    /// Late move pruning up to this depth (0 = off): skip the third move,
    /// unless it is the blocking move, at non-PV nodes.
    pub lmp: i32,
    /// If > 0, late move reductions of lmr_log * ln(depth) * ln(move + 1)
    /// rounds instead of the fixed 1–2.
    pub lmr_log: f64,
    /// Mate distance pruning: cut lines that can't end the game sooner than
    /// a game end already found. Exact; on by default (as in JS).
    pub mdp: bool,
    /// Capture limit: around proven results, cut positions where a player
    /// couldn't do well enough even if the other never got in the way (see
    /// `Engine::capacity`). Exact; on by default.
    pub capture_limit: bool,
    /// Late move reductions also in windows around proven results, at nodes
    /// with at least this many plies left (0 = never, the default). Removes
    /// most proof-search spikes but loses 10–13 cells per pair at equal time.
    pub lmr_decided: i32,
    /// Score every proven win alike (no fastest win, no margin), so the
    /// search stops at the first proof instead of improving it. Off: loses
    /// 25–37 cells per pair at equal time.
    pub flat_proofs: bool,
    /// Analysis: search every root move with an open window, so each gets
    /// an exact score and line (`ThinkResult::lines`). Slower than the
    /// default, which only proves the other moves worse.
    pub multi_pv: bool,
    /// Analysis: end every search with this player to move, looking one ply
    /// past the last full turn if that isn't the side to move (0: always the
    /// side to move). Stored results only serve searches that end on the same
    /// player, so with a fixed one, neighboring moves of a game share them.
    pub end_on: usize,
}

impl Default for Options {
    fn default() -> Self {
        Options {
            voronoi_weight: 1.0,
            pvs: true,
            lmr_depth: 3,
            lmr_deep_from: 7,
            lmr_deep2_from: 99,
            lmr_pv: false,
            lmr_from: 1,
            lmr_skip_block: true,
            tt_bits: 20,
            stop_fraction: 0.4,
            lmr_deep3_from: 99,
            etc: 0,
            iid: 0,
            tt_buckets: false,
            probcut: 6,
            probcut_margin: 20,
            lmp: 0,
            lmr_log: 0.0,
            mdp: true,
            capture_limit: true,
            lmr_decided: 0,
            flat_proofs: false,
            multi_pv: false,
            end_on: 0,
        }
    }
}

impl Options {
    /// No selective reductions (the JS bench's FULL_WIDTH).
    pub fn full_width() -> Self {
        Options { lmr_depth: 0, probcut: 0, ..Options::default() }
    }

    /// Set one option by name, from `name=value` on a command line.
    pub fn set(&mut self, name: &str, value: &str) -> Result<(), String> {
        let num = || value.parse::<f64>().map_err(|_| format!("{name}: not a number: {value}"));
        let flag = || match value {
            "1" | "true" | "on" => Ok(true),
            "0" | "false" | "off" => Ok(false),
            _ => Err(format!("{name}: expected on/off: {value}")),
        };
        match name {
            "voronoi_weight" => self.voronoi_weight = num()?,
            "pvs" => self.pvs = flag()?,
            "lmr_depth" => self.lmr_depth = num()? as i32,
            "lmr_deep_from" => self.lmr_deep_from = num()? as i32,
            "lmr_deep2_from" => self.lmr_deep2_from = num()? as i32,
            "lmr_deep3_from" => self.lmr_deep3_from = num()? as i32,
            "lmr_pv" => self.lmr_pv = flag()?,
            "lmr_from" => self.lmr_from = num()? as usize,
            "lmr_skip_block" => self.lmr_skip_block = flag()?,
            "tt_bits" => self.tt_bits = num()? as u32,
            "stop_fraction" => self.stop_fraction = num()?,
            "etc" => self.etc = num()? as i32,
            "iid" => self.iid = num()? as i32,
            "tt_buckets" => self.tt_buckets = flag()?,
            "probcut" => self.probcut = num()? as i32,
            "probcut_margin" => self.probcut_margin = num()? as i32,
            "lmp" => self.lmp = num()? as i32,
            "lmr_log" => self.lmr_log = num()?,
            "mdp" => self.mdp = flag()?,
            "capture_limit" => self.capture_limit = flag()?,
            "lmr_decided" => self.lmr_decided = num()? as i32,
            "flat_proofs" => self.flat_proofs = flag()?,
            "multi_pv" => self.multi_pv = flag()?,
            "end_on" => self.end_on = num()? as usize,
            _ => return Err(format!("unknown option {name}")),
        }
        Ok(())
    }

    /// Options from `name=value,name=value` (empty = defaults).
    pub fn parse(spec: &str) -> Result<Self, String> {
        let mut o = Options::default();
        for kv in spec.split(',').filter(|s| !s.is_empty()) {
            let (k, v) = kv.split_once('=').ok_or_else(|| format!("expected name=value: {kv}"))?;
            o.set(k.trim(), v.trim())?;
        }
        Ok(o)
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Stats {
    pub cut_at: [u64; 3],
    pub lmr_research: u64,
    /// Moves put off because another thread was searching them (ABDADA).
    pub deferred: u64,
    /// Static evaluations (leaves).
    pub evals: u64,
    /// Nodes that searched moves, and how many had no move from the table.
    pub interior: u64,
    pub no_tt_move: u64,
    /// Of those without a table move, how many had 6+ plies left.
    pub no_tt_move_deep: u64,
    /// Cutoffs by move index at nodes without a table move.
    pub cut_no_tt: [u64; 3],
    /// Nodes that searched every move without a cutoff.
    pub all_nodes: u64,
    pub etc_cuts: u64,
    pub probcut_cuts: u64,
    pub lmp_skips: u64,
    /// Non-PV nodes searched with a window around a proven result.
    pub decided_nodes: u64,
    /// Evaluation search counts (profiling builds only).
    pub bfs_evals: u64,
    pub bfs_layers: u64,
    pub bfs_active_words: u64,
    pub bfs_regions: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Proven {
    Player(usize),
    Draw,
}

#[derive(Clone, Debug)]
pub struct ThinkResult {
    pub mv: u8,
    /// From the side to move's point of view (see `describe_score`).
    pub score: i32,
    /// Full turns.
    pub depth: i32,
    pub plies: i32,
    pub pv: Vec<u8>,
    pub nodes: u64,
    pub ms: f64,
    pub to_move: usize,
    /// Out of time mid-iteration, with a different move already better.
    pub partial: bool,
    /// With `Options::multi_pv`: every root move's exact score and line,
    /// best first. Empty otherwise.
    pub lines: Vec<Line>,
}

/// One root move in a multi-line search: its score (side to move's point of
/// view) and the expected line starting with it.
#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub mv: u8,
    pub score: i32,
    pub pv: Vec<u8>,
}

#[derive(Clone, Copy, Default)]
struct TtEntry {
    /// h2 ^ val ^ meta, as in JS: lockless hashing. An entry torn by
    /// another thread rewriting it fails this check.
    key: u32,
    val: i32,
    /// Bits 0–7 depth + 1 (0 = empty), 8–9 flag, 10–12 move + 1.
    meta: i32,
}

/// A transposition table entry that threads read and write without locks
/// (relaxed atomics: plain loads and stores on arm64 and x86).
#[derive(Default)]
struct TtSlot {
    key: AtomicU32,
    val: AtomicI32,
    meta: AtomicI32,
}

/// ABDADA "currently searching" table: 2^CS_BITS slots holding the h2 of a
/// position some thread is searching, at nodes with CS_MIN_DEPTH+ plies left
/// (as in JS).
const CS_BITS: u32 = 15;
const CS_MASK: u32 = (1 << CS_BITS) - 1;
const CS_MIN_DEPTH: i32 = 3;

/// What the threads of one search share.
pub struct Shared {
    tt: Box<[TtSlot]>,
    tt_mask: u32,
    cs: Box<[AtomicU32]>,
    /// Set by the main thread when its search ends; helpers then stop.
    stop: AtomicBool,
}

impl Shared {
    pub fn new(tt_bits: u32) -> Arc<Shared> {
        Arc::new(Shared {
            tt: (0..1usize << tt_bits).map(|_| TtSlot::default()).collect(),
            tt_mask: (1u32 << tt_bits) - 1,
            cs: (0..1usize << CS_BITS).map(|_| AtomicU32::new(0)).collect(),
            stop: AtomicBool::new(false),
        })
    }

    #[inline(always)]
    fn load(&self, i: usize) -> TtEntry {
        let s = &self.tt[i];
        TtEntry { key: s.key.load(Relaxed), val: s.val.load(Relaxed), meta: s.meta.load(Relaxed) }
    }

    #[inline(always)]
    fn put(&self, i: usize, e: TtEntry) {
        let s = &self.tt[i];
        s.key.store(e.key, Relaxed);
        s.val.store(e.val, Relaxed);
        s.meta.store(e.meta, Relaxed);
    }
}

/// A position on the path being searched, with a null window (alpha,
/// alpha + 1); depth 0 if it isn't one another thread could settle.
#[derive(Clone, Copy, Default)]
struct Pending {
    h1: u32,
    h2: u32,
    depth: i32,
    alpha: i32,
}

#[derive(Clone, Copy)]
struct Undo {
    score: i32,
    active: u8,
    h1: u32,
    h2: u32,
}

pub struct Engine {
    opts: Options,
    /// 64-bit words per region bitset.
    w: usize,
    region_of: Vec<usize>,
    size: Box<[i32; MAXR]>,
    /// size << (GAIN_BITS * color), for summing gains of all colors at once.
    gain_unit: Box<[u64; MAXR]>,
    /// Neighbors of region r as a bitset: adj_bits[r * w..(r + 1) * w].
    adj_bits: Vec<u64>,
    /// The same rows as 4-word windows starting at word win_base(r / 64).
    /// Regions are numbered in reading order, so a region's neighbors have
    /// nearby numbers: on random boards 98.6% of rows fit in the words from
    /// two before the region's own word to one after. Every region in a
    /// word shares the window, so OR-ing their rows is two 128-bit NEON ORs
    /// each, kept in registers, and one write per word instead of a
    /// read-modify-write per region. Rows that don't fit (bits in `wide`)
    /// use adj_bits.
    win: Box<[[u64; 4]; MAXR]>,
    wide: Bits,
    /// Regions of color c: color_mask[c * w..(c + 1) * w].
    color_mask: Vec<u64>,
    /// Bits of the regions that exist (r < count).
    valid: Bits,

    // Position. Slots indexed by player (1, 2); slot 0 unused.
    own: Vec<u64>,
    front: Vec<u64>,
    score: [i32; 3],
    active: [u8; 3],
    to_move: usize,
    h1: u32,
    h2: u32,

    /// Zobrist keys for player p owning region r: z_own1[p][r].
    z_own1: Box<[[u32; MAXR]; 3]>,
    z_own2: Box<[[u32; MAXR]; 3]>,
    z_act1: Vec<u32>,
    z_act2: Vec<u32>,
    z_side1: u32,
    z_side2: u32,

    // Undo: own[p] and front[p] words per ply, plus the scalars.
    word_stack: Vec<u64>,
    undo: Vec<Undo>,

    /// Transposition table and stop flag, shared with the other threads of
    /// a ParallelEngine (or this engine's own).
    shared: Arc<Shared>,
    /// Defer siblings another thread is searching (parallel search only).
    abdada: bool,
    /// The path to the position being searched, by ply (parallel search only).
    path: Vec<Pending>,
    /// Another thread settled the position at this ply (i32::MAX: none), with
    /// this value: the search returns straight to it.
    settled_ply: i32,
    settled_value: i32,
    /// Counts searches (think calls), for table replacement.
    generation: i32,

    nodes: u64,
    /// When the search must stop, on the `now_ms` clock.
    deadline: Option<f64>,
    can_abort: bool,
    aborted: bool,
    pub stats: Stats,
}

impl Engine {
    pub fn new(grid: &[u8], opts: Options) -> Engine {
        let g = build_regions(grid);
        let r = g.count;
        let w = r.div_ceil(64);
        let mut adj_bits = vec![0u64; r * w];
        let mut color_mask = vec![0u64; NUM_COLORS * w];
        let mut valid: Bits = [0; BW];
        for i in 0..r {
            for &n in &g.adj[i] {
                adj_bits[i * w + n / 64] |= 1 << (n % 64);
            }
            color_mask[g.color[i] as usize * w + i / 64] |= 1 << (i % 64);
            valid[i / 64] |= 1 << (i % 64);
        }
        let mut win: Box<[[u64; 4]; MAXR]> = vec![[0u64; 4]; MAXR].try_into().unwrap();
        let mut wide: Bits = [0; BW];
        for i in 0..r {
            let row = &adj_bits[i * w..i * w + w];
            let b = win_base(i / 64);
            if row.iter().enumerate().all(|(k, &x)| x == 0 || (b..b + 4).contains(&k)) {
                for (k, word) in win[i].iter_mut().enumerate() {
                    *word = row.get(b + k).copied().unwrap_or(0);
                }
            } else {
                wide[i / 64] |= 1 << (i % 64);
            }
        }

        let mut size: Box<[i32; MAXR]> = vec![0; MAXR].try_into().unwrap();
        let mut gain_unit: Box<[u64; MAXR]> = vec![0; MAXR].try_into().unwrap();
        for i in 0..r {
            size[i] = g.size[i];
            gain_unit[i] = (g.size[i] as u64) << (GAIN_BITS * g.color[i] as usize);
        }

        // Zobrist keys, generated in the JS engine's order (player-major).
        let mut rng = Mulberry32(0x5eed);
        let per_player = |keys: Vec<u32>| -> Box<[[u32; MAXR]; 3]> {
            let mut z: Box<[[u32; MAXR]; 3]> = vec![[0u32; MAXR]; 3].try_into().unwrap();
            for p in 0..3 {
                z[p][..r].copy_from_slice(&keys[p * r..(p + 1) * r]);
            }
            z
        };
        let z_own1 = per_player(rng.keys(3 * r));
        let z_own2 = per_player(rng.keys(3 * r));
        let z_act1 = rng.keys(3 * NUM_COLORS);
        let z_act2 = rng.keys(3 * NUM_COLORS);
        let z_side1 = rng.next();
        let z_side2 = rng.next();

        let stack_plies = MAX_PLY as usize + 8;
        Engine {
            opts,
            w,
            region_of: g.region_of,
            size,
            gain_unit,
            adj_bits,
            win,
            wide,
            color_mask,
            valid,
            own: vec![0; 3 * w],
            // Spare words: a window write for P2's last word reaches one past.
            front: vec![0; 3 * w + 4],
            score: [0; 3],
            active: [0; 3],
            to_move: P1,
            h1: 0,
            h2: 0,
            z_own1,
            z_own2,
            z_act1,
            z_act2,
            z_side1,
            z_side2,
            word_stack: Vec::with_capacity(2 * w * stack_plies),
            undo: Vec::with_capacity(stack_plies),
            shared: Shared::new(opts.tt_bits),
            abdada: false,
            path: vec![Pending::default(); MAX_PLY as usize],
            settled_ply: i32::MAX,
            settled_value: 0,
            generation: 0,
            nodes: 0,
            deadline: None,
            can_abort: false,
            aborted: false,
            stats: Stats::default(),
        }
    }

    /// An engine for one thread of a parallel search: it shares `shared`
    /// (transposition table, stop flag) with the others and defers siblings
    /// they are busy with.
    pub fn with_shared(grid: &[u8], opts: Options, shared: Arc<Shared>) -> Engine {
        let mut e = Engine::new(grid, Options { tt_bits: 4, ..opts });
        e.opts = opts;
        e.shared = shared;
        e.abdada = true;
        e
    }

    /// Take over another engine's position (same board), without history.
    pub fn copy_position_from(&mut self, other: &Engine) {
        self.own.copy_from_slice(&other.own);
        self.front.copy_from_slice(&other.front);
        self.score = other.score;
        self.active = other.active;
        self.to_move = other.to_move;
        self.h1 = other.h1;
        self.h2 = other.h2;
        self.word_stack.clear();
        self.undo.clear();
    }

    /// Load a position: cell owners (0 none, 1, 2), each player's active
    /// color (index 0 unused), and the side to move.
    pub fn set_position(&mut self, owner: &[u8], active: [u8; 3], to_move: usize) {
        let w = self.w;
        self.own.fill(0);
        self.front.fill(0);
        self.score = [0; 3];
        self.h1 = 0;
        self.h2 = 0;
        self.word_stack.clear();
        self.undo.clear();
        for (i, &p) in owner.iter().enumerate().take(CELLS) {
            let p = p as usize;
            if p == 0 {
                continue;
            }
            let reg = self.region_of[i];
            let word = p * w + reg / 64;
            let bit = 1u64 << (reg % 64);
            if self.own[word] & bit != 0 {
                continue;
            }
            self.own[word] |= bit;
            self.score[p] += self.size[reg];
            self.h1 ^= self.z_own1[p][reg];
            self.h2 ^= self.z_own2[p][reg];
            for v in 0..w {
                self.front[p * w + v] |= self.adj_bits[reg * w + v];
            }
        }
        for p in [P1, P2] {
            self.active[p] = active[p];
            self.h1 ^= self.z_act1[p * NUM_COLORS + active[p] as usize];
            self.h2 ^= self.z_act2[p * NUM_COLORS + active[p] as usize];
        }
        self.to_move = to_move;
        if to_move == P2 {
            self.h1 ^= self.z_side1;
            self.h2 ^= self.z_side2;
        }
    }

    pub fn is_over(&self) -> bool {
        let s = self.score;
        s[P1] >= TARGET_WIN || s[P2] >= TARGET_WIN || s[P1] + s[P2] == CELLS as i32
    }

    /// Cells owned, indexed by player (index 0 unused).
    pub fn counts(&self) -> [i32; 3] {
        self.score
    }

    pub fn to_move(&self) -> usize {
        self.to_move
    }

    pub fn legal_moves(&self) -> Vec<u8> {
        (0..NUM_COLORS as u8)
            .filter(|&c| c != self.active[P1] && c != self.active[P2])
            .collect()
    }

    /// Cells the side to move would capture with color c.
    pub fn gain(&self, c: u8) -> i32 {
        self.gains(self.to_move)[c as usize]
    }

    /// Cells player p would capture with each color: one pass over p's
    /// unowned frontier regions.
    /// (Keeping these sums up to date in make_move instead was 5% slower:
    /// every node pays for the upkeep, only interior nodes read them.)
    #[cfg_attr(feature = "profile", inline(never))]
    fn gains(&self, p: usize) -> [i32; NUM_COLORS] {
        let w = self.w;
        self.cells_by_color(|i| self.front[p * w + i] & !(self.own[w + i] | self.own[2 * w + i]))
    }

    /// Cells of each color in the set of regions with words `word(i)`,
    /// summing all five colors at once in one integer (12 bits per color; no
    /// color can total more than 1080).
    #[inline(always)]
    fn cells_by_color(&self, word: impl Fn(usize) -> u64) -> [i32; NUM_COLORS] {
        let mut packed = 0u64;
        for i in 0..self.w {
            let mut x = word(i);
            while x != 0 {
                packed += self.gain_unit[((i << 6) | x.trailing_zeros() as usize) & RMASK];
                x &= x - 1;
            }
        }
        std::array::from_fn(|c| ((packed >> (GAIN_BITS * c)) & GAIN_MASK) as i32)
    }

    #[cfg_attr(feature = "profile", inline(never))]
    pub fn make_move(&mut self, c: u8) -> i32 {
        let p = self.to_move;
        let w = self.w;
        let (base, ob) = (p * w, (3 - p) * w);
        self.word_stack.extend_from_slice(&self.own[base..base + w]);
        self.word_stack.extend_from_slice(&self.front[base..base + w]);
        self.undo.push(Undo { score: self.score[p], active: self.active[p], h1: self.h1, h2: self.h2 });

        let ai = p * NUM_COLORS;
        let old = self.active[p] as usize;
        let cu = c as usize;
        self.h1 ^= self.z_act1[ai + old] ^ self.z_act1[ai + cu] ^ self.z_side1;
        self.h2 ^= self.z_act2[ai + old] ^ self.z_act2[ai + cu] ^ self.z_side2;
        self.active[p] = c;

        let mut gained = 0;
        let cm = cu * w;
        let (mut h1, mut h2) = (self.h1, self.h2);
        for i in 0..w {
            // Adjacent regions never share a color, so captures are one step
            // deep: growing `front` mid-loop cannot add more regions of color c.
            let x = self.front[base + i] & self.color_mask[cm + i] & !(self.own[base + i] | self.own[ob + i]);
            if x == 0 {
                continue;
            }
            self.own[base + i] |= x;
            // Sizes, keys and neighbor windows of the captured regions, in
            // registers; then one write of the window into the frontier.
            let mut t = [0u64; 4];
            let mut y = x;
            while y != 0 {
                let r = ((i << 6) | y.trailing_zeros() as usize) & RMASK;
                y &= y - 1;
                gained += self.size[r];
                h1 ^= self.z_own1[p][r];
                h2 ^= self.z_own2[p][r];
                let row = &self.win[r];
                for k in 0..4 {
                    t[k] |= row[k];
                }
            }
            let b = base + win_base(i);
            for (f, &v) in self.front[b..b + 4].iter_mut().zip(&t) {
                *f |= v;
            }
            let wide = x & self.wide[i];
            if wide != 0 {
                Self::or_wide_rows(&mut self.front[base..], &self.adj_bits, w, wide, i);
            }
        }
        self.h1 = h1;
        self.h2 = h2;
        self.score[p] += gained;
        self.to_move = 3 - p;
        gained
    }

    #[cfg_attr(feature = "profile", inline(never))]
    pub fn unmake_move(&mut self) {
        let p = 3 - self.to_move;
        let w = self.w;
        let base = p * w;
        let u = self.undo.pop().expect("unmake_move without make_move");
        let k = self.word_stack.len() - 2 * w;
        self.own[base..base + w].copy_from_slice(&self.word_stack[k..k + w]);
        self.front[base..base + w].copy_from_slice(&self.word_stack[k + w..k + 2 * w]);
        self.word_stack.truncate(k);
        self.score[p] = u.score;
        self.active[p] = u.active;
        self.h1 = u.h1;
        self.h2 = u.h2;
        self.to_move = p;
    }

    /// Captured regions whose rows don't fit a window (bits of word i in
    /// `x`): OR their whole rows into this player's frontier.
    #[inline(never)]
    fn or_wide_rows(front: &mut [u64], adj_bits: &[u64], w: usize, mut x: u64, i: usize) {
        while x != 0 {
            let r = (i << 6) + x.trailing_zeros() as usize;
            x &= x - 1;
            for (f, &a) in front[..w].iter_mut().zip(&adj_bits[r * w..r * w + w]) {
                *f |= a;
            }
        }
    }

    /// The regions in word i of a bitset (`x`): their adjacency windows
    /// OR-ed together (zero for rows that don't fit; see `win`), and their
    /// total size in cells. Register-only: no memory writes per region.
    #[inline(always)]
    fn gather(&self, mut x: u64, i: usize) -> ([u64; 4], i32) {
        let mut t = [0u64; 4];
        let mut mass = 0;
        while x != 0 {
            let r = ((i << 6) | x.trailing_zeros() as usize) & RMASK;
            x &= x - 1;
            mass += self.size[r];
            let row = &self.win[r];
            for k in 0..4 {
                t[k] |= row[k];
            }
        }
        (t, mass)
    }

    /// OR a gathered window for word i into `acc`.
    #[inline(always)]
    fn put(t: &[u64; 4], i: usize, acc: &mut Bits) {
        let b = win_base(i);
        for (a, &v) in acc[b..b + 4].iter_mut().zip(t) {
            *a |= v;
        }
    }

    /// OR the whole rows of the regions in `x` (word i) into `acc`: the
    /// regions whose rows don't fit a window.
    #[inline(never)]
    fn or_wide(&self, mut x: u64, i: usize, acc: &mut Bits) {
        let w = self.w;
        while x != 0 {
            let r = (i << 6) + x.trailing_zeros() as usize;
            x &= x - 1;
            for (a, &b) in acc[..w].iter_mut().zip(&self.adj_bits[r * w..r * w + w]) {
                *a |= b;
            }
        }
    }

    /// OR the adjacency rows of the regions in word i of a bitset (`x`)
    /// into `acc`; returns their total size in cells.
    #[cfg_attr(not(feature = "profile"), inline(always))]
    #[cfg_attr(feature = "profile", inline(never))]
    fn spread(&self, x: u64, i: usize, acc: &mut Bits) -> i32 {
        if x == 0 {
            return 0;
        }
        let (t, mass) = self.gather(x, i);
        Self::put(&t, i, acc);
        let wide = x & self.wide[i];
        if wide != 0 {
            self.or_wide(wide, i, acc);
        }
        mass
    }

    /// OR the adjacency rows of every region in `set` into `acc`; returns
    /// the regions' total size in cells.
    fn dilate(&self, set: &Bits, acc: &mut Bits) -> i32 {
        let mut mass = 0;
        for (i, &word) in set[..self.w].iter().enumerate() {
            mass += self.spread(word, i, acc);
        }
        mass
    }

    /// Total size in cells of the regions in `set`.
    fn mass(&self, set: &Bits) -> i32 {
        let mut m = 0;
        for (i, &word) in set[..self.w].iter().enumerate() {
            let mut x = word;
            while x != 0 {
                m += self.size[((i << 6) | x.trailing_zeros() as usize) & RMASK];
                x &= x - 1;
            }
        }
        m
    }

    /// Territory analysis from P1's point of view: (value, proven result).
    ///
    /// The JS engine runs one breadth-first search per player and compares
    /// the two distances to each unowned region. Here one search runs from
    /// both frontiers at once, on region bitsets: layer k holds the regions
    /// whose nearest player is k steps away, split into those only P1 is
    /// that close to, only P2, or both (a tie). That gives the same three
    /// cases (d1 < d2, d2 < d1, d1 == d2) in one pass, with each layer
    /// grown by OR-ing adjacency rows instead of visiting edges one by one.
    ///
    /// Regions only one player can ever reach (needed to prove a result) are
    /// a subset of the regions that player reaches first. So a proven win
    /// needs that player's cells plus those regions at 541 or more, and a
    /// draw needs both totals at exactly 540; only then are they computed.
    #[cfg_attr(feature = "profile", inline(never))]
    pub fn analyze(&mut self) -> (f64, Option<Proven>) {
        let w = self.w;
        let mut l1: Bits = [0; BW]; // this layer: regions P1 reaches at this distance
        let mut l2: Bits = [0; BW];
        let mut avail: Bits = [0; BW]; // unowned regions no layer has reached yet
        for i in 0..w {
            let free = !(self.own[w + i] | self.own[2 * w + i]) & self.valid[i];
            l1[i] = self.front[w + i] & free;
            l2[i] = self.front[2 * w + i] & free;
            avail[i] = free & !(l1[i] | l2[i]);
        }
        let mut closer1: Bits = [0; BW]; // P1 strictly nearer
        let mut closer2: Bits = [0; BW];
        let mut near1: Bits = [0; BW]; // neighbors of regions P1 is nearest to (or tied)
        let mut near2: Bits = [0; BW];
        let (mut v1, mut v2) = (0, 0);
        // Neighbors of this layer's regions, by who is nearest to them. Only
        // words < w are ever set (windows are zero past w), and each
        // pass clears them, so they need no zeroing per layer.
        let mut n1: Bits = [0; BW];
        let mut n2: Bits = [0; BW];
        #[cfg(feature = "profile")]
        {
            self.stats.bfs_evals += 1;
        }
        loop {
            #[cfg(feature = "profile")]
            {
                self.stats.bfs_layers += 1;
                for i in 0..w {
                    let x = l1[i] | l2[i];
                    self.stats.bfs_active_words += (x != 0) as u64;
                    self.stats.bfs_regions += x.count_ones() as u64;
                }
            }
            for i in 0..w {
                let (a, b) = (l1[i], l2[i]);
                // About half the words of a layer are empty.
                if a | b == 0 {
                    continue;
                }
                let (o1, o2, tie) = (a & !b, b & !a, a & b);
                closer1[i] |= o1;
                closer2[i] |= o2;
                v1 += self.spread(o1, i, &mut n1);
                v2 += self.spread(o2, i, &mut n2);
                if tie != 0 {
                    let (t, _) = self.gather(tie, i);
                    Self::put(&t, i, &mut n1);
                    Self::put(&t, i, &mut n2);
                    let wide = tie & self.wide[i];
                    if wide != 0 {
                        self.or_wide(wide, i, &mut n1);
                        self.or_wide(wide, i, &mut n2);
                    }
                }
            }
            let mut any = 0;
            for i in 0..w {
                let (x1, x2) = (n1[i], n2[i]);
                n1[i] = 0;
                n2[i] = 0;
                near1[i] |= x1;
                near2[i] |= x2;
                let new = (x1 | x2) & avail[i];
                l1[i] = x1 & new;
                l2[i] = x2 & new;
                avail[i] &= !new;
                any |= new;
            }
            if any == 0 {
                break;
            }
        }

        let (s1, s2) = (self.score[P1], self.score[P2]);
        let value = (s1 - s2) as f64 + self.opts.voronoi_weight * (v1 - v2) as f64;
        let (t1, t2) = (s1 + v1, s2 + v2);
        let draw_possible = t1 == TARGET_WIN - 1 && t2 == TARGET_WIN - 1;
        if t1 < TARGET_WIN && t2 < TARGET_WIN && !draw_possible {
            return (value, None);
        }
        // At most one player can be at 541+ (t1 + t2 <= 1080). That player
        // has a proven win if the other can reach no more than t - 541 cells
        // of the regions they are nearest to: the flood stops once it can.
        let proven = if t1 >= TARGET_WIN {
            (!self.reach_exceeds(&closer1, &near2, t1 - TARGET_WIN)).then_some(Proven::Player(P1))
        } else if t2 >= TARGET_WIN {
            (!self.reach_exceeds(&closer2, &near1, t2 - TARGET_WIN)).then_some(Proven::Player(P2))
        } else {
            // Both at 540: a draw if each one's nearest regions are all
            // out of the other's reach (fully separated, 540–540).
            let free_mass = CELLS as i32 - s1 - s2;
            (self.pocket_mass(&closer1, &near2) + self.pocket_mass(&closer2, &near1) == free_mass)
                .then_some(Proven::Draw)
        };
        (value, proven)
    }

    /// Whether the other player can reach more than `limit` cells of the
    /// regions in `closer` (one player strictly nearest). Floods from the
    /// regions bordering ones the other player is nearest to or tied for
    /// (`near_other`, see pocket_mass) and stops as soon as it passes limit.
    #[cfg_attr(feature = "profile", inline(never))]
    fn reach_exceeds(&self, closer: &Bits, near_other: &Bits, limit: i32) -> bool {
        let w = self.w;
        let mut reach: Bits = [0; BW];
        let mut edge: Bits = [0; BW];
        for i in 0..w {
            reach[i] = closer[i] & near_other[i];
            edge[i] = reach[i];
        }
        let mut reached = 0;
        loop {
            // Each region is in one edge set. (Checking the mass before the
            // step was 7% slower overall: the flood rarely stops at once.)
            let mut n: Bits = [0; BW];
            reached += self.dilate(&edge, &mut n);
            if reached > limit {
                return true;
            }
            let mut any = 0;
            for i in 0..w {
                let new = n[i] & closer[i] & !reach[i];
                reach[i] |= new;
                edge[i] = new;
                any |= new;
            }
            if any == 0 {
                return false;
            }
        }
    }

    /// Size of the regions in `closer` (one player strictly nearest) that the
    /// other player can never reach. A connected group of them is reachable
    /// exactly when one of its regions borders a region the other player is
    /// nearest to or tied for (`near_other`), so flood from those.
    #[cfg_attr(feature = "profile", inline(never))]
    fn pocket_mass(&self, closer: &Bits, near_other: &Bits) -> i32 {
        let w = self.w;
        let mut reach: Bits = [0; BW];
        let mut edge: Bits = [0; BW];
        for i in 0..w {
            reach[i] = closer[i] & near_other[i];
            edge[i] = reach[i];
        }
        loop {
            let mut n: Bits = [0; BW];
            self.dilate(&edge, &mut n);
            let mut any = 0;
            for i in 0..w {
                let new = n[i] & closer[i] & !reach[i];
                reach[i] |= new;
                edge[i] = new;
                any |= new;
            }
            if any == 0 {
                break;
            }
        }
        let mut pockets: Bits = [0; BW];
        for i in 0..w {
            pockets[i] = closer[i] & !reach[i];
        }
        self.mass(&pockets)
    }

    /// Static evaluation from the side to move's point of view.
    #[cfg_attr(feature = "profile", inline(never))]
    fn evaluate(&mut self) -> i32 {
        let me = self.to_move;
        #[cfg(test)]
        tests::SCORED_ROOT.with(|r| {
            if let Some(root) = r.get() {
                assert_eq!(me, root, "a position was scored with the other player to move");
            }
        });
        let diff = self.score[me] - self.score[3 - me];
        if self.opts.voronoi_weight == 0.0 {
            return diff;
        }
        let (value, proven) = self.analyze();
        if let Some(p) = proven {
            return self.proven_score(p);
        }
        let sign = if me == P1 { 1.0 } else { -1.0 };
        js_round(sign * value)
    }

    fn proven_score(&self, proven: Proven) -> i32 {
        let me = self.to_move;
        let diff = self.score[me] - self.score[3 - me];
        match proven {
            Proven::Draw => 0,
            Proven::Player(p) => (if p == me { KNOWN } else { -KNOWN }) + if self.opts.flat_proofs { 0 } else { diff },
        }
    }

    /// The most cells player p could own after `moves` more moves if the
    /// other player never got in the way, and which of those moves could be
    /// the first to win (None: none of them). Never too low: a region j
    /// steps away takes at least j moves to reach, and each move takes one
    /// color, so the regions in layer j add at most their best
    /// `moves - j + 1` colors.
    #[cfg_attr(feature = "profile", inline(never))]
    fn capacity(&self, p: usize, moves: usize) -> (i32, Option<i32>) {
        let w = self.w;
        let mut layer: Bits = [0; BW];
        let mut avail: Bits = [0; BW];
        for i in 0..w {
            let free = !(self.own[w + i] | self.own[2 * w + i]) & self.valid[i];
            layer[i] = self.front[p * w + i] & free;
            avail[i] = free & !layer[i];
        }
        // best[j][n]: cells in the n + 1 biggest colors of layer j + 1.
        let mut best = [[0; NUM_COLORS]; MAX_PLY as usize / 2 + 1];
        let mut cells = self.score[p];
        for k in 0..moves {
            let mut colors = self.cells_by_color(|i| layer[i]);
            colors.sort_unstable_by_key(|&n| std::cmp::Reverse(n));
            for c in 1..NUM_COLORS {
                colors[c] += colors[c - 1];
            }
            best[k] = colors;
            cells = self.score[p] + (0..=k).map(|j| best[j][(k - j).min(NUM_COLORS - 1)]).sum::<i32>();
            if cells >= TARGET_WIN {
                return (cells, Some(k as i32 + 1));
            }
            if k + 1 == moves {
                break;
            }
            let mut near: Bits = [0; BW];
            self.dilate(&layer, &mut near);
            for i in 0..w {
                layer[i] = near[i] & avail[i];
                avail[i] &= !layer[i];
            }
        }
        (cells, None)
    }

    /// The best score player p could still get from here, for p, `depth`
    /// plies deep: the soonest win its captures allow or, short of that, a
    /// proven win by the biggest margin.
    fn best_possible(&self, p: usize, depth: i32, ply: i32) -> i32 {
        let moves_first = (p == self.to_move) as i32;
        match self.capacity(p, ((depth + moves_first) / 2) as usize) {
            (_, Some(k)) => MATE - (ply + 2 * k - moves_first),
            (cells, None) => KNOWN + cells - self.score[3 - p],
        }
    }

    /// Whether the search is on its way back up, past the position at `ply`.
    #[inline(always)]
    fn unwinding(&self, ply: i32) -> bool {
        self.aborted || self.settled_ply < ply
    }

    /// The first position on the path above `ply` that another thread has
    /// finished in the meantime, and its value.
    fn settled_above(&self, ply: i32) -> Option<(i32, i32)> {
        (1..ply).find_map(|q| {
            let Pending { h1, h2, depth, alpha } = self.path[q as usize];
            if depth == 0 {
                return None;
            }
            let (meta, val) = self.tt_probe_at(h1, h2)?;
            Some((q, usable(meta, val, depth, alpha, alpha + 1, q)?))
        })
    }

    // Depth reductions are always whole rounds (2 plies), so every leaf is
    // scored with the root player to move.
    //
    // `cut`: with a null window, whether the first move is expected to beat
    // beta (as opposed to none of the moves). It only guides how threads split
    // up; one thread searches the same whatever it says.
    fn search(&mut self, depth: i32, mut alpha: i32, beta: i32, ply: i32, cut: bool) -> i32 {
        self.nodes += 1;
        if self.nodes & 1023 == 0 && self.can_abort {
            if self.deadline.is_some_and(|d| now_ms() > d) || self.shared.stop.load(Relaxed) || host_cancelled() {
                self.aborted = true;
            }
        }
        if self.aborted {
            return 0;
        }
        if self.abdada && self.nodes & 255 == 0 {
            if let Some((q, v)) = self.settled_above(ply) {
                (self.settled_ply, self.settled_value) = (q, v);
                return 0;
            }
        }
        let me = self.to_move;
        let s = self.score;
        if s[3 - me] >= TARGET_WIN {
            return if self.opts.flat_proofs { -KNOWN } else { -(MATE - ply) };
        }
        if s[P1] + s[P2] == CELLS as i32 {
            return 0;
        }
        if depth <= 0 || ply >= MAX_PLY {
            return self.evaluate();
        }
        let mut beta = beta;
        if self.opts.flat_proofs {
            // Every proven win is worth the same: nothing beats one already
            // found, and nothing is worse than a proven loss.
            if alpha >= KNOWN {
                return alpha;
            }
            if beta <= -KNOWN {
                return beta;
            }
        }
        if self.opts.mdp {
            // Mate distance pruning: from here the game ends at best with our
            // next move and at worst already now.
            alpha = alpha.max(-(MATE - ply));
            beta = beta.min(MATE - ply - 1);
            if alpha >= beta {
                return alpha;
            }
        }
        let decided = alpha >= KNOWN_BOUND || beta <= -KNOWN_BOUND || beta >= KNOWN_BOUND || alpha <= -KNOWN_BOUND;

        let mut tt_move = -1;
        if let Some((meta, val)) = self.tt_probe() {
            tt_move = ((meta >> 10) & 7) - 1;
            if let Some(v) = usable(meta, val, depth, alpha, beta, ply) {
                return v;
            }
        }

        let o = self.opts;
        // ProbCut: if a search 2 rounds shallower beats beta by a margin, the
        // full search very likely beats beta too.
        let non_pv = beta - alpha == 1;
        if decided && non_pv {
            self.stats.decided_nodes += 1;
        }
        // Capture limit: most positions around a proven win can't improve on
        // it (or, for the loser, on the loss), and it's cheap to see.
        if o.capture_limit && alpha >= KNOWN_BOUND {
            let v = self.best_possible(me, depth, ply);
            if v <= alpha {
                return v;
            }
        } else if o.capture_limit && beta <= -KNOWN_BOUND {
            let v = -self.best_possible(3 - me, depth, ply);
            if v >= beta {
                return v;
            }
        }
        if o.probcut != 0 && depth >= o.probcut && non_pv && !decided {
            let rbeta = beta + o.probcut_margin;
            if rbeta < KNOWN_BOUND {
                let v = self.search(depth - 4, rbeta - 1, rbeta, ply, cut);
                if self.unwinding(ply) {
                    return 0;
                }
                if v >= rbeta {
                    self.stats.probcut_cuts += 1;
                    return v;
                }
            }
        }
        // Internal iterative deepening: no move from the table, so a search
        // two rounds shallower finds one.
        if o.iid != 0 && tt_move < 0 && depth >= o.iid {
            self.search(depth - 4, alpha, beta, ply, cut);
            if self.unwinding(ply) {
                return 0;
            }
            if let Some((meta, _)) = self.tt_probe() {
                tt_move = ((meta >> 10) & 7) - 1;
            }
        }
        // Enhanced transposition cutoff: a child whose stored result
        // (searched deep enough, same parity) already shows it beats beta.
        if o.etc != 0 && depth >= o.etc {
            for m in self.legal_moves() {
                self.make_move(m);
                let hit = self.tt_probe();
                self.unmake_move();
                let Some((meta, val)) = hit else { continue };
                let tt_depth = (meta & 255) - 1;
                let f = (meta >> 8) & 3;
                let v = -from_tt(val, ply + 1);
                if tt_depth >= depth - 1 && ((tt_depth - depth + 1) & 1) == 0 && f != LOWER && v >= beta {
                    self.stats.etc_cuts += 1;
                    self.tt_store(depth, to_tt(v, ply), LOWER, m as i32);
                    return v;
                }
            }
        }

        let (moves, n) = self.order_moves(tt_move);
        self.stats.interior += 1;
        if tt_move < 0 {
            self.stats.no_tt_move += 1;
            if depth >= 6 {
                self.stats.no_tt_move_deep += 1;
            }
        }
        let alpha0 = alpha;
        let mut best = -INF;
        let mut best_move = -1;
        // The blocking move, worked out only if a reduction is considered:
        // never at the shallow nodes, which are the most numerous.
        let mut block: Option<i32> = None;
        // ABDADA (parallel search only): a move whose position another thread
        // is already searching is deferred to a second pass, by which time
        // that thread's result is usually in the shared table. The first move
        // is deferred only where no move is expected to beat beta, so all of
        // them need searching anyway: elsewhere the others are probably not
        // needed, or need its score first. Single-threaded, one pass.
        let cs_on = self.abdada && depth >= CS_MIN_DEPTH;
        let first_deferrable = if non_pv && !cut { 0 } else { 1 };
        if self.abdada {
            let depth = if cs_on && non_pv { depth } else { 0 };
            self.path[ply as usize] = Pending { h1: self.h1, h2: self.h2, depth, alpha };
        }
        let child_cut = !(non_pv && cut);
        let mut deferred = 0u32;
        'moves: for pass in 0..2 {
        if pass == 1 && deferred == 0 {
            break;
        }
        for (i, &m) in moves.iter().enumerate().take(n) {
            if pass == 1 && deferred & (1 << i) == 0 {
                continue;
            }
            // Late move reduction: later moves are searched a round shallower
            // and re-searched at full depth only if they beat alpha.
            let reduce = if o.lmr_depth != 0
                && i >= o.lmr_from
                && depth >= o.lmr_depth
                && (!decided || (o.lmr_decided != 0 && depth >= o.lmr_decided))
                && (o.lmr_pv || beta - alpha == 1)
                && !(o.lmr_skip_block && m as i32 == *block.get_or_insert_with(|| self.block_move()))
            {
                if o.lmr_log > 0.0 {
                    // Stockfish-style: grows with log(depth) and log(move
                    // number), in whole rounds, at least one, keeping the
                    // child at depth >= 0.
                    let rounds = (o.lmr_log * (depth as f64).ln() * ((i + 1) as f64).ln()).round().max(1.0) as i32;
                    (2 * rounds).min((depth - 1) & !1)
                } else if i == 2 && depth >= o.lmr_deep3_from {
                    6
                } else if (i == 2 && depth >= o.lmr_deep_from) || depth >= o.lmr_deep2_from {
                    4
                } else {
                    2
                }
            } else {
                0
            };
            // Late move pruning: near the leaves, skip the third move (the
            // smallest capture) unless it blocks the opponent.
            if i == 2
                && depth <= o.lmp
                && non_pv
                && !decided
                && m as i32 != *block.get_or_insert_with(|| self.block_move())
            {
                self.stats.lmp_skips += 1;
                continue;
            }
            self.make_move(m);
            let mut slot = usize::MAX;
            if cs_on && i >= first_deferrable {
                slot = (self.h1 & CS_MASK) as usize;
                if pass == 0 && self.shared.cs[slot].load(Relaxed) == self.h2 {
                    self.unmake_move();
                    deferred |= 1 << i;
                    self.stats.deferred += 1;
                    continue;
                }
                self.shared.cs[slot].store(self.h2, Relaxed);
            }
            let mut v;
            if i == 0 || !o.pvs {
                v = -self.search(depth - 1, -beta, -alpha, ply + 1, child_cut);
            } else {
                // Principal variation search: prove later moves no better with
                // a null window; re-search only if one is.
                v = -self.search(depth - 1 - reduce, -alpha - 1, -alpha, ply + 1, child_cut);
                if reduce != 0 && v > alpha && !self.unwinding(ply + 1) {
                    self.stats.lmr_research += 1;
                    v = -self.search(depth - 1, -alpha - 1, -alpha, ply + 1, child_cut);
                }
                if v > alpha && v < beta && !self.unwinding(ply + 1) {
                    v = -self.search(depth - 1, -beta, -alpha, ply + 1, child_cut);
                }
            }
            if slot != usize::MAX && self.shared.cs[slot].load(Relaxed) == self.h2 {
                self.shared.cs[slot].store(0, Relaxed);
            }
            self.unmake_move();
            if self.unwinding(ply) {
                return 0;
            }
            if self.settled_ply == ply {
                self.settled_ply = i32::MAX;
                return self.settled_value;
            }
            if v > best {
                best = v;
                best_move = m as i32;
                if v > alpha {
                    alpha = v;
                    if alpha >= beta {
                        self.stats.cut_at[i] += 1;
                        if tt_move < 0 {
                            self.stats.cut_no_tt[i] += 1;
                        }
                        break 'moves;
                    }
                }
            }
        }
        }
        if best < beta {
            self.stats.all_nodes += 1;
        }

        let flag = if best <= alpha0 {
            UPPER
        } else if best >= beta {
            LOWER
        } else {
            EXACT
        };
        self.tt_store(depth, to_tt(best, ply), flag, best_move);
        best
    }

    /// The current position's (meta, value), if stored.
    #[cfg_attr(feature = "profile", inline(never))]
    fn tt_probe(&self) -> Option<(i32, i32)> {
        self.tt_probe_at(self.h1, self.h2)
    }

    #[inline(always)]
    fn tt_probe_at(&self, h1: u32, h2: u32) -> Option<(i32, i32)> {
        let tt = &self.shared;
        let i = (h1 & tt.tt_mask) as usize;
        let hit = |e: TtEntry| e.meta != 0 && (e.key ^ e.val as u32 ^ e.meta as u32) == h2;
        if self.opts.tt_buckets {
            // Slot 0 keeps the deepest, slot 1 the newest; a position is in
            // at most one of them.
            let b = i & !1;
            return [tt.load(b), tt.load(b + 1)].into_iter().find(|&e| hit(e)).map(|e| (e.meta, e.val));
        }
        let e = tt.load(i);
        if hit(e) {
            Some((e.meta, e.val))
        } else {
            None
        }
    }

    #[cfg_attr(feature = "profile", inline(never))]
    fn tt_store(&mut self, depth: i32, value: i32, flag: i32, mv: i32) {
        let tt = &self.shared;
        let mut meta = (depth.min(126) + 1) | (flag << 8) | ((mv + 1) << 10);
        let i = (self.h1 & tt.tt_mask) as usize;
        let slot = if self.opts.tt_buckets {
            // The search's generation (bits 13+) marks results from earlier
            // searches as replaceable even if deeper.
            meta |= (self.generation & 255) << 13;
            let b = i & !1;
            let e0 = tt.load(b);
            let same = |e: TtEntry| e.meta != 0 && (e.key ^ e.val as u32 ^ e.meta as u32) == self.h2;
            if same(tt.load(b + 1)) {
                // Keep one copy: clear the newest slot if this goes to slot 0.
                if depth + 1 >= (e0.meta & 255) || (e0.meta >> 13) & 255 != self.generation & 255 {
                    tt.put(b + 1, TtEntry::default());
                    b
                } else {
                    b + 1
                }
            } else if same(e0) || e0.meta == 0 || depth + 1 >= (e0.meta & 255) || (e0.meta >> 13) & 255 != self.generation & 255 {
                b
            } else {
                b + 1
            }
        } else {
            i
        };
        let key = self.h2 ^ value as u32 ^ meta as u32;
        tt.put(slot, TtEntry { key, val: value, meta });
    }

    /// The blocking move: the color the opponent most wants next (their
    /// biggest capture), which late move reductions never reduce. -1 if
    /// the opponent can capture nothing.
    #[cfg_attr(feature = "profile", inline(never))]
    fn block_move(&self) -> i32 {
        let opp = 3 - self.to_move;
        let opp_gains = self.gains(opp);
        let mut block = -1;
        let mut block_gain = 0;
        for c in 0..NUM_COLORS as u8 {
            let g = if c == self.active[opp] { 0 } else { opp_gains[c as usize] };
            if g > block_gain {
                block_gain = g;
                block = c as i32;
            }
        }
        block
    }

    /// Moves in search order (TT move first, then biggest immediate gain)
    /// and their count.
    #[cfg_attr(feature = "profile", inline(never))]
    fn order_moves(&self, tt_move: i32) -> ([u8; 3], usize) {
        let me = self.to_move;
        let my_gains = self.gains(me);
        let mut moves = [0u8; 3];
        let mut keys = [0i32; 3];
        let mut n = 0;
        for c in 0..NUM_COLORS as u8 {
            if c == self.active[P1] || c == self.active[P2] {
                continue;
            }
            let key = if c as i32 == tt_move { 1 << 24 } else { 4 * my_gains[c as usize] };
            let mut j = n;
            n += 1;
            while j > 0 && keys[j - 1] < key {
                moves[j] = moves[j - 1];
                keys[j] = keys[j - 1];
                j -= 1;
            }
            moves[j] = c;
            keys[j] = key;
        }
        (moves, n)
    }

    fn principal_variation(&mut self, max_len: i32) -> Vec<u8> {
        let mut pv = Vec::new();
        while (pv.len() as i32) < max_len && !self.is_over() {
            let Some((meta, _)) = self.tt_probe() else { break };
            let m = ((meta >> 10) & 7) - 1;
            if m < 0 || m == self.active[P1] as i32 || m == self.active[P2] as i32 {
                break;
            }
            pv.push(m as u8);
            self.make_move(m as u8);
        }
        for _ in 0..pv.len() {
            self.unmake_move();
        }
        pv
    }

    /// Iterative-deepening search. Depth counts full turns: depth N looks at
    /// N of our moves and the opponent's reply to each (2N plies, or one more
    /// with `Options::end_on`). time_ms None = no time limit. `progress` is
    /// called after each completed depth.
    pub fn think(&mut self, time_ms: Option<f64>, max_depth: i32, mut progress: impl FnMut(&ThinkResult)) -> Option<ThinkResult> {
        if self.is_over() {
            return None;
        }
        let start = now_ms();
        self.deadline = time_ms.map(|t| start + t);
        self.aborted = false;
        self.settled_ply = i32::MAX;
        self.nodes = 0;
        self.stats = Stats::default();
        self.generation += 1;
        let to_move = self.to_move;
        let elapsed = |start: f64| now_ms() - start;

        let mut root = self.legal_moves();
        root.sort_by_key(|&c| std::cmp::Reverse(self.gain(c))); // stable, like JS sort
        let mut result = ThinkResult {
            mv: root[0],
            score: 0,
            depth: 0,
            plies: 0,
            pv: vec![root[0]],
            nodes: 0,
            ms: 0.0,
            to_move,
            partial: false,
            lines: Vec::new(),
        };
        let multi = self.opts.multi_pv;

        let extra = (self.opts.end_on != 0 && self.opts.end_on != to_move) as i32;
        for depth in 1..=max_depth.min(MAX_PLY / 2 - 1 - extra) {
            let plies = 2 * depth + extra;
            self.can_abort = depth > 1;
            let mut alpha = -INF;
            let mut best_move = -1;
            let mut lines = Vec::new();
            for &m in &root.clone() {
                self.make_move(m);
                let mut v;
                if multi {
                    // An open window for every move: exact scores for all.
                    v = -self.search(plies - 1, -INF, INF, 1, false);
                    if !self.aborted {
                        let mut pv = vec![m];
                        pv.extend(self.principal_variation(plies - 1));
                        lines.push(Line { mv: m, score: v, pv });
                    }
                } else if best_move < 0 || !self.opts.pvs {
                    v = -self.search(plies - 1, -INF, -alpha, 1, false);
                } else {
                    // PVS at the root too.
                    v = -self.search(plies - 1, -alpha - 1, -alpha, 1, true);
                    if v > alpha && v < INF && !self.aborted {
                        v = -self.search(plies - 1, -INF, -alpha, 1, false);
                    }
                }
                self.unmake_move();
                if self.aborted {
                    break;
                }
                if v > alpha {
                    alpha = v;
                    best_move = m as i32;
                }
            }
            if self.aborted {
                // Out of time mid-iteration. The previous best was searched
                // first, so a different move that already beat it is better.
                // (A multi-line search keeps the last complete set of lines.)
                if best_move >= 0 && best_move != root[0] as i32 && !multi {
                    result.mv = best_move as u8;
                    result.pv = vec![best_move as u8];
                    result.partial = true;
                }
                break;
            }

            let bm = best_move as u8;
            if multi {
                lines.sort_by_key(|l: &Line| std::cmp::Reverse(l.score)); // stable
                root = lines.iter().map(|l| l.mv).collect();
            } else {
                root.retain(|&m| m != bm);
                root.insert(0, bm);
            }
            // Store the root so principal_variation can start from it.
            self.tt_store(plies, alpha, EXACT, best_move);

            result = ThinkResult {
                mv: bm,
                score: alpha,
                depth,
                plies,
                // Each line's own expected line was taken right after its
                // search, before the other moves' searches could overwrite it.
                pv: if multi { lines[0].pv.clone() } else { self.principal_variation(plies) },
                nodes: self.nodes,
                ms: elapsed(start),
                to_move,
                partial: false,
                lines,
            };
            progress(&result);

            if alpha.abs() >= MATE_BOUND && MATE - alpha.abs() <= plies {
                break; // forced result found
            }
            if alpha.abs() >= KNOWN_BOUND && depth >= 2 {
                break; // decided by separation
            }
            // Stop early when the next depth (2 more plies) won't finish.
            if let Some(t) = time_ms {
                if elapsed(start) > t * self.opts.stop_fraction {
                    break;
                }
            }
        }
        result.nodes = self.nodes;
        result.ms = elapsed(start);
        Some(result)
    }
}

/// Search on several threads (Lazy SMP + ABDADA, as the JS parallel engine).
///
/// Every thread runs an ordinary iterative-deepening search of the same
/// position; they cooperate only through the shared transposition table and
/// the "currently searching" table, which makes a thread defer a sibling
/// another thread is busy with. Every 256 nodes a thread also checks the
/// positions above it, and returns to one that another thread has finished:
/// the rest of its work there is no longer needed. Helpers search the same
/// depths as the main thread (staggering them was slower in JS). When the
/// main thread's search ends it raises the stop flag, and the deepest
/// completed result among all threads is used. With one thread this is
/// exactly `Engine`.
pub struct ParallelEngine {
    engines: Vec<Engine>,
}

impl ParallelEngine {
    pub fn new(grid: &[u8], opts: Options, threads: usize) -> ParallelEngine {
        if threads <= 1 {
            return ParallelEngine { engines: vec![Engine::new(grid, opts)] };
        }
        let shared = Shared::new(opts.tt_bits);
        let engines = (0..threads)
            .map(|t| {
                // Helpers run until stopped: no early stop of their own.
                let o = if t == 0 { opts } else { Options { stop_fraction: 1.0, ..opts } };
                Engine::with_shared(grid, o, shared.clone())
            })
            .collect();
        ParallelEngine { engines }
    }

    pub fn threads(&self) -> usize {
        self.engines.len()
    }

    /// The main thread's engine, which holds the game position.
    pub fn main(&self) -> &Engine {
        &self.engines[0]
    }

    pub fn set_position(&mut self, owner: &[u8], active: [u8; 3], to_move: usize) {
        self.engines[0].set_position(owner, active, to_move);
    }

    pub fn make_move(&mut self, c: u8) -> i32 {
        self.engines[0].make_move(c)
    }

    pub fn unmake_move(&mut self) {
        self.engines[0].unmake_move();
    }

    pub fn is_over(&self) -> bool {
        self.engines[0].is_over()
    }

    pub fn legal_moves(&self) -> Vec<u8> {
        self.engines[0].legal_moves()
    }

    pub fn counts(&self) -> [i32; 3] {
        self.engines[0].counts()
    }

    pub fn to_move(&self) -> usize {
        self.engines[0].to_move()
    }

    /// Search on all threads. Same result as `Engine::think`, with `nodes`
    /// summed over the threads and `ms` the wall time.
    pub fn think(&mut self, time_ms: Option<f64>, max_depth: i32, progress: impl FnMut(&ThinkResult)) -> Option<ThinkResult> {
        let (main, helpers) = self.engines.split_first_mut().expect("at least one engine");
        if helpers.is_empty() {
            return main.think(time_ms, max_depth, progress);
        }
        if main.is_over() {
            return None;
        }
        let shared = main.shared.clone();
        shared.stop.store(false, Relaxed);
        for h in helpers.iter_mut() {
            h.copy_position_from(main);
        }
        std::thread::scope(|s| {
            let handles: Vec<_> = helpers.iter_mut().map(|h| s.spawn(move || h.think(time_ms, max_depth, |_| {}))).collect();
            let main_result = main.think(time_ms, max_depth, progress);
            shared.stop.store(true, Relaxed);
            let mut best = main_result?;
            let (ms, mut nodes) = (best.ms, best.nodes);
            for r in handles.into_iter().filter_map(|h| h.join().expect("helper thread panicked")) {
                nodes += r.nodes;
                if r.depth > best.depth && !r.partial {
                    best = r;
                }
            }
            best.nodes = nodes;
            best.ms = ms;
            Some(best)
        })
    }

    /// Search statistics, summed over the threads.
    pub fn stats(&self) -> Stats {
        let mut s = Stats::default();
        for e in &self.engines {
            let t = &e.stats;
            for i in 0..3 {
                s.cut_at[i] += t.cut_at[i];
                s.cut_no_tt[i] += t.cut_no_tt[i];
            }
            s.lmr_research += t.lmr_research;
            s.deferred += t.deferred;
            s.interior += t.interior;
            s.no_tt_move += t.no_tt_move;
            s.no_tt_move_deep += t.no_tt_move_deep;
            s.all_nodes += t.all_nodes;
            s.etc_cuts += t.etc_cuts;
            s.probcut_cuts += t.probcut_cuts;
            s.decided_nodes += t.decided_nodes;
            s.bfs_evals += t.bfs_evals;
            s.bfs_layers += t.bfs_layers;
            s.bfs_active_words += t.bfs_active_words;
            s.bfs_regions += t.bfs_regions;
        }
        s
    }
}

/// Human-readable score from P1's perspective (describeScore in JS).
pub fn describe_score(score: i32, to_move: usize) -> String {
    let v = if to_move == P1 { score } else { -score };
    let leader = if v > 0 { 1 } else { 2 };
    let a = v.abs();
    if a >= MATE_BOUND {
        let turns = (MATE - a + 1) / 2; // ceil((MATE - a) / 2)
        return if turns == 1 {
            format!("P{leader} wins next turn")
        } else {
            format!("P{leader} wins in {turns} turns")
        };
    }
    if a >= KNOWN_BOUND {
        return format!("P{leader} wins (territory sealed)");
    }
    if a == 0 {
        return "Even".to_string();
    }
    format!("P{leader} +{a}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    fn test_grid(seed: u32) -> Vec<u8> {
        let mut rng = Mulberry32(seed);
        let mut g: Vec<u8> = (0..CELLS).map(|_| (rng.next() % NUM_COLORS as u32) as u8).collect();
        let (c1, c2) = ((HEIGHT - 1) * WIDTH, WIDTH - 1);
        if g[c1] == g[c2] {
            g[c2] = (g[c2] + 1) % NUM_COLORS as u8;
        }
        g
    }

    fn start(grid: &[u8]) -> Engine {
        let mut e = Engine::new(grid, Options::default());
        let mut owner = vec![0u8; CELLS];
        owner[(HEIGHT - 1) * WIDTH] = 1;
        owner[WIDTH - 1] = 2;
        e.set_position(&owner, [0, grid[(HEIGHT - 1) * WIDTH], grid[WIDTH - 1]], P1);
        e
    }

    const FAR: i16 = 0x7fff;

    /// The JS engine's analysis, kept as a reference: one breadth-first
    /// search per player, then compare the two distances to each region.
    fn reference_analyze(e: &Engine, adj: &[Vec<usize>]) -> (f64, Option<Proven>) {
        let w = e.w;
        let count = adj.len();
        let owned = |x: usize| ((e.own[w + x / 64] | e.own[2 * w + x / 64]) >> (x % 64)) & 1 == 1;
        let bfs = |p: usize| {
            let mut dist: Vec<i16> = (0..count).map(|x| if owned(x) { -1 } else { FAR }).collect();
            let mut queue = std::collections::VecDeque::new();
            for (x, d) in dist.iter_mut().enumerate() {
                if *d == FAR && (e.front[p * w + x / 64] >> (x % 64)) & 1 == 1 {
                    *d = 1;
                    queue.push_back(x);
                }
            }
            while let Some(x) = queue.pop_front() {
                for &n in &adj[x] {
                    if dist[n] == FAR {
                        dist[n] = dist[x] + 1;
                        queue.push_back(n);
                    }
                }
            }
            dist
        };
        let (d1, d2) = (bfs(P1), bfs(P2));
        let (mut v1, mut v2, mut only1, mut only2, mut shared) = (0, 0, 0, 0, 0);
        for x in 0..count {
            let (a, b, s) = (d1[x], d2[x], e.size[x]);
            if a < 0 {
                continue;
            }
            if a < b {
                v1 += s;
                if b == FAR { only1 += s } else { shared += s }
            } else if b < a {
                v2 += s;
                if a == FAR { only2 += s } else { shared += s }
            } else {
                shared += s;
            }
        }
        let (s1, s2) = (e.score[P1], e.score[P2]);
        let proven = if s1 + only1 >= TARGET_WIN {
            Some(Proven::Player(P1))
        } else if s2 + only2 >= TARGET_WIN {
            Some(Proven::Player(P2))
        } else if shared == 0 {
            Some(Proven::Draw)
        } else {
            None
        };
        ((s1 - s2) as f64 + e.opts.voronoi_weight * (v1 - v2) as f64, proven)
    }

    #[test]
    fn one_pass_analysis_matches_the_two_search_reference() {
        let (mut positions, mut proven) = (0, 0);
        for seed in 0..40 {
            let grid = test_grid(100 + seed);
            let adj = build_regions(&grid).adj;
            let mut e = start(&grid);
            let mut rng = Mulberry32(seed);
            // Random play to the end: reaches the late positions where
            // territory gets sealed off and results are proven.
            while !e.is_over() {
                let expected = reference_analyze(&e, &adj);
                assert_eq!(e.analyze(), expected, "seed {seed}, after {positions} positions");
                positions += 1;
                proven += expected.1.is_some() as i32;
                let moves = e.legal_moves();
                e.make_move(moves[(rng.next() % 3) as usize]);
            }
        }
        assert!(positions > 1000 && proven > 50, "{positions} positions, {proven} proven");
    }

    #[test]
    fn regions_cover_the_board() {
        let grid = test_grid(1);
        let g = build_regions(&grid);
        assert_eq!(g.size.iter().sum::<i32>(), CELLS as i32);
        for i in 0..CELLS {
            assert_eq!(g.color[g.region_of[i]], grid[i]);
        }
        for (a, list) in g.adj.iter().enumerate() {
            for &b in list {
                assert_ne!(g.color[a], g.color[b], "adjacent regions share a color");
                assert!(g.adj[b].contains(&a));
            }
        }
    }

    #[test]
    fn unmake_restores_position_and_hash() {
        let grid = test_grid(2);
        let mut e = start(&grid);
        let before = (e.own.clone(), e.front.clone(), e.score, e.active, e.h1, e.h2, e.to_move);
        let mut made = 0;
        for i in 0..20 {
            if e.is_over() {
                break;
            }
            let moves = e.legal_moves();
            e.make_move(moves[i % moves.len()]);
            made += 1;
        }
        for _ in 0..made {
            e.unmake_move();
        }
        assert_eq!(before, (e.own.clone(), e.front.clone(), e.score, e.active, e.h1, e.h2, e.to_move));
    }

    #[test]
    fn think_returns_a_legal_move_at_full_depth() {
        let grid = test_grid(3);
        let mut e = start(&grid);
        let r = e.think(None, 3, |_| {}).unwrap();
        assert!(e.legal_moves().contains(&r.mv));
        assert_eq!(r.depth, 3);
        assert_eq!(r.plies, 6);
        assert!(!r.pv.is_empty());
    }

    #[test]
    fn mate_distance_pruning_changes_speed_not_results() {
        // A few turns from the end of random games, where game ends are
        // within the search's reach: same move and score with and without.
        let mut pruned = 0;
        for seed in 0..8 {
            let grid = test_grid(60 + seed);
            let mut e = start(&grid);
            let mut rng = Mulberry32(seed);
            let mut moves = vec![];
            while !e.is_over() {
                let legal = e.legal_moves();
                let m = legal[rng.next() as usize % legal.len()];
                e.make_move(m);
                moves.push(m);
            }
            for _ in 0..8 {
                e.unmake_move();
                moves.pop();
            }
            let mut results = vec![];
            for mdp in [false, true] {
                let mut f = Engine::new(&grid, Options { mdp, ..Options::default() });
                let mut owner = vec![0u8; CELLS];
                owner[(HEIGHT - 1) * WIDTH] = 1;
                owner[WIDTH - 1] = 2;
                f.set_position(&owner, [0, grid[(HEIGHT - 1) * WIDTH], grid[WIDTH - 1]], P1);
                for &m in &moves {
                    f.make_move(m);
                }
                let r = f.think(None, 5, |_| {}).unwrap();
                results.push((r.mv, r.score, r.nodes));
            }
            assert_eq!((results[0].0, results[0].1), (results[1].0, results[1].1), "seed {seed}");
            assert!(results[1].2 <= results[0].2, "seed {seed}: more nodes with pruning");
            pruned += (results[1].2 < results[0].2) as usize;
        }
        assert!(pruned >= 1, "pruning never applied");
    }

    fn start_parallel(grid: &[u8], threads: usize) -> ParallelEngine {
        let mut e = ParallelEngine::new(grid, Options::default(), threads);
        let mut owner = vec![0u8; CELLS];
        owner[(HEIGHT - 1) * WIDTH] = 1;
        owner[WIDTH - 1] = 2;
        e.set_position(&owner, [0, grid[(HEIGHT - 1) * WIDTH], grid[WIDTH - 1]], P1);
        e
    }

    #[test]
    fn one_thread_parallel_engine_is_the_plain_engine() {
        for seed in 0..4 {
            let grid = test_grid(20 + seed);
            let a = start(&grid).think(None, 5, |_| {}).unwrap();
            let b = start_parallel(&grid, 1).think(None, 5, |_| {}).unwrap();
            assert_eq!((a.mv, a.score, a.nodes, a.pv), (b.mv, b.score, b.nodes, b.pv));
        }
    }

    #[test]
    fn parallel_search_plays_legal_moves_and_its_helpers_stop() {
        // A short game on 4 threads: every search returns a legal move,
        // timed searches end near their limit (helpers stop with the main
        // thread), and the game position stays consistent with a replay.
        let grid = test_grid(5);
        let mut e = start_parallel(&grid, 4);
        let mut replay = start(&grid);
        for ply in 0..12 {
            if e.is_over() {
                break;
            }
            let t = Instant::now();
            let r = if ply % 2 == 0 { e.think(Some(30.0), 63, |_| {}) } else { e.think(None, 4, |_| {}) }.unwrap();
            assert!(t.elapsed() < Duration::from_millis(500), "search overran: {:?}", t.elapsed());
            assert!(e.legal_moves().contains(&r.mv));
            assert!(r.nodes > 0 && r.depth >= 1);
            e.make_move(r.mv);
            replay.make_move(r.mv);
            assert_eq!((e.counts(), e.main().h1, e.main().h2), (replay.counts(), replay.h1, replay.h2));
        }
    }

    #[test]
    fn parallel_search_finds_the_same_proven_results() {
        // Late in random games, a proven result (win/loss) found by one
        // thread at a fixed depth is found by four too.
        let mut checked = 0;
        for seed in 0..6 {
            let grid = test_grid(40 + seed);
            let mut e = start(&grid);
            let mut rng = Mulberry32(seed);
            let mut moves = vec![];
            while !e.is_over() {
                let legal = e.legal_moves();
                let m = legal[rng.next() as usize % legal.len()];
                e.make_move(m);
                moves.push(m);
            }
            // Back up three turns from the end.
            for _ in 0..6 {
                e.unmake_move();
                moves.pop();
            }
            let single = e.think(None, 4, |_| {}).unwrap();
            if single.score.abs() < KNOWN_BOUND {
                continue;
            }
            let mut p = start_parallel(&grid, 4);
            for &m in &moves {
                p.make_move(m);
            }
            let multi = p.think(None, 4, |_| {}).unwrap();
            assert_eq!(single.score.signum(), multi.score.signum(), "seed {seed}");
            assert!(multi.score.abs() >= KNOWN_BOUND, "seed {seed}: {} vs {}", single.score, multi.score);
            checked += 1;
        }
        assert!(checked >= 1, "no proven positions to compare");
    }

    #[test]
    fn threads_change_speed_not_results() {
        // Without selective search, eight threads get the same score as one,
        // however they split up the work.
        for seed in 0..6 {
            let (grid, moves) = random_game(500 + seed);
            for at in [0, 10, 20] {
                let opts = Options::full_width();
                let one = replay(&grid, &moves[..at], opts).think(None, 6, |_| {}).unwrap();
                let mut e = ParallelEngine::new(&grid, opts, 8);
                e.engines[0].copy_position_from(&replay(&grid, &moves[..at], opts));
                let eight = e.think(None, 6, |_| {}).unwrap();
                assert_eq!((one.depth, one.score), (eight.depth, eight.score), "seed {seed}, after {at} moves");
            }
        }
    }

    // The tests below were the JS engine's (src/engine/search.test.js and
    // parallel.test.js), ported when the JS engine was replaced.

    thread_local! {
        /// While set, `evaluate` checks it scores with this player to move.
        pub(crate) static SCORED_ROOT: std::cell::Cell<Option<usize>> = const { std::cell::Cell::new(None) };
    }

    /// A mostly greedy random game, so it finishes; some random moves for
    /// variety. Returns the board and the moves.
    fn random_game(seed: u32) -> (Vec<u8>, Vec<u8>) {
        let grid = test_grid(seed);
        let mut e = start(&grid);
        let mut rng = Mulberry32(seed ^ 0x9e37_79b9);
        let mut moves = vec![];
        while !e.is_over() && moves.len() < 400 {
            let legal = e.legal_moves();
            let best = legal.iter().copied().fold(legal[0], |a, b| if e.gain(b) > e.gain(a) { b } else { a });
            let m = if rng.next() % 10 < 7 { best } else { legal[rng.next() as usize % legal.len()] };
            e.make_move(m);
            moves.push(m);
        }
        (grid, moves)
    }

    fn replay(grid: &[u8], moves: &[u8], opts: Options) -> Engine {
        let mut e = Engine::new(grid, opts);
        let mut owner = vec![0u8; CELLS];
        owner[(HEIGHT - 1) * WIDTH] = 1;
        owner[WIDTH - 1] = 2;
        e.set_position(&owner, [0, grid[(HEIGHT - 1) * WIDTH], grid[WIDTH - 1]], P1);
        for &m in moves {
            e.make_move(m);
        }
        e
    }

    #[test]
    fn moves_capture_exactly_what_flooding_the_cells_captures() {
        // The rules on plain cells (as board.js plays them): a move floods
        // from the mover's cells through unowned cells of the new color.
        for seed in [3, 4, 5] {
            let (grid, moves) = random_game(seed);
            let mut e = start(&grid);
            let mut owner = vec![0u8; CELLS];
            owner[(HEIGHT - 1) * WIDTH] = 1;
            owner[WIDTH - 1] = 2;
            let mut counts = [0i32; 3];
            let flood = |owner: &mut Vec<u8>, p: u8, c: u8, commit: bool| {
                let mut o = owner.clone();
                let mut stack: Vec<usize> = (0..CELLS).filter(|&i| o[i] == p).collect();
                let mut gained = 0;
                while let Some(i) = stack.pop() {
                    for n in neighbors(i) {
                        if o[n] == 0 && grid[n] == c {
                            o[n] = p;
                            gained += 1;
                            stack.push(n);
                        }
                    }
                }
                if commit {
                    *owner = o;
                }
                gained
            };
            // The starting captures from each corner.
            for p in [1u8, 2] {
                let corner = if p == 1 { (HEIGHT - 1) * WIDTH } else { WIDTH - 1 };
                counts[p as usize] = 1 + flood(&mut owner, p, grid[corner], true);
            }
            assert_eq!(e.counts(), counts);
            for &m in &moves {
                let p = e.to_move() as u8;
                for c in e.legal_moves() {
                    assert_eq!(e.gain(c), flood(&mut owner, p, c, false), "seed {seed}");
                }
                let g = flood(&mut owner, p, m, true);
                counts[p as usize] += g;
                assert_eq!(e.make_move(m), g);
                assert_eq!(e.counts(), counts);
            }
            assert!(e.is_over());
        }
    }

    #[test]
    fn sealed_territory_is_a_proven_win() {
        // Columns 0–20 blue, owned by P1, except a 6×5 purple pocket inside
        // it. Column 21 red (unowned, contested). Columns 22–39 green, owned
        // by P2. P1 has 537 cells + 30 only it can reach = 567 >= 541.
        let mut grid = vec![0u8; CELLS];
        let mut owner = vec![0u8; CELLS];
        for i in 0..CELLS {
            let (x, y) = (i % WIDTH, i / WIDTH);
            let pocket = (2..=7).contains(&x) && (10..=14).contains(&y);
            (grid[i], owner[i]) = match x {
                0..=20 if pocket => (3, 0),
                0..=20 => (0, 1),
                21 => (4, 0),
                _ => (2, 2),
            };
        }
        let mut e = Engine::new(&grid, Options::default());
        e.set_position(&owner, [0, 0, 2], P2);
        assert_eq!(e.counts()[P1], 537);
        assert_eq!(e.analyze().1, Some(Proven::Player(P1)));
        assert!(e.evaluate() < -KNOWN / 2);

        // Without the pocket it isn't decided: the red column is contested.
        for i in 0..CELLS {
            if grid[i] == 3 {
                owner[i] = 2;
            }
        }
        let mut open = Engine::new(&grid, Options::default());
        open.set_position(&owner, [0, 0, 2], P2);
        assert_eq!(open.analyze().1, None);
    }

    #[test]
    fn finds_an_immediate_winning_move() {
        let (grid, moves) = random_game(11);
        let mut e = start(&grid);
        for (i, &m) in moves.iter().enumerate() {
            let me = e.to_move();
            let winning: Vec<u8> = e.legal_moves().into_iter().filter(|&c| e.counts()[me] + e.gain(c) >= TARGET_WIN).collect();
            if !winning.is_empty() {
                let r = replay(&grid, &moves[..i], Options::default()).think(None, 1, |_| {}).unwrap();
                assert!(winning.contains(&r.mv));
                assert_eq!(r.score, MATE - 1);
                assert_eq!(describe_score(r.score, me), format!("P{me} wins next turn"));
                return;
            }
            e.make_move(m);
        }
        panic!("no position with a winning move");
    }

    /// Each of my moves' depth-1 score by plain minimax: my move, then the
    /// opponent's best reply, scored with me to move again.
    fn depth_1_scores(e: &mut Engine) -> Vec<(u8, i32)> {
        let me = e.to_move();
        let mut scores = vec![];
        for m in e.legal_moves() {
            e.make_move(m);
            let worst = if e.is_over() {
                if e.counts()[me] >= TARGET_WIN { MATE - 1 } else { 0 }
            } else {
                let mut worst = i32::MAX;
                for reply in e.legal_moves() {
                    e.make_move(reply);
                    let v = if e.counts()[3 - me] >= TARGET_WIN { -(MATE - 2) } else { e.evaluate() };
                    e.unmake_move();
                    worst = worst.min(v);
                }
                worst
            };
            e.unmake_move();
            scores.push((m, worst));
        }
        scores
    }

    #[test]
    fn depth_1_is_max_over_my_moves_of_min_over_replies() {
        // Depth 1 is the position right before my next turn.
        let (grid, moves) = random_game(21);
        for i in 0..40.min(moves.len()) {
            let mut e = replay(&grid, &moves[..i], Options::default());
            let expected = depth_1_scores(&mut e).iter().map(|&(_, s)| s).max().unwrap();
            let r = replay(&grid, &moves[..i], Options::default()).think(None, 1, |_| {}).unwrap();
            assert_eq!((r.depth, r.plies, r.score), (1, 2, expected), "position {i}");
        }
    }

    #[test]
    fn multi_pv_scores_every_move_exactly() {
        let (grid, moves) = random_game(21);
        let multi = Options { multi_pv: true, ..Options::default() };
        for i in 0..40.min(moves.len()) {
            let expected = depth_1_scores(&mut replay(&grid, &moves[..i], Options::default()));
            let r = replay(&grid, &moves[..i], multi).think(None, 1, |_| {}).unwrap();
            assert_eq!(r.lines.len(), expected.len(), "position {i}");
            for l in &r.lines {
                assert!(expected.contains(&(l.mv, l.score)), "position {i}: {l:?} vs {expected:?}");
                assert_eq!(l.pv[0], l.mv);
                assert!(l.pv.len() <= 2);
            }
            assert!(r.lines.windows(2).all(|w| w[0].score >= w[1].score), "position {i}: not sorted");
            assert_eq!((r.mv, r.score, &r.pv), (r.lines[0].mv, r.lines[0].score, &r.lines[0].pv));
        }
    }

    #[test]
    fn multi_pv_best_line_matches_the_normal_search() {
        // Without selective search both are exact: same best score.
        let (grid, moves) = random_game(25);
        for i in (0..moves.len().min(50)).step_by(5) {
            let single = replay(&grid, &moves[..i], Options::full_width()).think(None, 3, |_| {});
            let multi = replay(&grid, &moves[..i], Options { multi_pv: true, ..Options::full_width() }).think(None, 3, |_| {});
            let (Some(s), Some(m)) = (single, multi) else { continue };
            if s.score.abs() < KNOWN / 2 {
                assert_eq!(s.score, m.score, "position {i}");
            } else {
                assert_eq!(s.score.signum(), m.score.signum(), "position {i}");
            }
            assert!(m.lines.len() >= 2 && m.lines.iter().all(|l| !l.pv.is_empty()));
        }
    }

    #[test]
    fn ending_on_a_fixed_player_shares_results_between_neighboring_moves() {
        // With every search ending on P1's turn, the one after a move is part
        // of the one before it: the same score, seen from the other side.
        let (grid, moves) = random_game(26);
        let opts = Options { multi_pv: true, end_on: P1, ..Options::full_width() };
        let mut compared = 0;
        for i in (0..moves.len().min(40)).step_by(4) {
            // P1 to move, 8 plies; then P2 to move, 7 plies (3 turns and one).
            let before = replay(&grid, &moves[..i], opts).think(None, 4, |_| {}).unwrap();
            for line in &before.lines {
                let mut e = replay(&grid, &moves[..i], opts);
                e.make_move(line.mv);
                SCORED_ROOT.with(|r| r.set(Some(P1)));
                let after = e.think(None, 3, |_| {});
                SCORED_ROOT.with(|r| r.set(None));
                let Some(after) = after else { continue };
                assert_eq!((before.plies, after.plies), (8, 7));
                if line.score.abs() < KNOWN_BOUND {
                    assert_eq!(line.score, -after.score, "position {i}, move {}", line.mv);
                    compared += 1;
                }
            }
        }
        assert!(compared > 15, "only {compared} compared");
    }

    #[test]
    fn depth_2_looks_two_of_my_turns_ahead() {
        let r = start(&test_grid(22)).think(None, 2, |_| {}).unwrap();
        assert_eq!((r.depth, r.plies, r.pv.len()), (2, 4, 4));
    }

    #[test]
    fn reductions_and_pruning_score_every_position_on_the_root_players_turn() {
        let selective = [
            Options::default(),
            Options { lmr_deep_from: 5, lmr_deep2_from: 7, ..Options::default() },
            Options { lmr_log: 1.0, probcut: 4, ..Options::default() },
            Options { lmr_decided: 3, ..Options::default() },
        ];
        let (grid, moves) = random_game(24);
        for i in (0..moves.len().min(60)).step_by(3) {
            for opts in selective {
                let mut e = replay(&grid, &moves[..i], opts);
                if e.is_over() {
                    continue;
                }
                SCORED_ROOT.with(|r| r.set(Some(e.to_move())));
                let r = e.think(None, 4, |_| {});
                SCORED_ROOT.with(|r| r.set(None));
                assert!(e.legal_moves().contains(&r.unwrap().mv));
            }
        }
    }

    #[test]
    fn exact_techniques_change_speed_not_results() {
        // Null-window search and mate distance pruning, without selective
        // search: same scores (proven ones may differ in margin only).
        let (grid, moves) = random_game(23);
        let base = Options::full_width();
        let variants = [
            Options { pvs: false, ..base },
            base,
            Options { mdp: false, ..base },
        ];
        for i in 0..40.min(moves.len()) {
            let scores: Vec<i32> =
                variants.iter().map(|&o| replay(&grid, &moves[..i], o).think(None, 3, |_| {}).unwrap().score).collect();
            if scores[0].abs() < KNOWN / 2 {
                assert_eq!(scores, vec![scores[0]; scores.len()], "position {i}");
            } else {
                assert!(scores.iter().all(|s| s.signum() == scores[0].signum()), "position {i}");
            }
        }
    }

    #[test]
    fn nobody_captures_more_than_their_capacity() {
        let mut wins = 0;
        for seed in 0..12 {
            let (grid, moves) = random_game(300 + seed);
            for from in (0..moves.len()).step_by(3) {
                let mut e = replay(&grid, &moves[..from], Options::default());
                // What each player could own 1..=6 of their moves from here.
                let limits = [P1, P2].map(|p| (1..=6).map(|n| e.capacity(p, n)).collect::<Vec<_>>());
                let mut made = [0; 2];
                for &m in moves[from..].iter().take(12) {
                    let p = e.to_move();
                    e.make_move(m);
                    let n = made[p - 1];
                    made[p - 1] += 1;
                    let ((limit, win), cells) = (limits[p - 1][n], e.counts()[p]);
                    if cells >= TARGET_WIN {
                        assert!(win.is_some_and(|k| k <= n as i32 + 1), "seed {seed}, from {from}: an unforeseen win");
                        wins += 1;
                    } else {
                        assert!(win.is_some() || cells <= limit, "seed {seed}, from {from}: {cells} > {limit}");
                    }
                }
            }
        }
        assert!(wins > 10, "only {wins} wins checked");
    }

    #[test]
    fn capture_limit_changes_speed_not_results() {
        // Without selective search, late in the game: same score, margin
        // included, and fewer positions.
        let mut nodes = [0, 0];
        for seed in 0..6 {
            let (grid, moves) = random_game(400 + seed);
            for back in [6, 9, 12, 16, 20] {
                let at = &moves[..moves.len() - back];
                let [with, without] = [true, false].map(|capture_limit| {
                    let r = replay(&grid, at, Options { capture_limit, ..Options::full_width() }).think(None, 5, |_| {}).unwrap();
                    nodes[!capture_limit as usize] += r.nodes;
                    r.score
                });
                assert_eq!(with, without, "seed {seed}, {back} moves from the end");
            }
        }
        assert!(nodes[0] < nodes[1], "nothing was cut: {nodes:?}");
    }

    #[test]
    fn torn_table_entries_are_rejected() {
        // Threads write entries without locks; an entry with one writer's
        // key and another's value must not match.
        let mut e = start(&test_grid(9));
        e.tt_store(4, 123, EXACT, 1);
        assert_eq!(e.tt_probe().map(|(_, v)| v), Some(123));
        let i = (e.h1 & e.shared.tt_mask) as usize;
        let torn = TtEntry { val: 77, ..e.shared.load(i) };
        e.shared.put(i, torn);
        assert_eq!(e.tt_probe(), None);
    }
}
