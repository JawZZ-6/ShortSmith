// @gpu — launches headless Chromium. Run with: npx vitest run test/render
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { classifyRenderer, openRenderer, type Renderer } from '../../src/render/browser.ts';
import { previewFrames } from '../../src/render/preview.ts';
import { projectDir } from '../../src/config.ts';
import { basicScene, makeProject, setupWorkspace } from '../helpers/workspace.ts';
import { pngPixels, pngSize } from '../helpers/png.ts';

const SOFTWARE_WARNING = 'Rendering on CPU (SwiftShader); expect slow renders. Check GPU drivers.';

describe('classifyRenderer', () => {
  it('flags SwiftShader, llvmpipe and other software renderers', () => {
    for (const name of [
      'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
      'llvmpipe (LLVM 15.0.7, 256 bits)',
    ]) {
      expect(classifyRenderer(name).isSoftware).toBe(true);
    }
    expect(classifyRenderer('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)').warning).toBe(
      SOFTWARE_WARNING,
    );
  });
  it('flags Windows WARP (Microsoft Basic Render Driver) as software, naming it in the warning', () => {
    const r = classifyRenderer('ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11 vs_5_0 ps_5_0, D3D11)');
    expect(r.isSoftware).toBe(true);
    expect(r.warning).toBe('Rendering on CPU (Microsoft Basic Render Driver); expect slow renders. Check GPU drivers.');
  });
  it('accepts a hardware ANGLE renderer without a warning', () => {
    expect(classifyRenderer('ANGLE (Vendor, Some GPU Direct3D11 vs_5_0 ps_5_0, D3D11)')).toEqual({ isSoftware: false });
  });
});

describe('renderer (headless Chromium)', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  let id: string;
  let r: Renderer;

  beforeAll(async () => {
    ws = await setupWorkspace('render');
    id = await makeProject(basicScene(), 'render fixture');
    r = await openRenderer(id);
    console.log(`webglRenderer: ${r.webglRenderer} (software: ${r.isSoftware})`);
  });
  afterAll(async () => {
    await r?.close();
    await ws.cleanup();
  });

  it('runs on a hardware GPU (set SHORTSMITH_ALLOW_SOFTWARE=1 on machines without one)', () => {
    expect(r.webglRenderer).toMatch(/\S/);
    if (process.env.SHORTSMITH_ALLOW_SOFTWARE !== '1') expect(r.isSoftware).toBe(false);
  });

  it('renders frame 45 byte-identically twice', async () => {
    const a = await r.frame(45);
    const b = await r.frame(45);
    expect(pngSize(a)).toEqual({ width: 1080, height: 1920 });
    expect(Buffer.compare(a, b)).toBe(0);
  });

  it('draws the box: the centre pixel differs from the corner pixel', async () => {
    const px = pngPixels(await r.frame(0));
    const centre = px.at(540, 960);
    const corner = px.at(5, 5);
    const diff = Math.abs(centre[0] - corner[0]) + Math.abs(centre[1] - corner[1]) + Math.abs(centre[2] - corner[2]);
    expect(diff).toBeGreaterThan(60);
  });
});

describe('previewFrames', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  beforeEach(async () => {
    ws = await setupWorkspace('preview');
  });
  afterEach(async () => {
    await ws.cleanup();
  });

  it('writes one 1080×1920 PNG per time, plus the gated shot middles, into previews/', async () => {
    const id = await makeProject(basicScene(), 'preview fixture');
    const res = await previewFrames(id, [0, 1.5]);
    expect(res.files).toEqual([
      path.join(projectDir(id), 'previews', 't0.png'),
      path.join(projectDir(id), 'previews', 't0.5.png'),
      path.join(projectDir(id), 'previews', 't1.5.png'),
    ]);
    for (const f of res.files) expect(pngSize(await readFile(f))).toEqual({ width: 1080, height: 1920 });
    expect(res.webglRenderer).toMatch(/\S/);
  });

  it('rejects times outside the video', async () => {
    const id = await makeProject(basicScene(), 'preview range');
    await expect(previewFrames(id, [5])).rejects.toThrow(/outside/);
  });

  it('warns when forced onto the software renderer', async () => {
    const id = await makeProject(basicScene(), 'preview soft');
    const prev = process.env.SHORTSMITH_GPU;
    process.env.SHORTSMITH_GPU = '0';
    try {
      const res = await previewFrames(id, [0]);
      expect(res.webglRenderer).toMatch(/SwiftShader/i);
      expect(res.warning).toBe(SOFTWARE_WARNING);
    } finally {
      if (prev === undefined) delete process.env.SHORTSMITH_GPU;
      else process.env.SHORTSMITH_GPU = prev;
    }
  });

  it('rejects a truncated asset with its id, fast', async () => {
    const glb = path.join(ws.home, 'library', 'box-01', 'model.glb');
    const bytes = await readFile(glb);
    await writeFile(glb, bytes.subarray(0, 200));
    const id = await makeProject(basicScene(), 'corrupt');
    const t0 = Date.now();
    await expect(previewFrames(id, [0])).rejects.toThrow(/box-01/);
    expect(Date.now() - t0).toBeLessThan(30_000);
  });

  it('rejects a glb with a sound header but garbage inside, with its id, without hanging', async () => {
    const glb = path.join(ws.home, 'library', 'box-01', 'model.glb');
    const junk = Buffer.alloc(400, 0x41);
    junk.write('glTF', 0, 'latin1');
    junk.writeUInt32LE(2, 4);
    junk.writeUInt32LE(junk.length, 8);
    await writeFile(glb, junk);
    const id = await makeProject(basicScene(), 'garbage');
    const t0 = Date.now();
    await expect(previewFrames(id, [0])).rejects.toThrow(/box-01/);
    expect(Date.now() - t0).toBeLessThan(30_000);
  });
});

describe('built-in effects and transitions (render)', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  beforeEach(async () => {
    ws = await setupWorkspace('effects');
  });
  afterEach(async () => {
    await ws.cleanup();
  });

  it('draws a galaxy and a planet, reports framing, and dips to white at the cut', async () => {
    const s = basicScene();
    s.environment = { exposure: 1, background: '#000000' };
    s.objects = [
      { id: 'gal', custom: 'galaxy', transform: { position: [0, 0, 0], rotation: [60, 0, 0] }, params: { radius: 1.2, stars: 8000 } },
      { id: 'world', custom: 'planet', transform: { position: [0, -6, -12] }, params: { surface: 'rocky', radius: 3 } },
    ];
    s.camera = [
      { shot: 's1', from: 0, to: 1, type: 'static', position: [0, 0, 4], lookAt: [0, 0, 0], fov: 40, push: 0.05 },
      { shot: 's2', from: 1, to: 2, type: 'static', position: [0, 0, 4], lookAt: [0, 0, 0], fov: 40, transition: { type: 'dip', duration: 0.6, color: '#ffffff' } },
    ];
    const id = await makeProject(s, 'effects fixture');
    const res = await previewFrames(id, [0.3, 1]);
    const at = (t: number) => res.files.find((f) => path.basename(f) === `t${t}.png`)!;
    const lit = pngPixels(at(0.3));
    const centre = lit.at(540, 960);
    expect(centre[0] + centre[1] + centre[2]).toBeGreaterThan(120); // the galaxy's bright core
    const corner = lit.at(5, 5);
    expect(corner[0] + corner[1] + corner[2]).toBeLessThan(60);
    expect(res.framing[0]?.biggestId).toBeDefined();
    const dip = pngPixels(at(1)).at(540, 300);
    expect(Math.min(...dip)).toBeGreaterThan(200);
  });
});
