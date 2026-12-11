import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { BikeMapSchema, loadManifest, loadMap, loadSetMap, SetMapSchema, WORLD_DIR, WorldSlotSchema } from '../../src/world/manifest.ts';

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
    expect(j.files!.length).toBe(8); // body, 4 textures, idle, walk, crouch (part 3)
    expect(j.gear).toEqual({ helmet: 'gear-helmet', boots: 'gear-boots' });
    for (const id of ['gear-helmet', 'gear-boots']) expect(m.slots.find((s) => s.id === id)!.recipe).toBe('gear');
  });

  it('MIT only for the rider', () => {
    const r = WorldSlotSchema.safeParse({ ...slot, id: 'garage', kind: 'set', recipe: 'static', map: undefined, license: 'MIT' });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error!.issues)).toMatch(/MIT/);
  });
});


describe('part 3 maps', () => {
  it('parses the racing, supermoto and garage maps', () => {
    const m = loadManifest();
    for (const id of ['bike-racing', 'bike-supermoto']) expect(() => loadMap(m.slots.find((s) => s.id === id)!)).not.toThrow();
    const g = loadSetMap(m.slots.find((s) => s.id === 'garage')!);
    expect(Object.keys(g.spots).sort()).toEqual(['bay-1', 'bay-2', 'bay-3', 'door', 'tool-wall', 'workbench']);
  });

  it('a split box must name a real part or rider point', () => {
    const r = BikeMapSchema.safeParse({ ...map, split: [{ node: '^body', boxes: { wheelMiddle: [[[0, 0, 0], [1, 1, 1]]] } }] });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toMatch(/wheelMiddle/);
  });

  it('a split box needs its min below its max', () => {
    const r = BikeMapSchema.safeParse({ ...map, split: [{ node: '^body', boxes: { swingarm: [[[1, 0, 0], [0, 1, 1]]] } }] });
    expect(r.success).toBe(false);
  });

  it('logoPaint uv is inside 0-1 and not empty', () => {
    expect(BikeMapSchema.safeParse({ ...map, logoPaint: [{ material: 'Body', uv: [0.1, 0.2, 1.2, 0.3] }] }).success).toBe(false);
    expect(BikeMapSchema.safeParse({ ...map, logoPaint: [{ material: 'Body', uv: [0.4, 0.2, 0.3, 0.3] }] }).success).toBe(false);
    expect(BikeMapSchema.safeParse({ ...map, logoPaint: [{ material: 'Body', uv: [0.1, 0.2, 0.3, 0.3] }] }).success).toBe(true);
  });

  it('garage map needs all six spot ids', () => {
    const g = JSON.parse(readFileSync(path.join(WORLD_DIR, 'maps/garage.json'), 'utf8'));
    const { door: _d, ...five } = g.spots;
    const r = SetMapSchema.safeParse({ ...g, spots: five });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toMatch(/door/);
  });
});
