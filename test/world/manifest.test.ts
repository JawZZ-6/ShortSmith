import { describe, expect, it } from 'vitest';
import { BikeMapSchema, loadManifest, WorldSlotSchema } from '../../src/world/manifest.ts';

const slot = {
  id: 'bike-naked',
  kind: 'bike',
  source: 'https://sketchfab.com/3d-models/three-cylinder-naked-street-bike-0897a975845647919728095d117a6255',
  title: 'Three Cylinder Naked Street Bike',
  author: 'Jamie Hamel-Smith',
  license: 'CC-BY-4.0',
  sha256: 'a'.repeat(64),
  recipe: 'bike',
  map: 'maps/bike-naked.json',
};

const map = {
  wheelbaseM: 1.43,
  forward: '+X',
  up: '+Y',
  parts: { wheelFront: ['^front rim'], wheelRear: ['^rear rim'], steer: ['^handlebars'], forkSlider: ['^fork_tube'], swingarm: ['^swingarm'] },
  logos: [],
  points: { seat: ['^seat'], gripLeft: ['^grip'], gripRight: ['^grip'], pegLeft: ['^peg'], pegRight: ['^peg'] },
};

describe('world manifest', () => {
  it('manifest parses world.json', () => {
    const m = loadManifest();
    expect(m.slots.length).toBeGreaterThanOrEqual(8);
    expect(new Set(m.slots.map((s) => s.id)).size).toBe(m.slots.length);
    expect(m.slots.map((s) => s.id)).toContain('bike-naked');
  });

  it('refuses a NonCommercial licence', () => {
    const r = WorldSlotSchema.safeParse({ ...slot, license: 'CC-BY-NC-SA-4.0' });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toMatch(/only CC-BY-4.0 or CC0-1.0 can go on a monetised channel/);
  });

  it('bike slot needs a map', () => {
    const { map: _m, ...noMap } = slot;
    const r = WorldSlotSchema.safeParse(noMap);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toMatch(/map/);
  });

  it('map requires the five moving groups', () => {
    const { swingarm: _s, ...parts } = map.parts;
    const r = BikeMapSchema.safeParse({ ...map, parts });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toMatch(/swingarm/);
  });

  it('map defaults maxLeanDeg to 50', () => {
    expect(BikeMapSchema.parse(map).maxLeanDeg).toBe(50);
  });

  it('manifest parses the j and gear slots', () => {
    const m = loadManifest();
    const j = m.slots.find((s) => s.id === 'j')!;
    expect(j.kind).toBe('rider');
    expect(j.license).toBe('MIT');
    expect(j.files!.length).toBe(7);
    expect(j.gear).toEqual({ helmet: 'gear-helmet', boots: 'gear-boots' });
    for (const id of ['gear-helmet', 'gear-boots']) expect(m.slots.find((s) => s.id === id)!.recipe).toBe('gear');
  });

  it('MIT only for the rider', () => {
    const r = WorldSlotSchema.safeParse({ ...slot, id: 'garage', kind: 'set', recipe: 'static', map: undefined, license: 'MIT' });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error!.issues)).toMatch(/MIT/);
  });
});

