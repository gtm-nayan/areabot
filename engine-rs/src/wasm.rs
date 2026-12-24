//! WebAssembly interface, used by `src/engine/wasm-engine.js`.
//!
//! The module is built with shared memory (see `scripts/build-wasm.sh`), so
//! every thread of a search is a separate instance of this module, in its
//! own Web Worker (or Node worker), over the same memory. Rust can't start
//! threads here; the JS side starts the workers, gives each instance its own
//! stack and thread-local storage, and hands it the address of the shared
//! transposition table. Values cross the boundary as plain numbers and
//! addresses in that memory.

use crate::{Engine, Options, Shared, ThinkResult, CELLS, NUM_COLORS, P1, P2};
use std::sync::atomic::Ordering::Relaxed;
use std::sync::Arc;

#[link(wasm_import_module = "env")]
extern "C" {
    /// `performance.now()` of the calling thread.
    fn host_now() -> f64;
    /// A depth finished; its result is in the engine's result block.
    fn host_progress(result: *const f64);
    /// Print a message (panics) on the calling thread's console.
    fn host_log(text: *const u8, len: usize);
    /// Nonzero once the host wants the running search stopped.
    fn host_cancelled() -> u32;
}

pub(crate) fn now_ms() -> f64 {
    unsafe { host_now() }
}

pub(crate) fn cancelled() -> bool {
    unsafe { host_cancelled() != 0 }
}

/// Longest principal variation reported.
const MAX_PV: usize = 64;
/// Most lines reported (one per legal move).
const MAX_LINES: usize = 3;
/// Result block: found, move, score, depth, plies, to move, partial, nodes,
/// ms, pv length, the pv (MAX_PV slots); then the number of lines and, for
/// each, move, score, pv length and pv. Read by wasm-engine.js.
const LINE_LEN: usize = 3 + MAX_PV;
const LINES_AT: usize = 10 + MAX_PV;
const RESULT_LEN: usize = LINES_AT + 1 + MAX_LINES * LINE_LEN;

/// One thread's engine and the block its results are written to.
pub struct Handle {
    engine: Engine,
    result: [f64; RESULT_LEN],
}

fn write_result(out: &mut [f64; RESULT_LEN], r: Option<&ThinkResult>) {
    out.fill(0.0);
    let Some(r) = r else { return };
    let pv = &r.pv[..r.pv.len().min(MAX_PV)];
    out[..10].copy_from_slice(&[
        1.0,
        r.mv as f64,
        r.score as f64,
        r.depth as f64,
        r.plies as f64,
        r.to_move as f64,
        r.partial as u8 as f64,
        r.nodes as f64,
        r.ms,
        pv.len() as f64,
    ]);
    for (o, &m) in out[10..].iter_mut().zip(pv) {
        *o = m as f64;
    }
    let lines = &r.lines[..r.lines.len().min(MAX_LINES)];
    out[LINES_AT] = lines.len() as f64;
    for (block, line) in out[LINES_AT + 1..].chunks_mut(LINE_LEN).zip(lines) {
        let pv = &line.pv[..line.pv.len().min(MAX_PV)];
        block[..3].copy_from_slice(&[line.mv as f64, line.score as f64, pv.len() as f64]);
        for (o, &m) in block[3..].iter_mut().zip(pv) {
            *o = m as f64;
        }
    }
}

fn install_panic_hook() {
    std::panic::set_hook(Box::new(|info| {
        let text = info.to_string();
        unsafe { host_log(text.as_ptr(), text.len()) };
    }));
}

/// Memory for the caller to fill (grids, owner arrays).
#[no_mangle]
pub extern "C" fn areabot_alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

#[no_mangle]
pub unsafe extern "C" fn areabot_free(p: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(p, 0, len));
}

/// The table and stop flag a parallel search shares; 2^tt_bits entries.
#[no_mangle]
pub extern "C" fn shared_new(tt_bits: u32) -> *const Shared {
    install_panic_hook();
    Arc::into_raw(Shared::new(tt_bits))
}

#[no_mangle]
pub unsafe extern "C" fn shared_set_stop(shared: *const Shared, stop: u32) {
    (*shared).stop.store(stop != 0, Relaxed);
}

/// Release the caller's reference (engines hold their own).
#[no_mangle]
pub unsafe extern "C" fn shared_free(shared: *const Shared) {
    drop(Arc::from_raw(shared));
}

/// An engine for `grid` (CELLS color indices). With `shared` null it is a
/// plain single-threaded engine with its own table of 2^tt_bits entries (0:
/// the default size); otherwise one thread of a parallel search, using the
/// shared table, and a helper if `helper` is set (helpers run until stopped).
#[no_mangle]
pub unsafe extern "C" fn engine_new(grid: *const u8, shared: *const Shared, helper: u32, tt_bits: u32) -> *mut Handle {
    install_panic_hook();
    let grid = std::slice::from_raw_parts(grid, CELLS);
    let opts = Options::default();
    let engine = if shared.is_null() {
        let tt_bits = if tt_bits == 0 { opts.tt_bits } else { tt_bits };
        Engine::new(grid, Options { tt_bits, ..opts })
    } else {
        Arc::increment_strong_count(shared);
        let shared = Arc::from_raw(shared);
        let opts = if helper != 0 { Options { stop_fraction: 1.0, ..opts } } else { opts };
        Engine::with_shared(grid, opts, shared)
    };
    Box::into_raw(Box::new(Handle { engine, result: [0.0; RESULT_LEN] }))
}

#[no_mangle]
pub unsafe extern "C" fn engine_free(h: *mut Handle) {
    drop(Box::from_raw(h));
}

/// Load a position: owner per cell (0 none, 1, 2), each player's active
/// color, and the side to move.
#[no_mangle]
pub unsafe extern "C" fn engine_set_position(h: *mut Handle, owner: *const u8, active1: u32, active2: u32, to_move: u32) {
    let owner = std::slice::from_raw_parts(owner, CELLS);
    let mut active = [0u8; 3];
    active[P1] = active1 as u8;
    active[P2] = active2 as u8;
    debug_assert!(active[P1] < NUM_COLORS as u8 && active[P2] < NUM_COLORS as u8);
    (*h).engine.set_position(owner, active, to_move as usize);
}

#[no_mangle]
pub unsafe extern "C" fn engine_is_over(h: *const Handle) -> u32 {
    (*h).engine.is_over() as u32
}

/// Search for up to `time_ms` (negative: no limit) and `max_depth` full
/// turns; `multi_pv` and `end_on` are the engine options of those names.
/// Returns the result block (found = 0 if the game is over). With `report`
/// set, calls `host_progress` after each depth.
#[no_mangle]
pub unsafe extern "C" fn engine_think(h: *mut Handle, time_ms: f64, max_depth: i32, report: u32, multi_pv: u32, end_on: u32) -> *const f64 {
    let Handle { engine, result } = &mut *h;
    engine.opts.multi_pv = multi_pv != 0;
    engine.opts.end_on = end_on as usize;
    let time = (time_ms >= 0.0).then_some(time_ms);
    // Progress goes to the same block as the final result.
    let r = engine.think(time, max_depth, |r| {
        if report != 0 {
            write_result(result, Some(r));
            host_progress(result.as_ptr());
        }
    });
    write_result(result, r.as_ref());
    result.as_ptr()
}
