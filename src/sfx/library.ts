import { execFile } from 'node:child_process';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { assertSafeId, workspaceRoot } from '../config.ts';
import { slugify } from '../library/write.ts';
import { ffmpegPath } from '../render/encode.ts';
import { encodeWav, SEED_SOUNDS, SR, synthesize } from './synth.ts';

const run = promisify(execFile);

export const SFX_CATEGORIES = ['impact', 'whoosh', 'pop', 'ui', 'ambience', 'foley'] as const;

export const SfxMetaSchema = z.object({
  id: z.string(),
  name: z.string(),
  tags: z.array(z.string()),
  category: z.enum(SFX_CATEGORIES),
  license: z.string().min(1),
  source: z.string(),
  sourceUrl: z.string().optional(),
  durationSec: z.number().nonnegative(),
});
export type SfxMeta = z.infer<typeof SfxMetaSchema>;

/** ~/shortsmith/sfx: one folder per sound, holding sound.wav and meta.json. */
export function sfxDir(): string {
  return path.join(workspaceRoot(), 'sfx');
}

async function exists(p: string): Promise<boolean> {
  return stat(p).then(
    () => true,
    () => false,
  );
}

async function install(meta: SfxMeta, wav: Buffer): Promise<void> {
  const dir = path.join(sfxDir(), meta.id);
  const tmp = path.join(sfxDir(), `.${meta.id}.${randomUUID()}.tmp`);
  await mkdir(tmp, { recursive: true });
  await writeFile(path.join(tmp, 'sound.wav'), wav);
  await writeFile(path.join(tmp, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
  await rm(dir, { recursive: true, force: true });
  await rename(tmp, dir);
}

/** Installs each seed sound whose folder is missing. Existing folders (and the user's edits to them) are left alone. */
export async function ensureSeedSfx(): Promise<void> {
  await mkdir(sfxDir(), { recursive: true });
  for (const s of SEED_SOUNDS) {
    if (await exists(path.join(sfxDir(), s.id, 'meta.json'))) continue;
    const samples = synthesize(s.id, 1);
    await install(
      { ...s, license: 'CC0-1.0', source: 'shortsmith', durationSec: Number((samples.length / SR).toFixed(3)) },
      encodeWav(samples),
    );
  }
}

export async function listSfx(): Promise<SfxMeta[]> {
  await ensureSeedSfx();
  const out: SfxMeta[] = [];
  for (const name of (await readdir(sfxDir())).sort()) {
    if (name.startsWith('.')) continue;
    try {
      out.push(SfxMetaSchema.parse(JSON.parse(await readFile(path.join(sfxDir(), name, 'meta.json'), 'utf8'))));
    } catch {
      // A folder without a valid meta.json is not a sound.
    }
  }
  return out;
}

export async function readSfx(id: string): Promise<{ meta: SfxMeta; file: string }> {
  assertSafeId(id, 'sound id');
  await ensureSeedSfx();
  const dir = path.join(sfxDir(), id);
  let meta: SfxMeta;
  try {
    meta = SfxMetaSchema.parse(JSON.parse(await readFile(path.join(dir, 'meta.json'), 'utf8')));
  } catch {
    throw new Error(`Unknown sound "${id}": find one with sfx_search`);
  }
  return { meta, file: path.join(dir, 'sound.wav') };
}

/** True if a sound with this id is in the library. */
export async function hasSfx(id: string): Promise<boolean> {
  try {
    await readSfx(id);
    return true;
  } catch {
    return false;
  }
}

export interface SfxHit extends SfxMeta {
  file: string;
}

/** Ranks sounds by how many query words match their id, name, tags and category; an empty query lists them all. */
export async function searchSfx(q: { query?: string; category?: string }): Promise<SfxHit[]> {
  const tokens = (q.query ?? '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const scored = (await listSfx())
    .filter((m) => !q.category || m.category === q.category)
    .map((m) => {
      const hay = [m.id, m.name, m.category, ...m.tags].join(' ').toLowerCase();
      const words = new Set(hay.split(/[^a-z0-9]+/));
      const score = tokens.reduce((s, t) => s + (words.has(t) ? 2 : hay.includes(t) ? 1 : 0), 0);
      return { m, score };
    })
    .filter((x) => tokens.length === 0 || x.score > 0)
    .sort((a, b) => b.score - a.score || a.m.id.localeCompare(b.m.id));
  return scored.map(({ m }) => ({ ...m, file: path.join(sfxDir(), m.id, 'sound.wav') }));
}

/** Seconds of audio in a PCM WAV (reads the fmt and data chunks). */
function wavDuration(buf: Buffer): number {
  let off = 12;
  let byteRate = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') byteRate = buf.readUInt32LE(off + 16);
    if (id === 'data') return byteRate ? Math.min(size, buf.length - off - 8) / byteRate : 0;
    off += 8 + size + (size % 2);
  }
  return 0;
}

const IMPORTABLE = ['.wav', '.mp3', '.ogg', '.flac', '.m4a'];

export interface SfxImportInput {
  path: string;
  name: string;
  tags: string[];
  category: (typeof SFX_CATEGORIES)[number];
  license: string;
  sourceUrl?: string;
}

/** Converts a sound the user downloaded (an absolute path) to a 48 kHz mono WAV and adds it to the library. */
export async function importSfx(input: SfxImportInput): Promise<SfxMeta> {
  if (!path.isAbsolute(input.path)) throw new Error(`Give the sound's absolute path (got "${input.path}")`);
  const ext = path.extname(input.path).toLowerCase();
  if (!IMPORTABLE.includes(ext)) throw new Error(`Unsupported sound file "${path.basename(input.path)}": use ${IMPORTABLE.join(', ')}`);
  const st = await stat(input.path).catch(() => null);
  if (!st?.isFile()) throw new Error(`Sound file not found: ${input.path}`);
  if (!input.license.trim()) throw new Error('Record the licence of the sound (for example CC0-1.0)');
  await ensureSeedSfx();
  const base = slugify(input.name, 'sound');
  let id = base;
  for (let n = 2; await exists(path.join(sfxDir(), id)); n++) id = `${base}-${n}`;
  const tmp = path.join(sfxDir(), `.${id}.${randomUUID()}.wav`);
  try {
    await run(
      ffmpegPath(),
      ['-hide_banner', '-loglevel', 'error', '-y', '-i', input.path, '-vn', '-map_metadata', '-1', '-ac', '1', '-ar', String(SR), '-c:a', 'pcm_s16le', '-f', 'wav', tmp],
      { windowsHide: true },
    );
    const wav = await readFile(tmp);
    const meta: SfxMeta = {
      id,
      name: input.name,
      tags: input.tags,
      category: input.category,
      license: input.license,
      source: 'import',
      ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}),
      durationSec: Number(wavDuration(wav).toFixed(3)),
    };
    await install(meta, wav);
    return meta;
  } catch (err) {
    throw new Error(`Could not import ${path.basename(input.path)}: ${(err as Error).message.split('\n')[0]}`);
  } finally {
    await rm(tmp, { force: true });
  }
}
