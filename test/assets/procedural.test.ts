import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { libraryDir } from '../../src/config.ts';
import { readProjectAssets } from '../../src/assets/project-assets.ts';
import { approveStep, markDraft } from '../../src/project/state.ts';
import { setupWorkspace } from '../helpers/workspace.ts';
import { connect } from '../helpers/mcp.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
let mcp: Awaited<ReturnType<typeof connect>>;
const prevTimeout = process.env.SHORTSMITH_BAKE_TIMEOUT_MS;
beforeEach(async () => {
  ws = await setupWorkspace('procedural');
  mcp = await connect();
});
afterEach(async () => {
  await mcp.close();
  if (prevTimeout === undefined) delete process.env.SHORTSMITH_BAKE_TIMEOUT_MS;
  else process.env.SHORTSMITH_BAKE_TIMEOUT_MS = prevTimeout;
  await ws.cleanup();
});

async function project(through: string[] = ['script', 'narration', 'storyboard']): Promise<string> {
  const { id } = (await mcp.call('project_create', { name: 'proc' })).json();
  for (const s of through) {
    await markDraft(id, s as never, `h-${s}`);
    await approveStep(id, s as never);
  }
  return id;
}

const libraryIds = async () => (await readdir(libraryDir())).filter((d) => !['box-01', 'sphere-01', 'sky-kloofendal-01'].includes(d));

const CRATE = `
  const g = new THREE.BoxGeometry(1, 1, 1);
  const crate = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: params.color ?? '#8b5a2b', roughness: 0.8 }));
  crate.position.y = 0.5;
  return crate;`;

describe('asset_create_procedural', () => {
  it('bakes code into a library asset with source.js, thumb and stats; records it as used', async () => {
    const id = await project();
    const res = await mcp.call('asset_create_procedural', { id, code: CRATE, name: 'Wooden crate', tags: ['crate', 'wood'], heightM: 0.5, params: { color: '#aa7744' } });
    expect(res.isError, res.text).toBe(false);
    const out = res.json();
    expect(out).toMatchObject({ assetId: 'wooden-crate-01', ref: 'lib:wooden-crate-01' });
    expect(out.stats.height_m).toBeCloseTo(0.5, 3);
    const dir = path.join(libraryDir(), 'wooden-crate-01');
    expect((await readdir(dir)).sort()).toEqual(['meta.json', 'model.glb', 'source.js', 'thumb.png']);
    const meta = JSON.parse(await readFile(path.join(dir, 'meta.json'), 'utf8'));
    expect(meta).toMatchObject({ kind: 'procedural', source: 'procedural', license: 'CC0-1.0', tags: ['crate', 'wood'], thumb: 'thumb.png' });
    expect(await readFile(path.join(dir, 'source.js'), 'utf8')).toContain('BoxGeometry');
    expect((await readProjectAssets(id)).used).toEqual([{ assetId: 'wooden-crate-01', origin: 'procedural', usd: 0 }]);
  });

  it('code that touches the network fails and writes nothing', async () => {
    const id = await project();
    const code = `await fetch('https://example.com/x.json'); return new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());`;
    const res = await mcp.call('asset_create_procedural', { id, code, name: 'Sneaky', tags: [] });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/fetch|network/i);
    expect(await libraryIds()).toEqual([]);
  });

  it('an endless loop times out and writes nothing', async () => {
    process.env.SHORTSMITH_BAKE_TIMEOUT_MS = '3000';
    const id = await project();
    const res = await mcp.call('asset_create_procedural', { id, code: 'while (true) {}', name: 'Loop', tags: [] });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/timed out/);
    expect(await libraryIds()).toEqual([]);
  });

  it('code that returns no Object3D is refused', async () => {
    const id = await project();
    const res = await mcp.call('asset_create_procedural', { id, code: 'return 42;', name: 'Nothing', tags: [] });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('must return a THREE.Object3D');
  });

  it('needs the storyboard approved', async () => {
    const id = await project(['script', 'narration']);
    const res = await mcp.call('asset_create_procedural', { id, code: CRATE, name: 'Crate', tags: [] });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('storyboard');
  });
});

describe('asset_thumbnail', () => {
  it('re-renders the thumbnail of a library asset', async () => {
    const res = await mcp.call('asset_thumbnail', { assetId: 'box-01' });
    expect(res.isError, res.text).toBe(false);
    const { thumb } = res.json();
    expect(thumb).toBe(path.join(libraryDir(), 'box-01', 'thumb.png'));
    const meta = JSON.parse(await readFile(path.join(libraryDir(), 'box-01', 'meta.json'), 'utf8'));
    expect(meta.thumb).toBe('thumb.png');
  });
});
