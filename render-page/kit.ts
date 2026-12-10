import * as THREE from 'three';
import { sanitizeNodeName } from '../src/runtime/attach-pose.ts';
import { crankAngleAt, solveMechanism } from '../src/runtime/mechanism.ts';
import type { MechanismDef } from '../src/kit/types.ts';
import type { MechanismCue } from '../src/scene/schema.ts';

/**
 * Kit machines in the render page (design 2026-12-10 §2): each frame, the crank angle comes from the scene's rpm keys
 * and every jointed node takes the solver's local pose. Machines with no mechanism stay at rest.
 */

interface KitObject {
  id: string;
  root: THREE.Object3D;
  def: MechanismDef;
  cue?: MechanismCue;
  nodes: Map<string, THREE.Object3D>;
}

const kits: KitObject[] = [];

export function resetKits(): void {
  kits.length = 0;
}

export function registerKit(id: string, root: THREE.Object3D, def: MechanismDef, cue?: MechanismCue): void {
  const nodes = new Map<string, THREE.Object3D>();
  for (const name of Object.keys(def.rest)) {
    const n = root.getObjectByName(sanitizeNodeName(name));
    if (n) nodes.set(name, n);
  }
  kits.push({ id, root, def, cue, nodes });
}

/** The kit object's named node (for reveals and anchors), or undefined. */
export function kitNode(id: string, name: string): THREE.Object3D | undefined {
  return kits.find((k) => k.id === id)?.nodes.get(name);
}

export function kitObjects(): readonly KitObject[] {
  return kits;
}

export function applyKit(t: number): void {
  for (const k of kits) {
    if (!k.cue) continue;
    const crank = crankAngleAt(k.cue.crank.rpm, t, k.cue.phaseDeg);
    const poses = solveMechanism(k.def, crank);
    for (const [name, p] of Object.entries(poses)) {
      const n = k.nodes.get(name);
      if (!n) continue;
      n.position.fromArray(p.position);
      n.quaternion.fromArray(p.quaternion);
      n.scale.fromArray(p.scale);
    }
  }
}
