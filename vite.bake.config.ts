import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Builds the bakery script (render-page/bake.ts) as one IIFE file, dist/bake/bake.js, injected into an offline page. */
export default defineConfig({
  logLevel: 'warn',
  build: {
    outDir: path.join(here, 'dist', 'bake'),
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    lib: {
      entry: path.join(here, 'render-page', 'bake.ts'),
      formats: ['iife'],
      name: 'shortsmithBake',
      fileName: () => 'bake.js',
    },
  },
});
