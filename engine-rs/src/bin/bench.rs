//! Search benchmark for the native engine.
//!
//! Fixed depth, on the 16 bench positions, with the same output as the
//! WebAssembly benchmark (scripts/bench-wasm.js) so the two can be diffed:
//!
//!   cargo run --release --manifest-path engine-rs/Cargo.toml --bin bench -- \
//!     test-cases/bench-positions.txt [--depth D] [--full-width]
//!
//! Timed, printing each depth as it completes:
//!
//!   ... --bin bench -- test-cases/close-p2-first.json --time 60000 [--all-time] [--tt-bits B] [--pos K]
//!
//! --depth counts full turns (default 8). --time MS searches each position
//! for up to MS milliseconds; like the app, the engine doesn't start a depth
//! after 40% of the time, unless --all-time. --tt-bits B sets the
//! transposition table to 2^B entries (default 20, as in JS). --pos K runs
//! only the K-th position (1-based). --threads T searches on T threads
//! (ParallelEngine); times are then wall-clock, node counts summed over the
//! threads, and results no longer exactly repeatable.
//!
//! Positions: a game record (.json, like test-cases/*.json: grid, moves and
//! optionally first), or lines of `board round toMove active1 active2 grid
//! owner` (grid: color letters, owner: one digit per cell).

use areabot_engine::{
    build_regions, describe_score, grid_from_str, Options, ParallelEngine, Stats, ThinkResult, CELLS,
    COLOR_LETTERS, COLOR_NAMES, HEIGHT, WIDTH,
};
use std::process::exit;

struct Position {
    label: String,
    grid: Vec<u8>,
    owner: Vec<u8>,
    active: [u8; 3],
    to_move: usize,
    moves: Vec<u8>,
}

/// A JSON string or number field, as JSON.stringify writes it.
fn json_field<'a>(text: &'a str, key: &str) -> Option<&'a str> {
    let pat = format!("\"{key}\"");
    let rest = text[text.find(&pat)? + pat.len()..].trim_start().strip_prefix(':')?.trim_start();
    match rest.strip_prefix('"') {
        Some(s) => s.find('"').map(|j| &s[..j]),
        None => Some(&rest[..rest.find(|c: char| !c.is_ascii_digit()).unwrap_or(rest.len())]),
    }
}

fn load(file: &str, text: &str) -> Vec<Position> {
    let num = |s: &str| s.parse::<usize>().expect("bad number in position");
    if file.ends_with(".json") {
        let grid = grid_from_str(json_field(text, "grid").expect("record has no grid")).expect("bad grid");
        let first = json_field(text, "first").map_or(1, num);
        let letter = |ch: u8| COLOR_LETTERS.iter().position(|&l| l == ch).expect("bad move letter") as u8;
        let moves = json_field(text, "moves").unwrap_or("").bytes().map(letter).collect();
        // The start position: each player owns their corner's region.
        let (c1, c2) = ((HEIGHT - 1) * WIDTH, WIDTH - 1);
        let mut owner = vec![0u8; CELLS];
        owner[c1] = 1;
        owner[c2] = 2;
        return vec![Position { label: file.to_string(), active: [0, grid[c1], grid[c2]], grid, owner, to_move: first, moves }];
    }
    text.lines()
        .filter(|l| !l.trim().is_empty())
        .map(|line| {
            let f: Vec<&str> = line.split_whitespace().collect();
            let [board, round, to_move, a1, a2, grid, owner] = f[..] else {
                eprintln!("bad position line: {line}");
                exit(1);
            };
            let owner: Vec<u8> = owner.bytes().map(|b| b - b'0').collect();
            assert_eq!(owner.len(), CELLS, "owner string must have {CELLS} digits");
            Position {
                label: format!("board {board} round {:>2}", num(round)),
                grid: grid_from_str(grid).expect("bad grid"),
                owner,
                active: [0, num(a1) as u8, num(a2) as u8],
                to_move: num(to_move),
                moves: Vec::new(),
            }
        })
        .collect()
}

/// The expected line, one "mover/reply" pair per turn.
fn line(pv: &[u8]) -> String {
    pv.chunks(2)
        .map(|t| t.iter().map(|&c| COLOR_NAMES[c as usize]).collect::<Vec<_>>().join("/"))
        .collect::<Vec<_>>()
        .join("  ")
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let flag = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1));
    let has = |name: &str| args.iter().any(|a| a == name);
    let Some(file) = args.first().filter(|a| !a.starts_with("--")) else {
        eprintln!("usage: bench POSITIONS [--depth D] [--full-width] [--time MS] [--all-time] [--tt-bits B] [--pos K] [--threads T]");
        exit(2);
    };
    let parse = |name: &str| flag(name).map(|v| v.parse::<f64>().unwrap_or_else(|_| panic!("{name} must be a number")));
    let time_ms = parse("--time");
    let depth = parse("--depth").map_or(if time_ms.is_some() { 63 } else { 8 }, |d| d as i32);
    let mut opts = if has("--full-width") { Options::full_width() } else { Options::default() };
    // --opts name=value,...: any engine option (see Options::set).
    for kv in flag("--opts").map_or("", |s| s.as_str()).split(',').filter(|s| !s.is_empty()) {
        let (k, v) = kv.split_once('=').unwrap_or((kv, ""));
        opts.set(k, v).unwrap_or_else(|e| {
            eprintln!("{e}");
            exit(2);
        });
    }
    if let Some(b) = parse("--tt-bits") {
        opts.tt_bits = b as u32;
    }
    if has("--all-time") {
        opts.stop_fraction = 1.0;
    }
    let text = std::fs::read_to_string(file).unwrap_or_else(|e| {
        eprintln!("cannot read {file}: {e}");
        exit(1);
    });
    let mut positions = load(file, &text);
    if let Some(k) = parse("--pos") {
        positions = positions.into_iter().skip(k as usize - 1).take(1).collect();
    }

    let threads = parse("--threads").map_or(1, |t| t.max(1.0) as usize);
    let on_threads = if threads > 1 { format!(", {threads} threads") } else { String::new() };
    let tt_mb = (12u64 << opts.tt_bits) as f64 / 1e6;
    match time_ms {
        None => println!(
            "depth {depth} (full turns), rust{}{on_threads}",
            if opts.lmr_depth == 0 { ", full width" } else { "" }
        ),
        Some(t) => println!(
            "{:.0} s per position, transposition table 2^{} entries ({tt_mb:.0} MB){}{on_threads}",
            t / 1000.0,
            opts.tt_bits,
            if opts.stop_fraction >= 1.0 { ", using all the time" } else { "" }
        ),
    }
    let (mut total_nodes, mut total_ms, mut exact_ms) = (0u64, 0i64, 0f64);
    let mut stats = Stats::default();
    for p in &positions {
        let mut e = ParallelEngine::new(&p.grid, opts, threads);
        e.set_position(&p.owner, p.active, p.to_move);
        for &m in &p.moves {
            e.make_move(m);
        }
        if time_ms.is_some() {
            println!("\n{}: P{} to move; line shows the mover/reply per turn", p.label, p.to_move);
        }
        let progress = |r: &ThinkResult| {
            if time_ms.is_some() {
                println!(
                    "depth {:>2}  {:<28} {:>12} nodes {:>7.1} s  {}",
                    r.depth,
                    describe_score(r.score, r.to_move),
                    r.nodes,
                    r.ms / 1000.0,
                    line(&r.pv)
                );
            }
        };
        let r = e.think(time_ms, depth, progress).expect("position is already over");
        let ms = r.ms.round() as i64;
        total_nodes += r.nodes;
        total_ms += ms;
        exact_ms += r.ms;
        let s = &e.stats();
        for i in 0..3 {
            stats.cut_at[i] += s.cut_at[i];
            stats.cut_no_tt[i] += s.cut_no_tt[i];
        }
        stats.lmr_research += s.lmr_research;
        stats.deferred += s.deferred;
        stats.interior += s.interior;
        stats.no_tt_move += s.no_tt_move;
        stats.no_tt_move_deep += s.no_tt_move_deep;
        stats.all_nodes += s.all_nodes;
        stats.etc_cuts += s.etc_cuts;
        stats.decided_nodes += s.decided_nodes;
        stats.bfs_evals += s.bfs_evals;
        stats.bfs_layers += s.bfs_layers;
        stats.bfs_active_words += s.bfs_active_words;
        stats.bfs_regions += s.bfs_regions;
        if time_ms.is_some() {
            println!(
                "best {} at depth {}{}: {} nodes in {:.1} s ({:.0}k nodes/s)",
                COLOR_NAMES[r.mv as usize],
                r.depth,
                if r.partial { " (changed during the next depth)" } else { "" },
                r.nodes,
                r.ms / 1000.0,
                r.nodes as f64 / r.ms.max(1e-9)
            );
            continue;
        }
        println!(
            "{}: {:>9} nodes {:>6}ms  depth {}  {}  {}",
            p.label,
            r.nodes,
            ms,
            r.depth,
            describe_score(r.score, r.to_move),
            COLOR_NAMES[r.mv as usize]
        );
    }
    if time_ms.is_some() {
        return;
    }
    let cuts: u64 = stats.cut_at.iter().sum::<u64>().max(1);
    let pct: Vec<String> = stats.cut_at.iter().map(|&c| format!("{:.1}%", 100.0 * c as f64 / cuts as f64)).collect();
    println!(
        "beta cutoffs by move: {}  lmr re-searches {}{}",
        pct.join(" / "),
        stats.lmr_research,
        if threads > 1 { format!("  deferred (ABDADA) {}", stats.deferred) } else { String::new() }
    );
    if has("--stats") {
        let share = |a: u64, b: u64| 100.0 * a as f64 / b.max(1) as f64;
        let no_tt_cuts: u64 = stats.cut_no_tt.iter().sum();
        println!(
            "interior nodes {}: {:.1}% searched every move; {:.1}% had no table move ({} of them 3+ rounds deep)",
            stats.interior,
            share(stats.all_nodes, stats.interior),
            share(stats.no_tt_move, stats.interior),
            stats.no_tt_move_deep
        );
        println!(
            "cutoffs without a table move, by move: {:.1}% / {:.1}% / {:.1}%;  etc cutoffs {}",
            share(stats.cut_no_tt[0], no_tt_cuts),
            share(stats.cut_no_tt[1], no_tt_cuts),
            share(stats.cut_no_tt[2], no_tt_cuts),
            stats.etc_cuts
        );
        println!(
            "nodes searched around a proven result: {} ({:.1}% of interior nodes)",
            stats.decided_nodes,
            share(stats.decided_nodes, stats.interior)
        );
        if stats.bfs_evals > 0 {
            let per = |x: u64| x as f64 / stats.bfs_evals as f64;
            println!(
                "per evaluation: {:.1} layers, {:.1} active words of {} per layer, {:.0} regions visited",
                per(stats.bfs_layers),
                stats.bfs_active_words as f64 / stats.bfs_layers.max(1) as f64,
                positions.first().map_or(0, |p| build_regions(&p.grid).count.div_ceil(64)),
                per(stats.bfs_regions)
            );
        }
    }
    println!(
        "total: {total_nodes} nodes, {total_ms}ms  ({:.0}k nodes/s)",
        total_nodes as f64 / exact_ms.max(1e-9)
    );
}
