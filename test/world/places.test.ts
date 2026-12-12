import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PlaceParams } from '../../src/scene/effects.ts';
import { validateScene } from '../../src/scene/validate.ts';
import { ensurePlaceMaterials, PLACE_SETS, placeMaterialFiles, placeWarnings, resolvePlaceRefs, sunKeyDirection } from '../../src/world/places.ts';
import { makeProject, setupWorkspace } from '../helpers/workspace.ts';

const ride = { path: [[0, 0, 0], [0, 0, -40], [20, 0, -80]], speed: [{ t: 0, kmh: 40 }] };

describe('places', () => {
  it('a place that follows a bike takes its path and stays at the origin', () => {
    const s = { objects: [{ id: 'moto', asset: 'lib:bike-naked', bike: ride }, { id: 'road', custom: 'place', params: { kind: 'road', follow: 'moto' } }] };
    expect(resolvePlaceRefs(s)).toEqual([]);
    const road = s.objects[1] as { transform?: unknown; params: { path?: number[][]; follow?: string } };
    expect(road.transform).toEqual({ position: [0, 0, 0] });
    expect(road.params.follow).toBe('moto');
    expect(road.params.path![0]).toEqual([0, 0, 0]);
    expect(road.params.path!.at(-1)).toEqual([20, 0, -80]);
  });

  it('a place by a parked bike runs through its spot along its heading', () => {
    const s: { objects: { id: string; params?: { path?: number[][] } }[] } = { objects: [{ id: 'moto', asset: 'lib:bike-naked', bike: { parked: true }, transform: { position: [5, 0, 0], rotation: [0, 90, 0] } }, { id: 'road', custom: 'place', params: { kind: 'trail', follow: 'moto' } }] } as never;
    expect(resolvePlaceRefs(s)).toEqual([]);
    const [a, b] = s.objects[1]!.params!.path!;
    expect(a).toEqual([5, 0, 0]);
    // Turned 90° left, the bike faces -X.
    expect(b![0]).toBeCloseTo(4);
    expect(b![2]).toBeCloseTo(0);
  });

  it('refuses a missing road, a follow that is not a bike, both follow and path, or a moved place', () => {
    const msg = (params: object, transform?: object) =>
      resolvePlaceRefs({ objects: [{ id: 'moto', asset: 'lib:bike-naked', bike: ride }, { id: 'box', asset: 'lib:box-01' }, { id: 'p', custom: 'place', params, transform }] }).map((i) => `${i.path}: ${i.message}`);
    expect(msg({ kind: 'road' })[0]).toMatch(/objects\[2\]\.params: a place needs a road to lay: give "follow"/);
    expect(msg({ kind: 'road', follow: 'box' })[0]).toMatch(/params\.follow: "box" is not a bike in this scene/);
    expect(msg({ kind: 'road', follow: 'nope' })[0]).toMatch(/"nope" is not a bike/);
    expect(msg({ kind: 'road', follow: 'moto', path: [[0, 0, 0], [0, 0, 1]] })[0]).toMatch(/either "follow" or "path", not both/);
    expect(msg({ kind: 'road', follow: 'moto' }, { position: [1, 0, 0] })[0]).toMatch(/objects\[2\]\.transform: a place lies where its road's path is/);
    expect(msg({ kind: 'road', follow: 'moto' }, { position: [0, 0, 0], rotation: [0, 90, 0] })[0]).toMatch(/leave out its transform/);
    expect(msg({ kind: 'road', path: [[0, 0, 0], [0, 0, 1]] })).toEqual([]);
    expect(msg({ kind: 'road', follow: 'moto' }, { position: [0, 0, 0] })).toEqual([]);
  });

  it("the key light comes from the sky's sun, turned with the sky", () => {
    // alps_field's sun sits at u 0.6, 42° up: ahead-right of +X towards +Z in three.js's panorama.
    expect(sunKeyDirection('alps_field', 0)).toEqual([-0.599, -0.67, -0.438]);
    // Turning the sky 90° left carries the sun from +X to -Z.
    expect(sunKeyDirection('alps_field', 90)).toEqual([-0.438, -0.67, 0.599]);
    const s: { lights?: unknown; environment?: unknown; objects: unknown[] } = { environment: { rotation: 30 }, objects: [{ id: 'p', custom: 'place', params: { kind: 'road', sky: 'sunset', skyRotation: 60, path: [[0, 0, 0], [0, 0, 1]] } }] };
    resolvePlaceRefs(s);
    expect(s.lights).toEqual({ key: { direction: sunKeyDirection('hilly_terrain_01', 90), color: '#ffc64d', intensity: 2.45, softness: 0.3 } });
    // A key light the scene gives stays; a scene with its own HDRI has no place sky to follow.
    const own = { lights: { key: { direction: [0, -1, 0] } }, objects: [{ id: 'p', custom: 'place', params: { kind: 'road', path: [[0, 0, 0], [0, 0, 1]] } }] };
    resolvePlaceRefs(own);
    expect(own.lights).toEqual({ key: { direction: [0, -1, 0] } });
    const hdri: { lights?: unknown; environment: unknown; objects: unknown[] } = { environment: { hdri: 'lib:x' }, objects: [{ id: 'p', custom: 'place', params: { kind: 'road', path: [[0, 0, 0], [0, 0, 1]] } }] };
    resolvePlaceRefs(hdri);
    expect(hdri.lights).toBeUndefined();
  });

  it('warns when the key light is far from the sun in the sky, but not under an overcast sky', () => {
    const scene = (sky: string, direction: [number, number, number]) => ({ objects: [{ custom: 'place', params: { kind: 'road', sky } }], lights: { key: { direction } } });
    expect(placeWarnings(scene('midday', [-0.6, -0.67, -0.44]))).toEqual([]);
    expect(placeWarnings(scene('midday', [0.6, -0.67, 0.44]))[0]!.message).toMatch(/the key light is \d+° away from the sun in the place's sky, so shadows point the wrong way: leave lights.key out .* or use \[-0.599, -0.67, -0.438\]/);
    expect(placeWarnings(scene('overcast', [0.6, -0.67, 0.44]))).toEqual([]);
  });

  it('a place defaults to a midday sky, 150 m of road past each end and 800 m of country', () => {
    expect(PlaceParams.parse({ kind: 'track', path: [[0, 0, 0], [0, 0, 1]] })).toEqual({ kind: 'track', sky: 'midday', path: [[0, 0, 0], [0, 0, 1]], extend: 150, radius: 800, skyRotation: 0, seed: 1 });
    expect(() => PlaceParams.parse({ kind: 'beach' })).toThrow();
  });
});

describe('places on a computer', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  beforeEach(async () => {
    ws = await setupWorkspace('places');
  });
  afterEach(async () => {
    await ws.cleanup();
  });

  it('lists every texture set and sky this computer still lacks', () => {
    const m = placeMaterialFiles();
    expect(m.sets).toEqual({});
    expect(m.missing).toEqual([...Object.values(PLACE_SETS), 'alps_field', 'hilly_terrain_01', 'lythwood_field', 'fouriesburg_mountain_midday', 'fouriesburg_mountain_cloudy']);
  });

  it('a failed download says to run world_install again', async () => {
    const fetch = (async () => new Response('no', { status: 503 })) as typeof globalThis.fetch;
    await expect(ensurePlaceMaterials({ fetch })).rejects.toThrow(/Downloading the Asphalt031 texture set from ambientCG failed \(503 from ambientcg.com\); run world_install again later/);
  });

  it('a scene on a road under a real sky validates: the place is its world and its ground', async () => {
    const id = await makeProject({
      version: 1,
      format: { width: 1080, height: 1920, fps: 30, duration: 2 },
      objects: [
        { id: 'box', asset: 'lib:box-01', transform: { position: [0, 0, 0] } },
        { id: 'road', custom: 'place', params: { kind: 'road', sky: 'sunset', path: [[0, 0, 0], [0, 0, -50]] } },
      ],
      camera: [{ shot: 's1', from: 0, to: 2, type: 'static', position: [3, 1.5, 4], lookAt: [0, 0.5, 0] }],
    });
    const r = await validateScene(id);
    expect(r.errors).toEqual([]);
    expect((r.warnings ?? []).map((w) => w.message).join('\n')).not.toMatch(/void|no ground/i);
  });
});
