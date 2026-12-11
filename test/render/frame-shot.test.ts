// @gpu — frame shots place the camera so the object fills the tall frame, clear of the captions.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { projectDir } from '../../src/config.ts';
import { openRenderer } from '../../src/render/browser.ts';
import { validateScene } from '../../src/scene/validate.ts';
import { frameChecks } from '../../src/gate/checks.ts';
import { engineScene } from '../helpers/kit.ts';
import { makeProject, setupWorkspace } from '../helpers/workspace.ts';

const FRAME = { shot: 's1', from: 0, to: 2, type: 'frame', object: 'engine', fill: 0.7 };

async function engineStats(extra: Record<string, unknown> = {}, words?: unknown) {
  const scene = engineScene({ camera: [FRAME], ...extra });
  const id = await makeProject(scene, 'frame-shot');
  if (words) await writeFile(path.join(projectDir(id), 'words.json'), JSON.stringify(words));
  const r = await openRenderer(id);
  try {
    return await r.measure(30, ['engine']);
  } finally {
    await r.close();
  }
}
const engineBox = async (extra: Record<string, unknown> = {}, words?: unknown) => (await engineStats(extra, words)).subjects[0].box;

describe('frame shots', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  beforeAll(async () => (ws = await setupWorkspace('frame-shot')));
  afterAll(async () => ws.cleanup());

  it('fills the asked share of the frame height', async () => {
    const [x0, y0, x1, y1] = await engineBox();
    expect(y1 - y0).toBeGreaterThan(0.65);
    expect(y1 - y0).toBeLessThan(0.75);
    expect(x0).toBeGreaterThan(0);
    expect(x1).toBeLessThan(1);
    expect(Math.abs((y0 + y1) / 2 - 0.5)).toBeLessThan(0.05);
  });

  it('keeps the subject above lower captions', async () => {
    const words = { words: [{ text: 'piston', start: 0, end: 2 }] };
    const [, y0, , y1] = await engineBox({ captions: { style: 'bold-center', source: 'words.json', placement: 'lower' } }, words);
    expect(y1).toBeLessThan(0.7 - 0.02);
    expect(y0).toBeGreaterThan(0.05);
    expect(y1 - y0).toBeGreaterThan(0.45);
  });

  it('a default frame shot passes the gate fill check with lower or upper captions', async () => {
    const words = { words: [{ text: 'piston', start: 0, end: 2 }] };
    for (const placement of ['lower', 'upper']) {
      const stats = await engineStats(
        { camera: [{ shot: 's1', from: 0, to: 2, type: 'frame', object: 'engine' }], captions: { style: 'bold-center', source: 'words.json', placement } },
        words,
      );
      const [fill] = frameChecks(stats, { real: false, blackShare: 0, hasSubjects: true }).filter((c) => c.name === 'fill');
      expect(fill.pass, `${placement}: ${fill.message}`).toBe(true);
    }
  });

  it('refuses a frame shot of an unknown object', async () => {
    const id = await makeProject(engineScene({ camera: [{ ...FRAME, object: 'nothing' }] }), 'frame-bad');
    const r = await validateScene(id);
    expect(JSON.stringify(r)).toMatch(/camera\[0\]\.object/);
  });
});
