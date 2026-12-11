import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { WorldManifest } from './manifest.ts';

/** The parts of a glTF JSON the world code reads. */
export interface GltfJson {
  asset: { version: string; extras?: { title?: string; author?: string; license?: string; source?: string } };
  nodes?: { name?: string; mesh?: number; children?: number[] }[];
  meshes?: unknown[];
  [k: string]: unknown;
}

export type SlotState = 'ready' | 'missing' | 'changed' | 'no-credit' | 'wrong-licence';
export interface SlotStatus {
  /** The slot id, or "" for a file that matches no slot. */
  slot: string;
  state: SlotState;
  file?: string;
  message: string;
}

/** Reads the header and JSON chunk of a .glb without loading its binary chunk. */
export async function readGlbJson(file: string): Promise<GltfJson> {
  const fh = await open(file, 'r');
  try {
    const head = Buffer.alloc(20);
    await fh.read(head, 0, 20, 0);
    if (head.toString('latin1', 0, 4) !== 'glTF') throw new Error(`${file} is not a .glb file`);
    const len = head.readUInt32LE(12);
    if (head.toString('latin1', 16, 20) !== 'JSON') throw new Error(`${file} has no JSON chunk first`);
    const body = Buffer.alloc(len);
    await fh.read(body, 0, len, 20);
    return JSON.parse(body.toString('utf8')) as GltfJson;
  } finally {
    await fh.close();
  }
}

export async function sha256File(file: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk as Buffer);
  return h.digest('hex');
}

/** .glb (and glTF .gltf/.zip, to point them back to the GLB download) files in the inbox and up to two folders below it (a Sketchfab original-format download nests in source/). */
async function findGlbs(dir: string, depth = 0): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, e.name);
    const kind = e.isSymbolicLink() ? await stat(p).catch(() => null) : e;
    if (!kind) continue;
    if (kind.isDirectory() && depth < 2) out.push(...(await findGlbs(p, depth + 1)));
    else if (kind.isFile() && /\.(glb|gltf|zip)$/i.test(e.name)) out.push(p);
  }
  return out;
}

/** "CC-BY-4.0 (http://...)" → "CC-BY-4.0". */
function licenceId(text: string | undefined): string {
  return (text ?? '').trim().split(/\s+/)[0] ?? '';
}

/**
 * Matches the inbox's downloads to the manifest's slots by the Sketchfab link stored inside each GLB (so renamed files
 * still match), then checks the licence and the SHA-256 the recipe was tested on. Files without credit data (Sketchfab's
 * "original format" downloads) are reported on their own.
 */
export async function scanInbox(dir: string, manifest: WorldManifest): Promise<SlotStatus[]> {
  const bySource = new Map<string, { file: string; license: string }>();
  const stray: SlotStatus[] = [];
  for (const file of await findGlbs(dir)) {
    if (!file.toLowerCase().endsWith('.glb')) {
      stray.push({
        slot: '',
        state: 'no-credit',
        file,
        message: `${file} is a glTF zip or .gltf file, which the world can't read. On the model's Sketchfab page, click Download 3D Model and download the GLB version instead.`,
      });
      continue;
    }
    let json: GltfJson;
    try {
      json = await readGlbJson(file);
    } catch (err) {
      stray.push({ slot: '', state: 'no-credit', file, message: `${file} could not be read: ${(err as Error).message}` });
      continue;
    }
    const src = json.asset.extras?.source;
    if (!src) {
      stray.push({
        slot: '',
        state: 'no-credit',
        file,
        message:
          `${file} has no Sketchfab credit inside (it looks like an "original format" download). On the model's Sketchfab ` +
          'page, click Download 3D Model and download the GLB version instead.',
      });
      continue;
    }
    if (!bySource.has(src)) bySource.set(src, { file, license: licenceId(json.asset.extras?.license) });
  }
  const out: SlotStatus[] = [];
  for (const slot of manifest.slots) {
    if (slot.kind === 'rider') continue; // downloaded by the plugin itself (rocketbox.ts)
    const hit = bySource.get(slot.source);
    if (!hit) {
      out.push({ slot: slot.id, state: 'missing', message: `Not in ${dir}: download "${slot.title}" (GLB) from ${slot.source}` });
      continue;
    }
    if (hit.license !== slot.license) {
      out.push({
        slot: slot.id,
        state: 'wrong-licence',
        file: hit.file,
        message: `${hit.file} says its licence is ${hit.license || 'unknown'}, not ${slot.license}: it cannot be used.`,
      });
      continue;
    }
    const sha = await sha256File(hit.file);
    if (sha !== slot.sha256) {
      out.push({
        slot: slot.id,
        state: 'changed',
        file: hit.file,
        message: `${hit.file} differs from the one the recipe was tested on (its author may have updated it). Not installed until its recipe is checked again.`,
      });
      continue;
    }
    out.push({ slot: slot.id, state: 'ready', file: hit.file, message: `${slot.title}: ready` });
  }
  return [...out, ...stray];
}
