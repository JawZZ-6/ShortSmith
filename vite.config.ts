import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Builds the browser render page to dist/render-page/ (served by the Playwright renderer). */
export default defineConfig({
  root: path.join(here, 'render-page'),
  base: './',
  logLevel: 'warn',
  build: {
    outDir: path.join(here, 'dist', 'render-page'),
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    assetsInlineLimit: 0,
  },
});
