// @gpu — renders shadows in headless Chromium.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openRenderer } from '../../src/render/browser.ts';
import { basicScene, makeProject, setupWorkspace } from '../helpers/workspace.ts';
import { pngPixels } from '../helpers/png.ts';

const KEY = { direction: [0.8, -1, 0.7], color: '#ffffff', intensity: 3, softness: 0.2 };

function boxScene(lights: unknown) {
  const s = basicScene();
  s.objects[0].motion = [];
  s.objects[0].transform.position = [0, 0, 0];
  s.environment.background = '#808080';
  s.camera = [{ shot: 's1', from: 0, to: 2, type: 'static', position: [0, 3, 3.5], lookAt: [0, 0, 0], fov: 40 }];
  if (lights !== undefined) s.lights = lights;
  return s;
}

async function frame(scene: unknown): Promise<Buffer> {
  const r = await openRenderer(await makeProject(scene, 'lights'));
  try {
    return await r.frame(0);
  } finally {
    await r.close();
  }
}

/** Mean brightness of a patch of the frame (fractions of width and height). */
function patch(png: Buffer, fx: number, fy: number): number {
  const { width, height, at } = pngPixels(png);
  let sum = 0;
  let n = 0;
  for (let y = Math.round(fy * height) - 6; y < Math.round(fy * height) + 6; y++) {
    for (let x = Math.round(fx * width) - 6; x < Math.round(fx * width) + 6; x++) {
      const [r, g, b] = at(x, y);
      sum += r + g + b;
      n += 3;
    }
  }
  return sum / n;
}

describe('lights and shadows', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  beforeAll(async () => (ws = await setupWorkspace('render-lights')));
  afterAll(async () => ws.cleanup());

  it('casts the box shadow on the invisible catcher', async () => {
    const shadowed = await frame(boxScene({ key: KEY, ground: { y: 0, shadow: 0.8 } }));
    const plain = await frame(boxScene({ key: KEY, ground: { y: 0, shadow: 0 } }));
    // Front right of the box, where its shadow falls.
    const at = [0.8, 0.72] as const;
    expect(patch(shadowed, ...at)).toBeLessThan(patch(plain, ...at) - 10);
  });

  it('a scene with no lights renders exactly as one with no key light and no catcher', async () => {
    const none = await frame(boxScene(undefined));
    const empty = await frame(boxScene({ ground: null }));
    expect(Buffer.compare(none, empty)).toBe(0);
  });
});
