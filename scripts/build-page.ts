/**
 * Builds the render page (dist/render-page/) and the bakery script (dist/bake/bake.js) without ever leaving dist/
 * empty: both are built into a staging folder, checked, then swapped into place with renames. A render or bake that
 * is running meanwhile (for example a Codex session using the plugin from this folder) keeps working.
 *
 *   node scripts/build-page.ts        (npm run build:page)
 */
import { existsSync, statSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The files the renderer and the bakery load; install-codex.ps1 checks the same two. */
export const BUILD_OUTPUTS = ['render-page/index.html', 'bake/bake.js'] as const;

/** Throws unless every build output exists and is not empty under distDir. */
export function verifyBuild(distDir: string): string[] {
  const missing = BUILD_OUTPUTS.filter((rel) => {
    const f = path.join(distDir, rel);
    return !existsSync(f) || statSync(f).size === 0;
  });
  if (missing.length) throw new Error(`The build is incomplete: missing ${missing.map((m) => path.join(distDir, m)).join(', ')}`);
  return BUILD_OUTPUTS.map((rel) => path.join(distDir, rel));
}

async function swapIn(staged: string, target: string): Promise<void> {
  const old = `${target}.old-${randomUUID().slice(0, 8)}`;
  for (let attempt = 0; ; attempt++) {
    try {
      if (existsSync(target)) await rename(target, old);
      await rename(staged, target);
      break;
    } catch (err) {
      // Windows refuses to rename a folder while a file in it is open: wait briefly and retry.
      if (attempt >= 8) throw new Error(`Could not replace ${target}: ${(err as Error).message}. Close what is using it and build again.`);
      if (!existsSync(target) && existsSync(old)) await rename(old, target).catch(() => {});
      await new Promise((r) => setTimeout(r, 100 * 2 ** Math.min(attempt, 4)));
    }
  }
  await rm(old, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}

/** Builds both bundles into dist/ (or distDir), atomically per bundle. Returns the output files. */
export async function buildPages(opts: { distDir?: string; quiet?: boolean } = {}): Promise<string[]> {
  const distDir = opts.distDir ?? path.join(ROOT, 'dist');
  const stage = path.join(distDir, `.staging-${randomUUID().slice(0, 8)}`);
  await mkdir(stage, { recursive: true });
  try {
    const logLevel = opts.quiet ? 'error' : 'warn';
    await build({ configFile: path.join(ROOT, 'vite.config.ts'), logLevel, build: { outDir: path.join(stage, 'render-page'), emptyOutDir: true } });
    await build({ configFile: path.join(ROOT, 'vite.bake.config.ts'), logLevel, build: { outDir: path.join(stage, 'bake'), emptyOutDir: true } });
    verifyBuild(stage);
    for (const dir of ['render-page', 'bake']) await swapIn(path.join(stage, dir), path.join(distDir, dir));
    return verifyBuild(distDir);
  } finally {
    await rm(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const files = await buildPages();
    for (const f of files) console.log(`built ${path.relative(ROOT, f)} (${Math.round(statSync(f).size / 1024)} KB)`);
  } catch (err) {
    console.error(`build:page failed: ${(err as Error).message}`);
    process.exit(1);
  }
}
