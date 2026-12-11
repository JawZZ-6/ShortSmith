import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Writes a minimal GLB (JSON chunk only) with the given asset.extras and named empty nodes. */
export async function writeGlb(file: string, opts: { extras?: Record<string, unknown>; nodes?: string[]; pad?: string } = {}): Promise<void> {
  const json = {
    asset: { version: '2.0', generator: 'test', ...(opts.extras ? { extras: opts.extras } : {}) },
    scene: 0,
    scenes: [{ nodes: (opts.nodes ?? []).map((_, i) => i) }],
    nodes: (opts.nodes ?? []).map((name) => ({ name })),
    extras: opts.pad ? { pad: opts.pad } : undefined,
  };
  let body = Buffer.from(JSON.stringify(json), 'utf8');
  const padLen = (4 - (body.length % 4)) % 4;
  body = Buffer.concat([body, Buffer.alloc(padLen, 0x20)]);
  const header = Buffer.alloc(20);
  header.write('glTF', 0, 'latin1');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + body.length, 8);
  header.writeUInt32LE(body.length, 12);
  header.write('JSON', 16, 'latin1');
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, Buffer.concat([header, body]));
}

/** Sketchfab-style asset.extras for a slot. */
export function sketchfabExtras(source: string, license = 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)'): Record<string, unknown> {
  return { title: 'Test model', author: 'Someone (https://sketchfab.com/someone)', license, source };
}
