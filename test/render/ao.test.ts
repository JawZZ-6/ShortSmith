// @gpu — ambient occlusion (post.ao) darkens crevices in full renders and is skipped in drafts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openRenderer } from '../../src/render/browser.ts';
import { pngPixels } from '../helpers/png.ts';
import { engineScene } from '../helpers/kit.ts';
import { makeProject, setupWorkspace } from '../helpers/workspace.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
beforeAll(async () => (ws = await setupWorkspace('ao')));
afterAll(async () => ws.cleanup());

async function frame(ao: number, draft = false): Promise<Buffer> {
  const r = await openRenderer(await makeProject(engineScene({ post: { toneMapping: 'ACES', ao } }), 'ao'), { draft });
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
  it('is skipped in drafts', async () => {
    expect((await frame(1, true)).equals(await frame(0, true))).toBe(true);
  });
});
