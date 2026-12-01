// Vite builds the page and the library's worker (new Worker(new URL('./worker.js', import.meta.url)))
// as a chunk of its own, with the engine and the tokenizer inside it.
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: { target: 'es2022', outDir: 'dist/vite', emptyOutDir: true },
  worker: { format: 'es' },
});
