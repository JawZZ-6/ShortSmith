// @gpu — calibrates the gate on the carburettor-vs-EFI draft the person called "utterly ugly" (a read-only copy of
// that video's scene and its four hand-built models; the photogrammetry bike and the HDRI are left out to keep it small).
import { cp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { projectDir } from '../../src/config.ts';
import { frameChecks, type Check } from '../../src/gate/checks.ts';
import { isRealVideo, subjectIds } from '../../src/gate/scope.ts';
import { openRenderer, type Renderer } from '../../src/render/browser.ts';
import { blackShare } from '../../src/render/frame-check.ts';
import { applyStyle } from '../../src/style/apply.ts';
import { StyleSchema } from '../../src/style/schema.ts';
import { ensureBuiltinStyles, readStyle } from '../../src/style/store.ts';
import { FIXTURES, makeProject, setupWorkspace } from '../helpers/workspace.ts';

const F = path.join(FIXTURES, 'gate', 'carb-efi');

async function checksAt(r: Renderer, t: number, real: boolean): Promise<Check[]> {
  const i = Math.round(t * r.scene.format.fps);
  const stats = await r.measure(i, await subjectIds(r.scene));
  const file = path.join(path.dirname(projectDir('x')), `frame-${t}.png`);
  await writeFile(file, await r.frame(i));
  return frameChecks(stats, { real, blackShare: await blackShare(file) });
}
const failed = (checks: Check[]) => new Set(checks.filter((c) => !c.pass).map((c) => c.name));

describe('calibration on the failed carb-vs-EFI draft', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  let carb: Renderer;
  let real: boolean;
  beforeAll(async () => {
    ws = await setupWorkspace('gate-calibration');
    await cp(path.join(F, 'library'), path.join(ws.home, 'library'), { recursive: true });
    const id = await makeProject(JSON.parse(await readFile(path.join(F, 'scene.json'), 'utf8')), 'carb vs efi');
    await cp(path.join(F, 'audio'), path.join(projectDir(id), 'audio'), { recursive: true });
    const style = StyleSchema.parse(JSON.parse(await readFile(path.join(F, 'style.json'), 'utf8')));
    real = isRealVideo(style, JSON.parse(await readFile(path.join(F, 'assets.json'), 'utf8')).plan);
    carb = await openRenderer(id);
  }, 120_000);
  afterAll(async () => {
    await carb?.close();
    await ws.cleanup();
  });

  it('is a real video (clean-studio look, machine parts in the plan)', () => {
    expect(real).toBe(true);
  });

  // Measured 2026-12-11 at 1080x1920: subject share 0.197 / 0.100 / 0.190 (fill limit 0.25).
  it.each([12.8, 16.98, 28.83])('the frame at %ss fails a craft check', async (t) => {
    const bad = failed(await checksAt(carb, t, real));
    expect(['fill', 'floating', 'contrast'].some((n) => bad.has(n as Check['name'])), [...bad].join(', ')).toBe(true);
  }, 120_000);

  // Measured: the carburettor at 0.37 / 0.51 of the frame, 31,792 triangles, surface detail 0.022 / 0.015.
  it.each([4, 8.5])('the hand-built carburettor close-up at %ss has flat, toy-like surfaces', async (t) => {
    expect(failed(await checksAt(carb, t, real)).has('surface')).toBe(true);
  }, 120_000);

  it('filling half the frame, the carburettor is too coarse for its closeness', async () => {
    expect(failed(await checksAt(carb, 8.5, real)).has('detail')).toBe(true);
  }, 120_000);

  it('the part-1 example engine under workshop rests on the floor and stands out', async () => {
    const raw = JSON.parse(await readFile(path.join('examples', 'four-stroke', 'scene.json'), 'utf8'));
    delete raw.captions;
    delete raw.audio;
    await ensureBuiltinStyles();
    const id = await makeProject(applyStyle(raw, await readStyle('workshop')).scene, 'four-stroke');
    const r = await openRenderer(id);
    try {
      const checks = await checksAt(r, 6.2, true);
      const bad = failed(checks);
      expect(bad.has('floating'), JSON.stringify(checks)).toBe(false);
      expect(bad.has('contrast'), JSON.stringify(checks)).toBe(false);
      // With its CC0 textures (part B) the engine's surfaces read as real materials.
      expect(bad.has('surface'), JSON.stringify(checks)).toBe(false);
    } finally {
      await r.close();
    }
  }, 180_000);
});
