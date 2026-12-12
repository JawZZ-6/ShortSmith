import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { POLYHAVEN_API, USER_AGENT } from '../assets/polyhaven.ts';
import { workspaceRoot } from '../config.ts';
import { readZip } from '../util/zip.ts';
import type { MaterialSlot } from './build/materials.ts';

/**
 * Real materials for kit parts (design 2026-12-10 quality gate §4): CC0 PBR texture sets from ambientCG, and a dark
 * studio HDRI from Poly Haven for metal reflections, downloaded once per computer at the asset step (asset_build_kit),
 * never during a preview or a render. Sets chosen by eye 2026-12-11.
 */
export const KIT_TEXTURE_SETS: Partial<Record<MaterialSlot, string>> = {
  'cast-aluminium': 'Metal050C',
  'machined-aluminium': 'Metal050B',
  'forged-steel': 'Metal009',
  chrome: 'Metal049A',
  'black-oxide': 'Metal046B',
  brass: 'Metal048A',
};
export const STUDIO_HDRI = 'studio_small_03';
export type MapName = 'color' | 'normal' | 'roughness';
const MAPS: Record<MapName, string> = { color: 'Color', normal: 'NormalGL', roughness: 'Roughness' };

export function materialsDir(): string {
  return path.join(workspaceRoot(), 'materials');
}
export const studioHdriPath = () => path.join(materialsDir(), `${STUDIO_HDRI}_1k.hdr`);
const acgUrl = (id: string) => `https://ambientcg.com/get?file=${id}_1K-JPG.zip`;
const setReady = (id: string) => (Object.keys(MAPS) as MapName[]).every((m) => existsSync(path.join(materialsDir(), id, `${m}.jpg`)));

/** This computer's kit material files by slot, and what is still missing (set ids, or the HDRI's id). */
export function kitMaterialFiles(): { slots: Partial<Record<MaterialSlot, Record<MapName, string>>>; hdri: string | null; missing: string[] } {
  const slots: Partial<Record<MaterialSlot, Record<MapName, string>>> = {};
  const missing: string[] = [];
  for (const [slot, id] of Object.entries(KIT_TEXTURE_SETS) as [MaterialSlot, string][]) {
    if (!setReady(id)) {
      missing.push(id);
      continue;
    }
    slots[slot] = Object.fromEntries((Object.keys(MAPS) as MapName[]).map((m) => [m, path.join(materialsDir(), id, `${m}.jpg`)])) as Record<MapName, string>;
  }
  const hdri = existsSync(studioHdriPath()) ? studioHdriPath() : null;
  if (!hdri) missing.push(STUDIO_HDRI);
  return { slots, hdri, missing };
}

export const NEEDS_MATERIALS =
  'Kit machines need their real materials, downloaded once per computer: run asset_build_kit again for this machine (it ' +
  'downloads the free CC0 textures from ambientCG and the studio lighting from Poly Haven), then preview again.';

/** Writes a file so a crash never leaves a half-written one under its final name. */
async function writeAtomic(file: string, data: Buffer | string): Promise<void> {
  const tmp = `${file}.part`;
  await writeFile(tmp, data);
  await rename(tmp, file);
}

type Get = (url: string, what: string) => Promise<Response>;

/** A downloader that explains a failure in plain words: `rerun` says which step to run again (asset_build_kit, ...). */
export function downloader(rerun: string, what: string, deps: { fetch?: typeof fetch } = {}): Get {
  const doFetch = deps.fetch ?? fetch;
  return async (url: string, item: string): Promise<Response> => {
    let res: Response;
    try {
      res = await doFetch(url, { headers: { 'user-agent': USER_AGENT } });
    } catch (err) {
      throw new Error(
        `Downloading ${item} failed (${(err as Error).message}). This step needs the internet once per computer to fetch ` +
          `${what}; check the connection and run ${rerun} again.`,
      );
    }
    if (!res.ok) throw new Error(`Downloading ${item} failed (${res.status} from ${new URL(url).host}); run ${rerun} again later.`);
    return res;
  };
}

/** Downloads one ambientCG set (1K JPG: colour, normal, roughness) into materials/<id>/ unless it is there; true if it downloaded. */
export async function ensureAcgSet(id: string, get: Get): Promise<boolean> {
  if (setReady(id)) return false;
  const zip = readZip(Buffer.from(await (await get(acgUrl(id), `the ${id} texture set from ambientCG`)).arrayBuffer()));
  const dir = path.join(materialsDir(), id);
  await mkdir(dir, { recursive: true });
  const files: [MapName, Buffer][] = (Object.entries(MAPS) as [MapName, string][]).map(([m, suffix]) => {
    const entry = zip.get(`${id}_1K-JPG_${suffix}.jpg`);
    if (!entry) throw new Error(`The ${id} texture set from ambientCG has no ${suffix} map (${id}_1K-JPG_${suffix}.jpg)`);
    return [m, entry];
  });
  for (const [m, data] of files) await writeAtomic(path.join(dir, `${m}.jpg`), data);
  await writeAtomic(path.join(dir, 'source.json'), JSON.stringify({ id, url: acgUrl(id), page: `https://ambientcg.com/a/${id}`, license: 'CC0-1.0' }, null, 1));
  return true;
}

/** The files of an ambientCG set on this computer (null until downloaded). */
export function acgSetFiles(id: string): Record<MapName, string> | null {
  if (!setReady(id)) return null;
  return Object.fromEntries((Object.keys(MAPS) as MapName[]).map((m) => [m, path.join(materialsDir(), id, `${m}.jpg`)])) as Record<MapName, string>;
}

/** Downloads a Poly Haven HDRI at a resolution to `file` unless it is there (size and md5 checked); true if it downloaded. */
export async function ensurePolyHdri(id: string, res: '1k' | '2k' | '4k', file: string, get: Get, rerun: string): Promise<boolean> {
  if (existsSync(file)) return false;
  const info = (await (await get(`${POLYHAVEN_API}/files/${id}`, `the ${id} HDRI list from Poly Haven`)).json()) as {
    hdri?: Record<string, { hdr?: { url: string; size?: number; md5?: string } }>;
  };
  const ref = info.hdri?.[res]?.hdr;
  if (!ref) throw new Error(`Poly Haven has no ${res} HDR file for ${id}`);
  const buf = Buffer.from(await (await get(ref.url, `the ${id} HDRI from Poly Haven`)).arrayBuffer());
  if (ref.size !== undefined && buf.length !== ref.size) throw new Error(`The ${id} download was incomplete (${buf.length} of ${ref.size} bytes); run ${rerun} again.`);
  if (ref.md5 && createHash('md5').update(buf).digest('hex') !== ref.md5) throw new Error(`The ${id} download is corrupt; run ${rerun} again.`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeAtomic(file, buf);
  return true;
}

/** Downloads the texture sets and the studio HDRI this computer does not have yet. Returns what it downloaded. */
export async function ensureKitMaterials(deps: { fetch?: typeof fetch } = {}): Promise<{ downloaded: string[] }> {
  const get = downloader('asset_build_kit', "the kit's free textures from ambientCG and the studio lighting from Poly Haven", deps);
  const downloaded: string[] = [];
  for (const id of new Set(Object.values(KIT_TEXTURE_SETS) as string[])) if (await ensureAcgSet(id, get)) downloaded.push(id);
  if (await ensurePolyHdri(STUDIO_HDRI, '1k', studioHdriPath(), get, 'asset_build_kit')) downloaded.push(STUDIO_HDRI);
  return { downloaded };
}
