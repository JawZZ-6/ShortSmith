// @gpu — renders reveals on the kit engine in headless Chromium.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openRenderer } from '../../src/render/browser.ts';
import { makeProject, setupWorkspace } from '../helpers/workspace.ts';
import { engineScene } from '../helpers/kit.ts';
import { pngPixels } from '../helpers/png.ts';

/** The piston glows pure green, so "can we see the piston" is a pixel count. */
const GLOW = { type: 'highlight', start: 0, end: 0, parts: ['piston'], color: '#00ff00' };

async function frameOf(reveal: unknown[], t = 1, shift: [number, number, number] = [0, 0, 0]): Promise<Buffer> {
  const scene = engineScene();
  scene.objects[1].reveal = reveal;
  const add = (v: number[]) => v.map((x, i) => x + shift[i]);
  scene.objects[1].transform.position = add(scene.objects[1].transform.position);
  scene.camera[0].position = add(scene.camera[0].position);
  scene.camera[0].lookAt = add(scene.camera[0].lookAt);
  const r = await openRenderer(await makeProject(scene, 'reveal'));
  try {
    return await r.frame(Math.round(t * 30));
  } finally {
    await r.close();
  }
}

function count(png: Buffer, test: (r: number, g: number, b: number) => boolean): number {
  const { width, height, at } = pngPixels(png);
  let n = 0;
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) if (test(...at(x, y))) n++;
  return n;
}
// The test lighting is bright and soft, so colours read pastel: compare channels by difference, not ratio.
const green = (r: number, g: number, b: number) => g > 150 && g - r > 40 && g - b > 40;
const capRed = (r: number, g: number, b: number) => r > 180 && r - g > 70 && r - b > 80;

describe('reveals', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  let closed: Buffer;
  beforeAll(async () => {
    ws = await setupWorkspace('render-reveal');
    closed = await frameOf([GLOW]);
  });
  afterAll(async () => ws.cleanup());

  it('hides the piston inside the closed engine', () => {
    expect(count(closed, green)).toBeLessThan(20);
    expect(count(closed, capRed)).toBeLessThan(20);
  });

  it('cuts the shells open: red caps on the cut walls, the piston visible inside', async () => {
    const cut = await frameOf([{ type: 'cutaway', start: 0, end: 0.5, capColor: '#c9452e' }, GLOW]);
    expect(count(cut, capRed)).toBeGreaterThan(1000);
    expect(count(cut, green)).toBeGreaterThan(150);
  });

  it('caps the cut walls of a machine away from the world origin (on a bench, to one side)', async () => {
    const cut = await frameOf([{ type: 'cutaway', start: 0, end: 0.5, capColor: '#c9452e' }, GLOW], 1, [1.5, 0.8, -0.6]);
    expect(count(cut, capRed)).toBeGreaterThan(1000);
  });

  it('sweeps the cut in: nothing is cut before the reveal starts', async () => {
    const before = await frameOf([{ type: 'cutaway', start: 1.5, end: 2, capColor: '#c9452e' }, GLOW]);
    expect(count(before, capRed)).toBeLessThan(20);
    expect(count(before, green)).toBeLessThan(20);
  });

  it('ghosts the shells so the piston shows through', async () => {
    const ghost = await frameOf([{ type: 'ghost', start: 0, end: 0.5 }, GLOW]);
    expect(count(ghost, green)).toBeGreaterThan(150);
    expect(count(ghost, capRed)).toBeLessThan(20);
  });

  it('dims everything but the isolated part', async () => {
    const lum = (png: Buffer) => {
      const { width, height, at } = pngPixels(png);
      let s = 0;
      for (let y = 0; y < height; y += 4) for (let x = 0; x < width; x += 4) s += at(x, y).reduce((a, b) => a + b, 0);
      return s;
    };
    const plain = await frameOf([]);
    const iso = await frameOf([{ type: 'isolate', start: 0, end: 0.5, parts: ['spark-plug'] }]);
    expect(lum(iso)).toBeLessThan(lum(plain) * 0.97);
  });
});
