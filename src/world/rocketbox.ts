import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sha256File } from './inbox.ts';
import type { WorldSlot } from './manifest.ts';

/**
 * J's body comes from Microsoft Rocketbox (MIT, on GitHub), so the plugin downloads it itself: each file pinned by commit
 * and SHA-256, kept in the cache only when it matches, and not downloaded again once it is there.
 */

export class WorldFetchError extends Error {}

const RAW = 'https://raw.githubusercontent.com';

function repoOf(source: string): string {
  const m = source.match(/github\.com\/([^/]+\/[^/#?]+)/);
  if (!m) throw new WorldFetchError(`${source} is not a GitHub repository link`);
  return m[1]!.replace(/\.git$/, '');
}

/** Downloads the rider slot's pinned files into cacheDir (once); returns repo path → local file. */
export async function fetchRocketbox(slot: WorldSlot, cacheDir: string, deps: { fetch?: typeof fetch } = {}): Promise<Record<string, string>> {
  const get = deps.fetch ?? fetch;
  if (!slot.files || !slot.commit) throw new WorldFetchError(`Slot "${slot.id}" has no pinned files.`);
  const repo = repoOf(slot.source);
  const out: Record<string, string> = {};
  for (const f of slot.files) {
    const file = path.join(cacheDir, slot.commit, ...f.path.split('/'));
    out[f.path] = file;
    if (existsSync(file) && (await sha256File(file)) === f.sha256) continue;
    await mkdir(path.dirname(file), { recursive: true });
    const url = `${RAW}/${repo}/${slot.commit}/${f.path.split('/').map(encodeURIComponent).join('/')}`;
    let body: Buffer;
    try {
      const res = await get(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      body = Buffer.from(await res.arrayBuffer());
    } catch (err) {
      throw new WorldFetchError(`Could not download ${f.path} from GitHub (${(err as Error).message}). Check the internet connection and run world_install again.`);
    }
    if (createHash('sha256').update(body).digest('hex') !== f.sha256) {
      throw new WorldFetchError(`${f.path} differs from the pinned Rocketbox file (commit ${slot.commit}): not used.`);
    }
    const part = `${file}.part`;
    await writeFile(part, body);
    await rename(part, file).catch(async (err) => {
      await rm(part, { force: true });
      throw err;
    });
  }
  return out;
}
