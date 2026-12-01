// Vite builds the page, the library and the library's worker (a chunk of its own, with the engine and
// the tokenizer inside it), exactly as in examples/vanilla. The development server is started by
// scripts/serve.mjs in middleware mode, behind the HTTP (localhost) and HTTPS (network) servers.
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));
const repository = fileURLToPath(new URL('../..', import.meta.url));

export default defineConfig({
  root,
  // The page is served from the root of the demo; in a build, its files stay relative to it.
  base: '/',
  appType: 'spa',
  // JSX without @vitejs/plugin-react: the plugin injects an inline script (the React refresh
  // preamble), and the strict CSP of docs/guides/security.md forbids inline scripts. The demo
  // reloads the page through the server's own watcher (scripts/serve.mjs, SSE) when a file changes.
  esbuild: { jsx: 'automatic' },
  server: {
    // The page imports the library from packages/ (a workspace package outside this folder).
    fs: { allow: [repository] },
  },
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true },
});
