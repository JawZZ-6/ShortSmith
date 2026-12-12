import * as THREE from 'three';
import type { Scene } from '../src/scene/schema.ts';

/**
 * Key and rim lights with soft shadows (design 2026-12-10 §7). The key light's shadow frustum follows the shadow-casting
 * objects each frame (a pure function of their poses), so moving machines keep crisp shadows. Nothing is added for a
 * scene with no key light, so older scenes render exactly as before.
 */

interface LightRig {
  key: THREE.DirectionalLight;
  dir: THREE.Vector3;
  casters: THREE.Object3D[];
}

let rig: LightRig | null = null;

export function setupLights(
  three: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  scene: Scene,
  casters: THREE.Object3D[],
  receivers: THREE.Object3D[],
  catcher: boolean,
): void {
  rig = null;
  const l = scene.lights;
  if (!l?.key) return;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap;
  const key = new THREE.DirectionalLight(l.key.color, l.key.intensity);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.01;
  key.shadow.radius = 2 + l.key.softness * 24;
  key.shadow.blurSamples = 16;
  three.add(key, key.target);
  const dir = new THREE.Vector3(...l.key.direction).normalize();
  if (l.rim) {
    const rim = new THREE.DirectionalLight(l.rim.color, l.rim.intensity);
    rim.position.copy(new THREE.Vector3(...l.rim.direction).normalize().multiplyScalar(-10));
    three.add(rim, rim.target);
  }
  for (const c of casters) {
    c.traverse((n) => {
      const m = n as THREE.Mesh;
      if (m.isMesh) m.castShadow = m.receiveShadow = true;
    });
  }
  for (const r of receivers) {
    r.traverse((n) => {
      const m = n as THREE.Mesh;
      if (m.isMesh) m.receiveShadow = true;
    });
  }
  const g = l.ground;
  if (catcher && g !== null) {
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.ShadowMaterial({ opacity: g?.shadow ?? 0.5 }));
    plane.name = 'shadow-catcher';
    plane.rotation.x = -Math.PI / 2;
    plane.position.y = (g?.y ?? 0) + 0.0005;
    plane.receiveShadow = true;
    three.add(plane);
  }
  rig = { key, dir, casters };
}

const box = new THREE.Box3();
const part = new THREE.Box3();
const centre = new THREE.Vector3();
const size = new THREE.Vector3();

/** Fits the key light's shadow camera around the casters as they are posed now. */
export function updateLights(): void {
  if (!rig) return;
  box.makeEmpty();
  for (const c of rig.casters) {
    if (!c.visible) continue;
    c.updateMatrixWorld(true);
    part.setFromObject(c);
    if (!part.isEmpty()) box.union(part);
  }
  if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 1, 1));
  box.getCenter(centre);
  const r = Math.max(0.05, box.getSize(size).length() / 2) * 1.3;
  const { key, dir } = rig;
  key.target.position.copy(centre);
  key.position.copy(centre).addScaledVector(dir, -r * 3);
  const cam = key.shadow.camera;
  cam.left = cam.bottom = -r;
  cam.right = cam.top = r;
  cam.near = r * 0.5;
  // A low sun throws long shadows: reach as far past the casters as their height's shadow runs along the ground.
  const sinEl = Math.max(0.1, -dir.y / dir.length());
  cam.far = r * 4 + ((box.max.y - box.min.y) / sinEl) * 1.15;
  cam.updateProjectionMatrix();
  key.target.updateMatrixWorld();
  key.updateMatrixWorld();
}
