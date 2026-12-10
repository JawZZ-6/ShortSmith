import { describe, expect, it } from 'vitest';
import { KIT_BUILD_VERSION, kitHash, kitMechanism } from '../../src/kit/registry.ts';

describe('engine4tMechanism', () => {
  it('defaults to a 150 cc single', () => {
    const d = kitMechanism('engine-4t-single', {});
    const p = d.params as { boreMm: number; strokeMm: number };
    expect((Math.PI / 4) * (p.boreMm / 10) ** 2 * (p.strokeMm / 10)).toBeCloseTo(149, 0);
  });
  it('turns the camshaft at half crank speed', () => {
    const cam = kitMechanism('engine-4t-single', {}).joints.find((j) => j.kind === 'rotate' && j.node === 'camshaft');
    expect(cam).toMatchObject({ ratio: 0.5 }); // chain-driven: same direction as the crank, half speed
  });
  it('refuses sprockets that would not turn the cam at half speed', () => {
    expect(() => kitMechanism('engine-4t-single', { camSprocketTeeth: 30 })).toThrow(/half/);
  });
  it('places spark 10° before the compression TDC (350° of the 720° cycle)', () => {
    expect(kitMechanism('engine-4t-single', {}).events.find((e) => e.name === 'spark')).toEqual({ name: 'spark', crankDeg: 350, periodDeg: 720 });
  });
  it('has a rest pose and a label for every named node', () => {
    const d = kitMechanism('engine-4t-single', {});
    for (const n of ['crankshaft', 'piston', 'conrod', 'intake-valve', 'exhaust-valve', 'camshaft', 'cylinder', 'head', 'spark-plug', 'cam-chain']) {
      expect(d.rest[n], n).toBeDefined();
      expect(d.labels[n], n).toMatch(/\w/);
    }
    expect(Object.keys(d.rest).filter((n) => n.startsWith('chain-link-')).length).toBeGreaterThan(60);
  });
  it('refuses a stroke longer than the rod', () => {
    expect(() => kitMechanism('engine-4t-single', { strokeMm: 120, rodMm: 100 })).toThrow(/rod/);
  });
  it('hashes params with defaults applied, so {} and the explicit defaults match', () => {
    expect(kitHash('engine-4t-single', {})).toBe(kitHash('engine-4t-single', { boreMm: 57.3 }));
    expect(kitHash('engine-4t-single', { boreMm: 60 })).not.toBe(kitHash('engine-4t-single', {}));
    expect(kitHash('engine-4t-single', {})).toMatch(/^[0-9a-f]{12}$/);
  });

  it('changes the hash when the builder or the layout changes, so every PC rebuilds a stale engine', () => {
    expect(kitHash('engine-4t-single', {}, 'older-build')).not.toBe(kitHash('engine-4t-single', {}));
    expect(KIT_BUILD_VERSION['engine-4t-single']).toMatch(/\S/);
  });
});
