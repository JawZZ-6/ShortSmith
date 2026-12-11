import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fetchRocketbox } from '../../src/world/rocketbox.ts';
import { WorldSlotSchema } from '../../src/world/manifest.ts';

const body = Buffer.from('fbx-body');
const anim = Buffer.from('fbx-anim');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const slot = WorldSlotSchema.parse({
  id: 'j', kind: 'rider', recipe: 'rider', license: 'MIT', title: 'Microsoft Rocketbox Male_Adult_07', author: 'Microsoft',
  source: 'https://github.com/microsoft/Microsoft-Rocketbox', commit: 'c0ffee', heightM: 1.78,
  gear: { helmet: 'gear-helmet', boots: 'gear-boots' }, paint: { helmet: '#1f3a5f', glass: '#0b0d10' },
  files: [{ path: 'Assets/a/body.fbx', sha256: sha(body) }, { path: 'Assets/b/idle.fbx', sha256: sha(anim) }],
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'rbx '));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function fakeFetch(files: Record<string, Buffer | number>) {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    const key = Object.keys(files).find((k) => url.endsWith(k))!;
    const v = files[key]!;
    if (typeof v === 'number') return new Response('nope', { status: v });
    return new Response(new Uint8Array(v));
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe('fetchRocketbox', () => {
  it('downloads each pinned file once', async () => {
    const { f, calls } = fakeFetch({ 'body.fbx': body, 'idle.fbx': anim });
    const out = await fetchRocketbox(slot, dir, { fetch: f });
    expect(calls).toEqual([
      'https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/c0ffee/Assets/a/body.fbx',
      'https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/c0ffee/Assets/b/idle.fbx',
    ]);
    expect(existsSync(out['Assets/a/body.fbx']!)).toBe(true);
    await fetchRocketbox(slot, dir, { fetch: f });
    expect(calls).toHaveLength(2);
  });

  it('a file that differs from the pin is refused and not kept', async () => {
    const { f } = fakeFetch({ 'body.fbx': Buffer.from('tampered'), 'idle.fbx': anim });
    await expect(fetchRocketbox(slot, dir, { fetch: f })).rejects.toThrow(/Assets\/a\/body\.fbx.*differs from the pinned/);
    const left = await readdir(dir, { recursive: true });
    expect(left.filter((n) => String(n).includes('body'))).toEqual([]);
  });

  it('a failed download is refused', async () => {
    const { f } = fakeFetch({ 'body.fbx': 404, 'idle.fbx': anim });
    await expect(fetchRocketbox(slot, dir, { fetch: f })).rejects.toThrow(/Assets\/a\/body\.fbx/);
  });
});
