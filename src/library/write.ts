import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { assertSafeId, libraryDir } from '../config.ts';
import { AssetMetaSchema, assetDir, type AssetMeta } from './read.ts';

export function slugify(text: string, fallback = 'asset'): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return slug || fallback;
}

async function exists(p: string): Promise<boolean> {
  return stat(p).then(
    () => true,
    () => false,
  );
}

/** First free library id "<slug>-NN" for `base`. */
export async function nextAssetId(base: string): Promise<string> {
  const slug = slugify(base);
  for (let n = 1; n < 100; n++) {
    const id = `${slug}-${String(n).padStart(2, '0')}`;
    if (!(await exists(assetDir(id)))) return id;
  }
  throw new Error(`Too many assets named "${slug}"; pick a more specific name`);
}

/**
 * Writes an asset folder atomically: everything goes into library/.tmp-<id>-<pid>, which is renamed into place
 * only when complete. A crash never leaves a half asset that search or scenes could pick up.
 */
export async function installAsset(id: string, meta: AssetMeta, files: Record<string, Buffer>): Promise<string> {
  assertSafeId(id, 'asset id');
  const final = assetDir(id);
  if (await exists(final)) throw new Error(`Asset "${id}" already exists in the library`);
  const valid = AssetMetaSchema.parse({ ...meta, id });
  await mkdir(libraryDir(), { recursive: true });
  const tmp = path.join(libraryDir(), `.tmp-${id}-${randomUUID()}`);
  await mkdir(tmp);
  try {
    for (const [name, bytes] of Object.entries(files)) {
      if (name.includes('/') || name.includes('\\') || name.startsWith('.') || name === 'meta.json') {
        throw new Error(`Invalid asset file name "${name}"`);
      }
      await writeFile(path.join(tmp, name), bytes);
    }
    await writeFile(path.join(tmp, 'meta.json'), JSON.stringify(valid, null, 2) + '\n', 'utf8');
    await rename(tmp, final);
  } catch (err) {
    await rm(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    throw err;
  }
  return final;
}

/** Updates fields of an installed asset's meta.json. */
export async function updateMeta(id: string, patch: Partial<AssetMeta>): Promise<AssetMeta> {
  const file = path.join(assetDir(id), 'meta.json');
  const meta = AssetMetaSchema.parse({ ...JSON.parse(await readFile(file, 'utf8')), ...patch, id });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(meta, null, 2) + '\n', 'utf8');
  await rename(tmp, file);
  return meta;
}

/** Every valid asset in the library (temp folders and unreadable metas are skipped). */
export async function listAssets(): Promise<AssetMeta[]> {
  let names: string[];
  try {
    names = await readdir(libraryDir());
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  const out: AssetMeta[] = [];
  for (const name of names.sort()) {
    if (name.startsWith('.')) continue;
    try {
      const meta = AssetMetaSchema.parse(JSON.parse(await readFile(path.join(libraryDir(), name, 'meta.json'), 'utf8')));
      if (meta.id === name) out.push(meta);
    } catch {
      // Not an asset folder, or a broken one: validate_scene reports broken assets when a scene uses them.
    }
  }
  return out;
}
