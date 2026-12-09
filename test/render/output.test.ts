import { afterEach, describe, expect, it } from 'vitest';
import { outputFormat } from '../../src/render/browser.ts';
import { gpuTier, modelTriangleBudget, sceneTriangleBudget } from '../../src/gpu-tier.ts';
import { modelWarnings } from '../../src/library/glb-info.ts';
import { basicScene } from '../helpers/workspace.ts';
import type { Scene } from '../../src/scene/schema.ts';

const vertical = () => basicScene() as unknown as Scene;

describe('outputFormat', () => {
  it('scales the short side to the chosen resolution, keeps 9:16, and sets the frame rate', () => {
    expect(outputFormat(vertical(), { resolution: '4k', fps: 60 }).format).toMatchObject({ width: 2160, height: 3840, fps: 60 });
    expect(outputFormat(vertical(), { resolution: '1440p', fps: 30 }).format).toMatchObject({ width: 1440, height: 2560, fps: 30 });
    expect(outputFormat(vertical(), { resolution: '1080p', fps: 24 }).format).toMatchObject({ width: 1080, height: 1920, fps: 24 });
    expect(outputFormat(vertical(), { resolution: '720p', fps: 30 }).format).toMatchObject({ width: 720, height: 1280, fps: 30 });
  });
  it('keeps the duration and works for landscape scenes too (even sizes for H.264)', () => {
    const s = vertical();
    s.format = { width: 1920, height: 1080, fps: 30, duration: 4 };
    expect(outputFormat(s, { resolution: '720p', fps: 60 }).format).toEqual({ width: 1280, height: 720, fps: 60, duration: 4 });
  });
});

describe('GPU tier', () => {
  const saved = process.env.SHORTSMITH_GPU_TIER;
  afterEach(() => {
    if (saved === undefined) delete process.env.SHORTSMITH_GPU_TIER;
    else process.env.SHORTSMITH_GPU_TIER = saved;
  });
  const info = { clips: {} } as Parameters<typeof modelWarnings>[0];

  it('onboard graphics (default): 50k a model, 500k a scene', () => {
    delete process.env.SHORTSMITH_GPU_TIER;
    expect(gpuTier()).toBe('standard');
    expect([modelTriangleBudget(), sceneTriangleBudget()]).toEqual([50_000, 500_000]);
    expect(modelWarnings(info, 151_187)[0]).toMatch(/151,187 triangles is heavy \(budget about 50,000 on this computer\)/);
  });
  it('a dedicated card (SHORTSMITH_GPU_TIER=high): 200k a model, 2M a scene', () => {
    process.env.SHORTSMITH_GPU_TIER = 'high';
    expect(gpuTier()).toBe('high');
    expect([modelTriangleBudget(), sceneTriangleBudget()]).toEqual([200_000, 2_000_000]);
    expect(modelWarnings(info, 151_187)).toEqual([]);
    expect(modelWarnings(info, 415_368)[0]).toMatch(/budget about 200,000/);
  });
});
