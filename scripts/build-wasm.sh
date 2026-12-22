#!/bin/sh
# Build the Rust engine (engine-rs) as WebAssembly for the app and the Node
# tests, in two variants:
#
#   src/engine/areabot.wasm         multi-threaded: shared memory + atomics
#   src/engine/areabot-single.wasm  one thread, for pages that aren't
#                                   cross-origin isolated (no shared memory)
#
# Stable Rust has no WebAssembly standard library with atomics, so this
# rebuilds std on a nightly toolchain that has its source (rust-src). Set
# AREABOT_WASM_TOOLCHAIN to use another one.
#
# JS creates the memory (src/engine/wasm-engine.ts) with the sizes below;
# keep INITIAL_PAGES and MAX_PAGES there in step.
set -e
cd "$(dirname "$0")/.."

TOOLCHAIN="${AREABOT_WASM_TOOLCHAIN:-nightly-2026-01-01}"
INITIAL_BYTES=16777216   # 256 pages of 64 KiB
MAX_BYTES=536870912      # 8192 pages
COMMON="-C target-feature=+bulk-memory,+mutable-globals,+simd128 -C link-arg=--import-memory \
-C link-arg=--initial-memory=$INITIAL_BYTES -C link-arg=--max-memory=$MAX_BYTES"

build() { # target dir, output file, extra rustflags
  RUSTFLAGS="$COMMON $3" cargo "+$TOOLCHAIN" rustc --quiet --manifest-path engine-rs/Cargo.toml \
    --lib --release --target wasm32-unknown-unknown --target-dir "engine-rs/target/$1" \
    -Z build-std=std,panic_abort --crate-type cdylib
  cp "engine-rs/target/$1/wasm32-unknown-unknown/release/areabot_engine.wasm" "src/engine/$2"
}

# Each thread's instance gets its own stack and thread-local storage from
# JS, which needs these exported.
build wasm-threads areabot.wasm "-C target-feature=+atomics -C link-arg=--shared-memory \
-C link-arg=--export=__stack_pointer -C link-arg=--export=__wasm_init_tls \
-C link-arg=--export=__tls_size -C link-arg=--export=__tls_align"
build wasm-single areabot-single.wasm ""
