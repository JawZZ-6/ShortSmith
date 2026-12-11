// @gpu — ambient occlusion (post.ao) darkens crevices in full renders and is skipped in drafts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openRenderer } from '../../src/render/browser.ts';
import { pngPixels } from '../helpers/png.ts';
import { engineScene } from '../helpers/kit.ts';
import { makeProject, setupWorkspace } from '../helpers/workspace.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
beforeAll(async () => (ws = await setupWorkspace('ao')));
afterAll(async () => ws.cleanup());

async function frame(ao: number, draft = false, reveal?: unknown[]): Promise<Buffer> {
  const scene = engineScene({ post: { toneMapping: 'ACES', ao } });
  if (reveal) scene.objects[1].reveal = reveal;
  const r = await openRenderer(await makeProject(scene, 'ao'), { draft });
  try {
    return await r.frame(draft ? 5 : 15);
  } finally {
    await r.close();
  }
}
function lum(png: Buffer): number {
  const { width, height, at } = pngPixels(png);
  let s = 0;
  for (let y = 0; y < height; y += 3) for (let x = 0; x < width; x += 3) s += at(x, y).reduce((a, b) => a + b, 0);
  return s;
}

describe('ambient occlusion', () => {
  it('darkens the frame where parts meet', async () => {
    expect(lum(await frame(1))).toBeLessThan(lum(await frame(0)) * 0.995);
  });
  it('gives the same pixels on every render', async () => {
    expect((await frame(1)).equals(await frame(1))).toBe(true);
  });
  it('steps aside while a cutaway is open, which it cannot see', async () => {
    const cut = [{ type: 'cutaway', start: 0, end: 0.3 }];
    expect((await frame(1, false, cut)).equals(await frame(0, false, cut))).toBe(true);
  });
  it('is skipped in drafts', async () => {
    expect((await frame(1, true)).equals(await frame(0, true))).toBe(true);
  });
});
