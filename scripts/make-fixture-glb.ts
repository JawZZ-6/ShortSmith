/**
 * Generates the fixture library assets used by tests and the smoke example:
 *   test/fixtures/library/box-01     a 1 m box (base at y=0)
 *   test/fixtures/library/sphere-01  a 0.5 m radius sphere (base at y=0)
 * Run once: node scripts/make-fixture-glb.ts
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

// GLTFExporter uses the browser FileReader to turn Blobs into bytes; Node has Blob but no FileReader.
class NodeFileReader {
  result: ArrayBuffer | string | null = null;
  onload: ((ev: { target: NodeFileReader }) => void) | null = null;
  onloadend: ((ev: { target: NodeFileReader }) => void) | null = null;
  readAsArrayBuffer(blob: Blob) {
    void blob.arrayBuffer().then((buf) => this.finish(buf));
  }
  readAsDataURL(blob: Blob) {
    void blob.arrayBuffer().then((buf) =>
      this.finish(`data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(buf).toString('base64')}`),
    );
  }
  private finish(result: ArrayBuffer | string) {
    this.result = result;
    this.onload?.({ target: this });
    this.onloadend?.({ target: this });
  }
}
(globalThis as unknown as { FileReader: unknown }).FileReader = NodeFileReader;

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures', 'library');

async function exportGlb(object: THREE.Object3D): Promise<Buffer> {
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(object, { binary: true });
  return Buffer.from(result as ArrayBuffer);
}

async function writeAsset(id: string, name: string, tags: string[], heightM: number, mesh: THREE.Mesh) {
  const dir = path.join(root, id);
  await mkdir(dir, { recursive: true });
  const scene = new THREE.Scene();
  scene.add(mesh);
  await writeFile(path.join(dir, 'model.glb'), await exportGlb(scene));
  const meta = {
    id,
    name,
    tags,
    kind: 'object',
    source: 'procedural',
    license: 'CC0-1.0',
    realSize: { height_m: heightM },
    up: 'Y',
    forward: '-Z',
    pivot: 'base',
    animations: [],
    createdAt: '2026-12-08T00:00:00.000Z',
  };
  await writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
  console.log(`wrote ${dir}`);
}

const boxGeo = new THREE.BoxGeometry(1, 1, 1);
boxGeo.translate(0, 0.5, 0);
const box = new THREE.Mesh(boxGeo, new THREE.MeshStandardMaterial({ color: 0xd9822b, roughness: 0.45, metalness: 0.0 }));
box.name = 'box';
await writeAsset('box-01', 'Box (1 m)', ['box', 'cube', 'fixture'], 1, box);

const sphereGeo = new THREE.SphereGeometry(0.5, 48, 24);
sphereGeo.translate(0, 0.5, 0);
const sphere = new THREE.Mesh(sphereGeo, new THREE.MeshStandardMaterial({ color: 0xe8e8ec, roughness: 0.08, metalness: 1.0 }));
sphere.name = 'sphere';
await writeAsset('sphere-01', 'Chrome sphere (1 m)', ['sphere', 'ball', 'chrome', 'fixture'], 1, sphere);
