import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/** Loads a .glb (no textures) with three.js in Node and returns its scene with world matrices updated. */
export async function loadGlbScene(file: string): Promise<THREE.Object3D> {
  const buf = await readFile(file);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const gltf = await new Promise<{ scene: THREE.Object3D }>((resolve, reject) => new GLTFLoader().parse(ab, '', resolve as never, reject));
  gltf.scene.updateMatrixWorld(true);
  return gltf.scene;
}

/** Number of triangles of every mesh in the scene. */
export function triangles(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((o) => {
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (!g) return;
    n += (g.index ? g.index.count : g.attributes.position!.count) / 3;
  });
  return n;
}

export function worldPos(root: THREE.Object3D, name: string): THREE.Vector3 {
  const o = root.getObjectByName(name);
  if (!o) throw new Error(`no node ${name}`);
  return o.getWorldPosition(new THREE.Vector3());
}
