import * as THREE from 'three';
import { bikeState, type BikeMotion } from '../src/world/bike-motion.ts';
import type { BikeRig } from '../src/world/rig.ts';

/**
 * J's-world bikes in the render page (design 2026-12-11 §3): the root's pose comes from evaluateScene; here the moving
 * groups the prep recipe made (grp_*) take their pose for time t. Steering turns grp_steer about the steering axis,
 * the fork slider slides up that axis as the fork compresses, the swingarm swings with the rear shock, and the wheels
 * roll about their axles.
 */

interface Part {
  node: THREE.Object3D;
  restQ: THREE.Quaternion;
  restP: THREE.Vector3;
}
interface BikeObject {
  root: THREE.Object3D;
  /** Soft darkening on the ground under the tyres and the bike (see contactShadow). */
  contact: { patches: THREE.Object3D; body: THREE.Mesh };
  /** Where the tyres touch the ground now (the path point; the chassis root sits lower by the suspension's sag). */
  ground: THREE.Vector3;
  rig: BikeRig;
  motion: BikeMotion;
  steer?: Part;
  slider?: Part;
  wheelFront?: Part;
  wheelRear?: Part;
  swingarm?: Part;
  kickstand?: Part;
  /** The steering axis in the steer group's own frame and in the slider's parent frame. */
  axisInParent: THREE.Vector3;
}

const bikes: BikeObject[] = [];
const X = new THREE.Vector3(1, 0, 0);
const _q = new THREE.Quaternion();

export function resetBikes(): void {
  bikes.length = 0;
}

function part(root: THREE.Object3D, group: string): Part | undefined {
  const node = root.getObjectByName(`grp_${group}`);
  return node ? { node, restQ: node.quaternion.clone(), restP: node.position.clone() } : undefined;
}

/**
 * A soft black spot on the ground, w × l metres: a finely divided plane whose vertex alpha falls in a smooth bell from
 * `core` at the centre to 0 at the rim (vertex alpha, as the place's soft trail edges use).
 */
function decal(core: number, w: number, l: number): THREE.Mesh {
  const g = new THREE.PlaneGeometry(w, l, 24, 24).rotateX(-Math.PI / 2);
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    const r = Math.min(1, Math.hypot(pos.getX(i) / (w / 2), pos.getZ(i) / (l / 2)));
    col[i * 4 + 3] = core * Math.pow(1 - r * r, 1.6);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, toneMapped: false }));
  m.renderOrder = 1;
  m.castShadow = m.receiveShadow = false;
  return m;
}

/**
 * Contact shadow: the ground right under a bike sees less of the sky (the bike blocks it), so it is darker there in
 * any light, most of all where the tyres touch. Shadow maps only give the sun's shadow; under an overcast sky or a low
 * sun a bike would look as if it floated. Two soft spots at the tyre patches and a wide faint one under the bike.
 */
function contactShadow(rig: BikeRig): { patches: THREE.Object3D; body: THREE.Mesh } {
  const patches = new THREE.Group();
  for (const z of [-rig.wheelbaseM / 2, rig.wheelbaseM / 2]) {
    const d = decal(0.85, 0.42, 0.75);
    d.position.z = z;
    patches.add(d);
  }
  const body = decal(0.55, 1.3, rig.wheelbaseM + 1.1);
  return { patches, body };
}

export function registerBike(_id: string, root: THREE.Object3D, rig: BikeRig, motion: BikeMotion, three?: THREE.Scene): void {
  const steer = part(root, 'steer');
  const axis = new THREE.Vector3(...rig.steerAxis.dir).normalize();
  // The slider's parent is the steer group: express the axis in its rest frame.
  const axisInParent = steer ? axis.clone().applyQuaternion(steer.restQ.clone().invert()) : axis;
  const contact = contactShadow(rig);
  three?.add(contact.patches, contact.body);
  bikes.push({ root, contact, ground: new THREE.Vector3(), rig, motion, steer, slider: part(root, 'forkSlider'), wheelFront: part(root, 'wheelFront'), wheelRear: part(root, 'wheelRear'), swingarm: part(root, 'swingarm'), kickstand: part(root, 'kickstand'), axisInParent });
}

export function applyBikes(t: number): void {
  for (const b of bikes) {
    const st = bikeState(b.rig, b.motion, t);
    b.ground.fromArray(st.position);
    if (b.steer) {
      const axis = new THREE.Vector3(...b.rig.steerAxis.dir).normalize();
      b.steer.node.quaternion.copy(b.steer.restQ).premultiply(_q.setFromAxisAngle(axis, st.steer));
    }
    if (b.slider) b.slider.node.position.copy(b.slider.restP).addScaledVector(b.axisInParent, st.forkCompression);
    // The swingarm turns about its pivot's side-to-side axis (the bike's X) as the rear shock works.
    if (b.swingarm) b.swingarm.node.quaternion.copy(b.swingarm.restQ).premultiply(_q.setFromAxisAngle(X, st.swingarm));
    if (b.wheelFront) b.wheelFront.node.quaternion.copy(b.wheelFront.restQ).multiply(_q.setFromAxisAngle(X, -st.wheelFront));
    if (b.wheelRear) b.wheelRear.node.quaternion.copy(b.wheelRear.restQ).multiply(_q.setFromAxisAngle(X, -st.wheelRear));
    // Parked, the kickstand swings about its hinge (its group's origin) down to the ground.
    if (b.kickstand && b.rig.kickstand) {
      const hinge = new THREE.Vector3(...b.rig.kickstand.hinge).normalize();
      b.kickstand.node.quaternion.copy(b.kickstand.restQ).premultiply(_q.setFromAxisAngle(hinge, st.kickstand));
    }
  }
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();

/**
 * Lays each bike's contact shadow on the ground under it as posed now (after the root and its parts moved): the tyre
 * spots at the two contact points, the wide spot under the centre of mass, which a lean carries to the inside.
 */
export function placeContactShadows(): void {
  for (const b of bikes) {
    const { patches, body } = b.contact;
    patches.visible = body.visible = b.root.visible;
    if (!b.root.visible) continue;
    b.root.updateMatrixWorld(true);
    const front = _a.set(0, 0, -b.rig.wheelbaseM / 2).applyMatrix4(b.root.matrixWorld);
    const rear = _b.set(0, 0, b.rig.wheelbaseM / 2).applyMatrix4(b.root.matrixWorld);
    const y = b.ground.y + 0.006;
    const yaw = Math.atan2(rear.x - front.x, rear.z - front.z);
    patches.position.set(b.ground.x, y, b.ground.z);
    patches.rotation.set(0, yaw, 0);
    // The centre of mass, about 0.55 m up the bike, dropped straight to the ground.
    const com = _c.set(0, 0.55, 0).applyMatrix4(b.root.matrixWorld);
    body.position.set(com.x, y + 0.001, com.z);
    body.rotation.set(0, yaw, 0);
  }
}
