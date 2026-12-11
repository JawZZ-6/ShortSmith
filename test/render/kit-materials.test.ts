// @gpu — kit parts render with the downloaded CC0 textures, and refuse to render flat without them.
import { rm } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { materialsDir } from '../../src/kit/textures.ts';
import { openRenderer } from '../../src/render/browser.ts';
import { engineScene } from '../helpers/kit.ts';
import { makeProject, setupWorkspace } from '../helpers/workspace.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
beforeEach(async () => (ws = await setupWorkspace('kit-materials')));
afterEach(async () => ws.cleanup());

describe('kit materials in the render page', () => {
  it('the engine is textured', async () => {
    const id = await makeProject(engineScene(), 'kit-mat');
    const r = await openRenderer(id);
    try {
      const s = await r.measure(15, ['engine']);
      expect(s.subjects[0].textured).toBe(true);
    } finally {
      await r.close();
    }
  });

  it('a kit scene without its downloaded materials stops and names the step', async () => {
    await rm(materialsDir(), { recursive: true, force: true });
    const id = await makeProject(engineScene(), 'kit-mat-missing');
    await expect(openRenderer(id)).rejects.toThrow(/run asset_build_kit again/);
  });
});
