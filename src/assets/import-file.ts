import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { AssetMeta } from '../library/read.ts';
import { importModel } from './importer.ts';
import type { Bakery } from './bakery.ts';

const MODEL_EXT = ['.glb', '.gltf', '.fbx'];
const TEXTURE_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.tga', '.bmp'];
const MAX_TOTAL = 400 * 1024 * 1024;

async function isFile(p: string): Promise<boolean> {
  return stat(p).then(
    (s) => s.isFile(),
    () => false,
  );
}

/** A side file of a .gltf, which must be a relative path inside the .gltf's own folder. */
function sideFile(dir: string, uri: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(uri) || path.isAbsolute(uri) || uri.startsWith('/') || uri.startsWith('\\')) {
    throw new Error(`the glTF references "${uri}", which is not a relative file next to it (outside its folder)`);
  }
  const rel = decodeURIComponent(uri).replace(/\\/g, '/');
  const abs = path.resolve(dir, rel);
  const inside = path.relative(dir, abs);
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) throw new Error(`the glTF references "${uri}", which is outside its folder`);
  return abs;
}

/**
 * Reads a model the user points at (an absolute path to .glb, .gltf or .fbx) with the files it needs:
 * a .gltf's buffers and images (only from inside its folder), an .fbx's textures (image files in the same folder).
 */
export async function collectImportFiles(file: string): Promise<{ main: string; files: Record<string, Buffer> }> {
  if (!path.isAbsolute(file)) throw new Error(`Give the model's absolute path (got "${file}")`);
  const ext = path.extname(file).toLowerCase();
  if (!MODEL_EXT.includes(ext)) throw new Error(`Unsupported model "${path.basename(file)}": import a .glb, .gltf or .fbx file`);
  if (!(await isFile(file))) throw new Error(`Model file not found: ${file}`);
  const dir = path.dirname(file);
  const main = path.basename(file);
  const files: Record<string, Buffer> = { [main]: await readFile(file) };
  let total = files[main].length;
  const add = async (key: string, abs: string) => {
    if (files[key]) return;
    if (!(await isFile(abs))) throw new Error(`the model needs "${key}", which is not next to it`);
    files[key] = await readFile(abs);
    total += files[key].length;
    if (total > MAX_TOTAL) throw new Error('the model and its files are larger than 400 MB');
  };
  if (ext === '.gltf') {
    let json: { buffers?: { uri?: string }[]; images?: { uri?: string }[] };
    try {
      json = JSON.parse(files[main].toString('utf8'));
    } catch (err) {
      throw new Error(`"${main}" is not valid glTF JSON: ${(err as Error).message}`);
    }
    for (const ref of [...(json.buffers ?? []), ...(json.images ?? [])]) {
      if (!ref.uri || ref.uri.startsWith('data:')) continue;
      const abs = sideFile(dir, ref.uri);
      await add(path.relative(dir, abs).replace(/\\/g, '/'), abs);
    }
  } else if (ext === '.fbx') {
    // Only the images the FBX names (by base name, any case), never every image in the folder: an FBX often sits in
    // Downloads next to the user's photos. Textures embedded in the FBX need no files at all.
    const wanted = referencedImages(files[main]);
    for (const name of await readdir(dir)) {
      if (TEXTURE_EXT.includes(path.extname(name).toLowerCase()) && wanted.has(name.toLowerCase())) await add(name, path.join(dir, name));
    }
  }
  return { main, files };
}

/** Base names (lower case) of image files an FBX refers to; works on ASCII and binary FBX (strings are stored raw). */
export function referencedImages(fbx: Buffer): Set<string> {
  const text = fbx.toString('latin1');
  const out = new Set<string>();
  const exts = TEXTURE_EXT.map((e) => e.slice(1)).join('|');
  const re = new RegExp(String.raw`[^"\x00-\x1f*?<>|]+?\.(?:${exts})(?![a-z0-9])`, 'gi');
  for (const m of text.matchAll(re)) {
    const base = m[0].split(/[\\/:]/).pop()!.trim();
    if (base) out.add(base.toLowerCase());
  }
  return out;
}

export interface ImportFileInput {
  path: string;
  name: string;
  tags: string[];
  license: string;
  sourceUrl?: string;
  /** Scale to this height in metres (FBX in centimetres is detected without it). */
  heightM?: number;
  /** Turn the model about Y (degrees) so its front faces -Z. */
  rotateY?: number;
}

/** Imports a .glb/.gltf/.fbx from disk into the library (FBX is converted to GLB in the bakery; its clips are kept). */
export async function importFile(input: ImportFileInput, bakery?: Bakery): Promise<AssetMeta> {
  const { main, files } = await collectImportFiles(input.path);
  return importModel(
    {
      name: input.name,
      tags: input.tags,
      source: 'user',
      license: input.license,
      sourceUrl: input.sourceUrl,
      main,
      files,
      targetHeight: input.heightM,
      rotateY: input.rotateY,
    },
    bakery,
  );
}
