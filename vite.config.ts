import { defineConfig } from 'vitest/config';
import solid from '@solidjs/vite-plugin';

// Cross-origin isolation lets the page use shared memory, which the
// engine's multi-threaded WebAssembly build needs (src/engine/wasm-engine.ts).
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
  plugins: [solid()],
  build: {
    outDir: 'dist',
    rolldownOptions: {
      input: { home: 'index.html', play: 'play.html', analysis: 'analysis.html' },
    },
  },
  server: { headers: isolation },
  preview: { headers: isolation },
  worker: { format: 'es' },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node', // the tests cover the logic, not the components
    testTimeout: 30000, // CI machines can be slow
  },
});
