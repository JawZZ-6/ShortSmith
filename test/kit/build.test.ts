// @gpu — launches the bakery (headless Chromium).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openBakery, type Bakery } from '../../src/assets/bakery.ts';
import { kitMechanism } from '../../src/kit/registry.ts';

describe('kit builds (three.js)', () => {
  let b: Bakery;
  beforeAll(async () => (b = await openBakery()));
  afterAll(async () => b?.close());

  it('builds every contract node of the four-stroke, at a sensible size and budget', async () => {
    const def = kitMechanism('engine-4t-single', {});
    const r = await b.kit({ def, detail: 'low' });
    for (const n of Object.keys(def.rest)) expect(r.nodes, n).toContain(n);
    expect(r.stats.height_m).toBeGreaterThan(0.15);
    expect(r.stats.height_m).toBeLessThan(0.6);
    expect(r.stats.triangles).toBeLessThan(50_000);
  });

  it('stays under the dedicated-GPU budget at high detail', async () => {
    const r = await b.kit({ def: kitMechanism('engine-4t-single', {}), detail: 'high' });
    expect(r.stats.triangles).toBeLessThan(200_000);
  });

  it('is deterministic: the same params give byte-identical GLBs', async () => {
    const def = kitMechanism('engine-4t-single', {});
    const a = await b.kit({ def, detail: 'low' });
    const c = await b.kit({ def, detail: 'low' });
    expect(Buffer.compare(a.glb, c.glb)).toBe(0);
  });

  it('follows the parameters: a bigger bore gives a wider piston', async () => {
    const small = await b.kit({ def: kitMechanism('engine-4t-single', {}), detail: 'low' });
    const big = await b.kit({ def: kitMechanism('engine-4t-single', { boreMm: 70, intakeValveMm: 32, exhaustValveMm: 28 }), detail: 'low' });
    expect(small.nodeSizes.piston[0]).toBeCloseTo(0.0573, 2);
    expect(big.nodeSizes.piston[0]).toBeCloseTo(0.07, 2);
  });

  it('keeps the kit frame: the crankshaft origin stays on the crank axis (no normalization)', async () => {
    const r = await b.kit({ def: kitMechanism('engine-4t-single', {}), detail: 'low' });
    expect(r.nodeOrigins.crankshaft).toEqual([0, 0, 0]);
    expect(r.nodeOrigins.piston[1]).toBeCloseTo(0.103 + 0.0289, 6);
  });
});
