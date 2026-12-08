import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { openBakery, type Bakery } from '../../src/assets/bakery.ts';
import { pngSize } from '../helpers/png.ts';
import { FIXTURES } from '../helpers/workspace.ts';

let bakery: Bakery;
beforeAll(async () => {
  bakery = await openBakery();
});
afterAll(async () => {
  await bakery?.close();
});

const box = () => readFileSync(path.join(FIXTURES, 'library', 'box-01', 'model.glb'));
const hdr = () => readFileSync(path.join(FIXTURES, 'library', 'sky-kloofendal-01', 'scene.hdr'));

describe('bakery', () => {
  it('normalize scales to a target height with the pivot at the base centre', async () => {
    const out = await bakery.normalize({ main: 'model.glb', files: { 'model.glb': box() }, targetHeight: 2 });
    expect(out.glb.toString('latin1', 0, 4)).toBe('glTF');
    expect(out.stats.height_m).toBeCloseTo(2, 2);
    const ins = await bakery.inspect(out.glb);
    expect(ins.height_m).toBeCloseTo(2, 2);
    expect(ins.min[1]).toBeCloseTo(0, 3);
    expect((ins.min[0] + ins.max[0]) / 2).toBeCloseTo(0, 3);
    expect((ins.min[2] + ins.max[2]) / 2).toBeCloseTo(0, 3);
    expect(ins.triangles).toBe(12);
  });

  it('procedural output with an off-centre, floating mesh is re-based and centred; seeded rng is deterministic', async () => {
    const code = `
      const g = new THREE.BoxGeometry(0.4, 0.2, 0.4);
      const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x8866aa }));
      m.position.set(3, 5, -2 + rng());
      return m;`;
    const a = await bakery.procedural(code, {}, 7);
    const ins = await bakery.inspect(a.glb);
    expect(ins.height_m).toBeCloseTo(0.2, 3);
    expect(ins.min[1]).toBeCloseTo(0, 3);
    expect((ins.min[0] + ins.max[0]) / 2).toBeCloseTo(0, 3);
    const b = await bakery.procedural(code, {}, 7);
    expect(b.glb.equals(a.glb)).toBe(true);
  });

  it('caps textures at 2048 px', async () => {
    const code = `
      const size = 4096;
      const data = new Uint8Array(size * size * 4).fill(200);
      const tex = new THREE.DataTexture(data, size, size);
      tex.needsUpdate = true;
      return new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0.01, 0), new THREE.MeshStandardMaterial({ map: tex }));`;
    const out = await bakery.procedural(code, {}, 1);
    const ins = await bakery.inspect(out.glb);
    expect(ins.maxTexture).toBeGreaterThan(0);
    expect(ins.maxTexture).toBeLessThanOrEqual(2048);
  });

  it('renders 512 px thumbnails of a model and of an HDRI', async () => {
    expect(pngSize(await bakery.thumbnail({ glb: box() }))).toEqual({ width: 512, height: 512 });
    expect(pngSize(await bakery.thumbnail({ hdr: hdr() }))).toEqual({ width: 512, height: 512 });
  });

  it('composes a contact sheet 1080 px wide', async () => {
    const thumb = await bakery.thumbnail({ glb: box() }, 320);
    const cards = ['reused', 'downloaded', 'generated', 'procedural'].map((badge) => ({ png: thumb, title: `Box ${badge}`, badge, note: '$0.00 · CC0' }));
    const sheet = await bakery.contactSheet(cards, 'Assets for test');
    const size = pngSize(sheet);
    expect(size.width).toBe(1080);
    expect(size.height).toBe(110 + 2 * 450);
  });
});
