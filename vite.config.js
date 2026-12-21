import { defineConfig } from 'vite';

// Cross-origin isolation lets the page use shared memory, which the
// engine's multi-threaded WebAssembly build needs (src/engine/wasm-engine.js).
// Without these headers the single-threaded build runs instead. Hosts that
// can't send them (GitHub Pages) get them from public/coi-serviceworker.js.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  root: '.',
  // Relative asset URLs, so the build works under any path (GitHub Pages
  // serves a project at https://<user>.github.io/<repo>/).
  base: './',
  publicDir: 'public',
  build: {
    outDir: 'dist',
    rollupOptions: {
      input: { home: 'index.html', play: 'play.html', analysis: 'analysis.html' },
    },
  },
  server: { headers: isolation },
  preview: { headers: isolation },
  worker: { format: 'es' },
  test: {
    include: ['src/**/*.test.js'],
  },
});
