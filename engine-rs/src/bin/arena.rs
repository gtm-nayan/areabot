//! Self-play arena for the Rust engine: two option sets play each other,
//! several games at a time, every opening played twice with sides swapped.
//!
//!   cargo run --release --bin arena -- A B [--board FILE.json | --boards FILE]
//!       [--pairs N] [--time MS | --depth D] [--opening K] [--seed S] [--jobs J]
//!
//! A and B are engine options as `name=value,...` (see Options::set); `-` or
//! an empty string is the default engine. A player may also set its own
//! `depth=D`, `time=MS` or `threads=T` (parallel search; the default --jobs
//! then shrinks so games x threads fits the CPU). --board plays every game on one
//! board, a record like test-cases/close-p2-first.json with its first mover
//! (`first`), each pair from a different random opening of --opening plies
//! (default 6). --boards takes one board per line (grid letters; P1 first),
//! cycled over the pairs. --time is milliseconds per move; the engine stops
//! starting new depths at 40% of it, as in the app. --jobs is how many games
//! run at once (default: CPU count - 2).
//!
//! The report is A's net margin (cells, its score minus B's, summed over the
//! two games of a pair) per pair, ± its standard error. A pair split 1-1 was
//! decided by the board, not the engines; the net margin still says which
//! engine did better on it.

use areabot_engine::{grid_from_str, Options, ParallelEngine, CELLS, HEIGHT, P1, P2, WIDTH};
use std::process::exit;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::Instant;

/// Same generator as the JS arena (mulberry32).
struct Rng(u32);
impl Rng {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b79f5);
        let mut t = (self.0 ^ (self.0 >> 15)).wrapping_mul(1 | self.0);
        t = (t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t))) ^ t;
        (t ^ (t >> 14)) as f64 / 4294967296.0
    }
}

#[derive(Clone)]
struct Setup {
    grid: Vec<u8>,
    first: usize,
    opening: Vec<u8>,
}

struct GameResult {
    /// Cells for (A, B).
    a: i32,
    b: i32,
    plies: usize,
    /// Average completed depth for (A, B).
    depth_a: f64,
    depth_b: f64,
}

fn start_engine(s: &Setup, opts: Options, threads: usize) -> ParallelEngine {
    let (c1, c2) = ((HEIGHT - 1) * WIDTH, WIDTH - 1);
    let mut owner = vec![0u8; CELLS];
    owner[c1] = 1;
    owner[c2] = 2;
    let mut e = ParallelEngine::new(&s.grid, opts, threads);
    e.set_position(&owner, [0, s.grid[c1], s.grid[c2]], s.first);
    for &m in &s.opening {
        e.make_move(m);
    }
    e
}

#[derive(Clone, Copy)]
struct Limit {
    time_ms: Option<f64>,
    depth: i32,
    threads: usize,
}

/// One game; `a_seat` is the player (P1/P2) that A plays.
fn play(s: &Setup, a: (Options, Limit), b: (Options, Limit), a_seat: usize) -> GameResult {
    let mut engines = [None, None, None];
    let mut limits = [a.1; 3];
    engines[a_seat] = Some(start_engine(s, a.0, a.1.threads));
    engines[3 - a_seat] = Some(start_engine(s, b.0, b.1.threads));
    limits[3 - a_seat] = b.1;
    let mut moves = s.opening.len();
    let (mut sum, mut n) = ([0.0f64; 3], [0usize; 3]);
    loop {
        let p = engines[P1].as_ref().unwrap();
        if p.is_over() || moves > 400 {
            break;
        }
        let side = p.to_move();
        let lim = limits[side];
        let r = engines[side].as_mut().unwrap().think(lim.time_ms, lim.depth, |_| {}).expect("game not over");
        sum[side] += r.depth as f64;
        n[side] += 1;
        for e in engines.iter_mut().flatten() {
            e.make_move(r.mv);
        }
        moves += 1;
    }
    let c = engines[P1].as_ref().unwrap().counts();
    let avg = |p: usize| sum[p] / n[p].max(1) as f64;
    GameResult { a: c[a_seat], b: c[3 - a_seat], plies: moves, depth_a: avg(a_seat), depth_b: avg(3 - a_seat) }
}

/// Random first moves from a setup, as a list of colors.
fn random_opening(grid: &[u8], first: usize, plies: usize, rng: &mut Rng) -> Vec<u8> {
    let s = Setup { grid: grid.to_vec(), first, opening: vec![] };
    let mut e = start_engine(&s, Options { tt_bits: 4, ..Options::default() }, 1);
    let mut seq = vec![];
    while seq.len() < plies && !e.is_over() {
        let legal = e.legal_moves();
        let m = legal[(rng.next() * legal.len() as f64) as usize];
        e.make_move(m);
        seq.push(m);
    }
    seq
}

fn json_field<'a>(text: &'a str, key: &str) -> Option<&'a str> {
    let pat = format!("\"{key}\"");
    let rest = text[text.find(&pat)? + pat.len()..].trim_start().strip_prefix(':')?.trim_start();
    match rest.strip_prefix('"') {
        Some(s) => s.find('"').map(|j| &s[..j]),
        None => Some(&rest[..rest.find(|c: char| !c.is_ascii_digit()).unwrap_or(rest.len())]),
    }
}

fn main() {
    // A bare "--" (pnpm passes it through from `pnpm arena -- …`) separates nothing here.
    let args: Vec<String> = std::env::args().skip(1).filter(|a| a != "--").collect();
    let flag = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned();
    let num = |name: &str, def: f64| flag(name).map_or(def, |v| v.parse().unwrap_or_else(|_| panic!("{name}: number")));
    let names: Vec<&String> =
        args.iter().enumerate().filter(|(i, a)| !a.starts_with("--") && (*i == 0 || !args[i - 1].starts_with("--"))).map(|(_, a)| a).collect();
    if names.len() != 2 {
        eprintln!("usage: arena A B [--board FILE.json | --boards FILE] [--pairs N] [--time MS | --depth D] [--opening K] [--seed S] [--jobs J]");
        exit(2);
    }
    let spec = |s: &str| if s == "-" { String::new() } else { s.to_string() };
    let (sa, sb) = (spec(names[0]), spec(names[1]));
    let pairs = num("--pairs", 40.0) as usize;
    let time_ms = flag("--time").map(|v| v.parse::<f64>().expect("--time: number"));
    let depth = num("--depth", if time_ms.is_some() { 63.0 } else { 6.0 }) as i32;
    // A player's spec may also set its own depth=D, time=MS or threads=T.
    let parse = |s: &str| {
        let mut lim = Limit { time_ms, depth, threads: 1 };
        let rest: Vec<&str> = s
            .split(',')
            .filter(|kv| match kv.split_once('=') {
                Some(("depth", v)) => {
                    lim.depth = v.parse().expect("depth=D");
                    false
                }
                Some(("time", v)) => {
                    lim.time_ms = Some(v.parse().expect("time=MS"));
                    false
                }
                Some(("threads", v)) => {
                    lim.threads = v.parse::<usize>().expect("threads=T").max(1);
                    false
                }
                _ => true,
            })
            .collect();
        let o = Options::parse(&rest.join(",")).unwrap_or_else(|e| {
            eprintln!("{e}");
            exit(2)
        });
        (o, lim)
    };
    let (oa, ob) = (parse(&sa), parse(&sb));
    let opening_plies = num("--opening", 6.0) as usize;
    let mut rng = Rng(num("--seed", 1.0) as u32);
    let cpus = std::thread::available_parallelism().map_or(4, |n| n.get());
    let per_game = oa.1.threads.max(ob.1.threads);
    let jobs = num("--jobs", (cpus.saturating_sub(2) / per_game) as f64).max(1.0) as usize;

    // Boards: one record (random openings) or a list (cycled).
    let mut boards: Vec<(Vec<u8>, usize)> = vec![];
    if let Some(f) = flag("--board") {
        let text = std::fs::read_to_string(&f).unwrap_or_else(|e| panic!("{f}: {e}"));
        let grid = grid_from_str(json_field(&text, "grid").expect("no grid")).expect("bad grid");
        boards.push((grid, json_field(&text, "first").map_or(P1, |v| v.parse().unwrap())));
    } else if let Some(f) = flag("--boards") {
        let text = std::fs::read_to_string(&f).unwrap_or_else(|e| panic!("{f}: {e}"));
        for l in text.lines().filter(|l| !l.trim().is_empty()) {
            boards.push((grid_from_str(l.trim()).expect("bad grid"), P1));
        }
    } else {
        eprintln!("give --board FILE.json or --boards FILE");
        exit(2);
    }
    let mut used = std::collections::HashSet::new();
    let setups: Vec<Setup> = (0..pairs)
        .map(|i| {
            let (grid, first) = &boards[i % boards.len()];
            let mut opening = vec![];
            for _ in 0..100 {
                opening = random_opening(grid, *first, opening_plies, &mut rng);
                if used.insert((i % boards.len(), opening.clone())) {
                    break;
                }
            }
            Setup { grid: grid.clone(), first: *first, opening }
        })
        .collect();

    let label = |s: &str| if s.is_empty() { "default".to_string() } else { s.to_string() };
    let limit = time_ms.map_or(format!("fixed depth {depth}"), |t| format!("{t} ms/move"));
    println!(
        "A = {}  vs  B = {}\n{pairs} pairs ({} board{}, {opening_plies}-ply random openings), sides swapped, {limit}, {jobs} games at a time",
        label(&sa),
        label(&sb),
        boards.len(),
        if boards.len() == 1 { "" } else { "s" }
    );

    // Each pair's two games are separate jobs.
    let next = AtomicUsize::new(0);
    let results: Mutex<Vec<Option<GameResult>>> = Mutex::new((0..2 * pairs).map(|_| None).collect());
    let start = Instant::now();
    std::thread::scope(|scope| {
        for _ in 0..jobs {
            scope.spawn(|| loop {
                let j = next.fetch_add(1, Ordering::Relaxed);
                if j >= 2 * pairs {
                    break;
                }
                let a_seat = if j % 2 == 0 { P1 } else { P2 };
                let r = play(&setups[j / 2], oa, ob, a_seat);
                results.lock().unwrap()[j] = Some(r);
            });
        }
    });

    let res: Vec<GameResult> = results.into_inner().unwrap().into_iter().map(Option::unwrap).collect();
    let (mut both, mut split, mut lost, mut other) = (0, 0, 0, 0);
    let (mut better, mut worse) = (0, 0);
    let mut margins = vec![];
    let (mut da, mut db, mut plies) = (0.0, 0.0, 0usize);
    for p in 0..pairs {
        let (g1, g2) = (&res[2 * p], &res[2 * p + 1]);
        let pts = |g: &GameResult| if g.a > g.b { 1.0 } else if g.a < g.b { 0.0 } else { 0.5 };
        match pts(g1) + pts(g2) {
            x if x == 2.0 => both += 1,
            x if x == 0.0 => lost += 1,
            x if x == 1.0 && pts(g1) != 0.5 => split += 1,
            _ => other += 1,
        }
        let m = (g1.a - g1.b + g2.a - g2.b) as f64;
        if m > 0.0 {
            better += 1;
        } else if m < 0.0 {
            worse += 1;
        }
        margins.push(m);
        da += g1.depth_a + g2.depth_a;
        db += g1.depth_b + g2.depth_b;
        plies += g1.plies + g2.plies;
    }
    let n = pairs as f64;
    let mean = margins.iter().sum::<f64>() / n;
    let var = margins.iter().map(|m| (m - mean).powi(2)).sum::<f64>() / (n - 1.0).max(1.0);
    let se = (var / n).sqrt();
    println!(
        "pairs: A won both {both}, split {split}, B won both {lost}{}",
        if other > 0 { format!(", with draws {other}") } else { String::new() }
    );
    println!("pairs by net margin: A better {better}, B better {worse}, even {}", pairs - better - worse);
    println!(
        "A net margin per pair: {mean:+.1} ± {se:.1} (z = {:.2})",
        if se > 0.0 { mean / se } else { 0.0 }
    );
    println!(
        "average depth A {:.2}, B {:.2};  {:.0} plies/game;  {:.0} s",
        da / (2.0 * n),
        db / (2.0 * n),
        plies as f64 / (2.0 * n),
        start.elapsed().as_secs_f64()
    );
}
