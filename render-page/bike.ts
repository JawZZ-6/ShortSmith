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

export function registerBike(_id: string, root: THREE.Object3D, rig: BikeRig, motion: BikeMotion): void {
  const steer = part(root, 'steer');
  const axis = new THREE.Vector3(...rig.steerAxis.dir).normalize();
  // The slider's parent is the steer group: express the axis in its rest frame.
  const axisInParent = steer ? axis.clone().applyQuaternion(steer.restQ.clone().invert()) : axis;
  bikes.push({ rig, motion, steer, slider: part(root, 'forkSlider'), wheelFront: part(root, 'wheelFront'), wheelRear: part(root, 'wheelRear'), swingarm: part(root, 'swingarm'), kickstand: part(root, 'kickstand'), axisInParent });
}

export function applyBikes(t: number): void {
  for (const b of bikes) {
    const st = bikeState(b.rig, b.motion, t);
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
