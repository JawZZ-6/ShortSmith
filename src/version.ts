import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Keeps the running server and the built render page / bakery (dist/) in step. The build writes dist/build.json: the
 * source files the bundles were made from and a hash of their contents. The server hashes the same files when it
 * starts, which is the code it loaded. A render then refuses to run when the two differ, with the fix, instead of
 * rendering wrong poses: an MCP client keeps a server running for hours while dist/ can be rebuilt under it.
 */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export interface BuildInfo {
  hash: string;
  sources: string[];
  builtAt: string;
}

/** Hash of the given source files (paths relative to root, '/' separators) as they are on disk now. */
export function hashSources(root: string, sources: string[]): string {
  const h = createHash('sha256');
  for (const rel of [...sources].sort()) {
    h.update(rel).update('\0');
    try {
      h.update(readFileSync(path.join(root, rel)));
    } catch {
      h.update('<missing>');
    }
    h.update('\0');
  }
  return h.digest('hex');
}

function readBuild(distDir: string): BuildInfo | null {
  const f = path.join(distDir, 'build.json');
  if (!existsSync(f)) return null;
  try {
    const b = JSON.parse(readFileSync(f, 'utf8')) as BuildInfo;
    return typeof b.hash === 'string' && Array.isArray(b.sources) ? b : null;
  } catch {
    return null;
  }
}

export const UPDATED_MESSAGE =
  'shortsmith was updated (the render page was rebuilt) after this server started, so the server and the page no longer match. ' +
  'Restart Codex (or your MCP client) so it starts the new server, then try again. If you updated the plugin, also rerun ' +
  'scripts/install-codex.ps1 so Codex copies the new skills.';
export const STALE_MESSAGE =
  'The render page in dist/ was built from different code than this server runs. Run "npm run build:page" in the shortsmith ' +
  'folder, then restart Codex (or your MCP client).';

export interface BuildGuard {
  /** Throws UPDATED_MESSAGE or STALE_MESSAGE when the server and dist/ differ; does nothing when dist/ has no build.json. */
  check(): void;
  info(): { version: string; server: string | null; page: string | null; upToDate: boolean; problem?: string };
}

export function createBuildGuard(root = ROOT, distDir = path.join(root, 'dist')): BuildGuard {
  const atStart = readBuild(distDir);
  // What this server loaded: the bundle's sources as they were on disk when it started.
  const serverHash = atStart ? hashSources(root, atStart.sources) : null;
  let version = '0.0.0';
  try {
    version = (JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string }).version;
  } catch {
    /* keep the default */
  }
  const problem = (): { page: BuildInfo | null; message?: string } => {
    const page = readBuild(distDir);
    if (!page) return { page };
    if (atStart && page.hash !== atStart.hash) return { page, message: UPDATED_MESSAGE };
    const server = serverHash ?? hashSources(root, page.sources);
    if (page.hash !== server) return { page, message: STALE_MESSAGE };
    return { page };
  };
  return {
    check() {
      const p = problem();
      if (p.message) throw new Error(p.message);
    },
    info() {
      const p = problem();
      return {
        version,
        server: serverHash?.slice(0, 8) ?? null,
        page: p.page?.hash.slice(0, 8) ?? null,
        upToDate: !p.message,
        ...(p.message ? { problem: p.message } : {}),
      };
    },
  };
}

/** The guard of this process, created when the server loads (the moment its code was read). */
export const buildGuard = createBuildGuard();
