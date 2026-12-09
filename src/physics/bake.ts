import RAPIER from '@dimforge/rapier3d-compat';
import { Euler, MathUtils, Quaternion } from 'three';
import type { Contact, PhysicsBake, Size } from './track.ts';

export type { Contact, PhysicsBake, Size } from './track.ts';
import type { Scene, SceneObject } from '../scene/schema.ts';
import { evaluateScene } from '../runtime/evaluate.ts';
import type { Body } from './schema.ts';

/**
 * Rigid-body bake (craft addendum §1): Rapier steps the scene at a fixed 1/(fps × substeps) and records every dynamic
 * body's pose once per video frame. Rendering only plays these tracks back, so frames never depend on timing.
 */

/** Density used when a body gives no mass (kg/m³, light wood). */
export const DEFAULT_DENSITY = 400;
/** Velocity changes below this are resting contact, not impacts. */
const IMPACT_MIN_SPEED = 0.25;
/** Impacts of the same pair closer than this are one impact. */
const IMPACT_MERGE_SEC = 0.12;

let init: Promise<void> | null = null;
async function rapier(): Promise<typeof RAPIER> {
  init ??= RAPIER.init();
  await init;
  return RAPIER;
}

export async function physicsEngine(): Promise<string> {
  // "contacts v2": impacts measured by velocity change (older bakes summed resting force); bumping it re-bakes caches.
  return `rapier3d-compat ${(await rapier()).version()} contacts v2`;
}

const r6 = (x: number) => {
  const v = Math.round(x * 1e6) / 1e6;
  return v === 0 ? 0 : v;
};

function scaleOf(o: SceneObject): [number, number, number] {
  const s = o.transform.scale ?? 1;
  return typeof s === 'number' ? [s, s, s] : s;
}

/** Full collider size [w, h, d] in metres: the body's size override, else the asset's measured size × scale. */
export function colliderSize(body: Body, o: SceneObject, size: Size | undefined): [number, number, number] | null {
  if (body.size !== undefined) return typeof body.size === 'number' ? [body.size, body.size, body.size] : body.size;
  if (!size) return null;
  const [sx, sy, sz] = scaleOf(o);
  return [size.w * sx, size.h * sy, size.d * sz];
}

function rotationOf(o: SceneObject): Quaternion {
  const r = o.transform.rotation ?? [0, 0, 0];
  return new Quaternion().setFromEuler(new Euler(MathUtils.degToRad(r[0]), MathUtils.degToRad(r[1]), MathUtils.degToRad(r[2]), 'XYZ'));
}

export async function bakePhysics(scene: Scene, sizes: Record<string, Size>): Promise<PhysicsBake> {
  const physics = scene.physics;
  if (!physics) throw new Error('the scene has no physics section');
  const R = await rapier();
  const { fps, duration } = scene.format;
  const sub = physics.substeps;
  const dt = 1 / (fps * sub);
  const frames = Math.round(duration * fps) + 1;
  const world = new R.World({ x: physics.gravity[0], y: physics.gravity[1], z: physics.gravity[2] });
  world.timestep = dt;
  const events = new R.EventQueue(true);
  const names = new Map<number, string>();
  try {
    if (physics.ground) {
      const g = world.createRigidBody(R.RigidBodyDesc.fixed());
      const c = world.createCollider(
        R.ColliderDesc.cuboid(500, 0.5, 500)
          .setTranslation(0, physics.ground.y - 0.5, 0)
          .setFriction(physics.ground.friction)
          .setRestitution(physics.ground.restitution),
        g,
      );
      names.set(c.handle, 'ground');
    }

    interface Live {
      body: Body;
      object: SceneObject;
      rb: RAPIER.RigidBody;
      started: boolean;
      fallen: boolean;
      track?: { p: number[]; q: number[] };
    }
    const live: Live[] = [];
    for (const body of physics.bodies) {
      const o = scene.objects.find((x) => x.id === body.object);
      if (!o) throw new Error(`physics body "${body.object}" is not an object of the scene`);
      const size = colliderSize(body, o, sizes[o.id]);
      if (!size) throw new Error(`physics body "${o.id}" needs a size: its asset has no measured size`);
      const [w, h, d] = size;
      const p = o.transform.position;
      const q = rotationOf(o);
      const desc =
        body.type === 'fixed'
          ? R.RigidBodyDesc.fixed()
          : body.type === 'kinematic' || body.start > 0
            ? R.RigidBodyDesc.kinematicPositionBased()
            : R.RigidBodyDesc.dynamic();
      desc.setTranslation(p[0], p[1], p[2]).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
      if (body.type === 'dynamic') desc.setCcdEnabled(true);
      const rb = world.createRigidBody(desc);
      let shape: RAPIER.ColliderDesc;
      const radius = Math.max(w, d) / 2;
      switch (body.collider) {
        case 'sphere':
          shape = R.ColliderDesc.ball(Math.max(w, h, d) / 2);
          break;
        case 'capsule':
          shape = R.ColliderDesc.capsule(Math.max(0.001, h / 2 - radius), radius);
          break;
        case 'cylinder':
          shape = R.ColliderDesc.cylinder(h / 2, radius);
          break;
        default:
          shape = R.ColliderDesc.cuboid(w / 2, h / 2, d / 2);
      }
      // Model pivots are at the base: the collider's centre is half its height above the body's origin.
      shape.setTranslation(0, h / 2, 0).setRestitution(body.restitution).setFriction(body.friction);
      if (body.mass !== undefined) shape.setMass(body.mass);
      else shape.setDensity(DEFAULT_DENSITY);
      if (body.type !== 'fixed') shape.setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(0);
      const collider = world.createCollider(shape, rb);
      names.set(collider.handle, o.id);
      const entry: Live = { body, object: o, rb, started: body.type === 'dynamic' && body.start === 0, fallen: false };
      if (body.type === 'dynamic') {
        entry.track = { p: [], q: [] };
        if (entry.started) setVelocities(rb, body);
      }
      live.push(entry);
    }
    const dynamics = live.filter((l) => l.body.type === 'dynamic');
    const [gx, gy, gz] = physics.gravity;
    /** Each started dynamic body's velocity before the step, to measure how much a contact changed it. */
    const before = new Map<string, { x: number; y: number; z: number }>();
    /** Velocity change in the last step beyond what gravity alone gives: an impact jolts it, resting weight does not. */
    const jolt = (id: string): number => {
      const v0 = before.get(id);
      const l = dynamics.find((d) => d.object.id === id);
      if (!v0 || !l) return 0;
      const v1 = l.rb.linvel();
      return Math.hypot(v1.x - v0.x - gx * dt, v1.y - v0.y - gy * dt, v1.z - v0.z - gz * dt);
    };

    const record = () => {
      for (const l of live) {
        if (!l.track) continue;
        const t = l.rb.translation();
        const r = l.rb.rotation();
        l.track.p.push(r6(t.x), r6(t.y), r6(t.z));
        l.track.q.push(r6(r.x), r6(r.y), r6(r.z), r6(r.w));
      }
    };

    const contacts: Contact[] = [];
    const lastByPair = new Map<string, Contact>();
    const fellOut: { object: string; t: number }[] = [];
    record();
    for (let f = 0; f < frames - 1; f++) {
      for (let k = 0; k < sub; k++) {
        const ts = (f + k / sub) / fps;
        const te = (f + (k + 1) / sub) / fps;
        for (const l of live) {
          if (l.fallen) continue;
          if (l.body.type === 'dynamic' && !l.started && ts >= l.body.start - 1e-9) {
            l.rb.setBodyType(R.RigidBodyType.Dynamic, true);
            setVelocities(l.rb, l.body);
            l.started = true;
          }
          if (l.body.type === 'dynamic' && l.started) {
            for (const imp of l.body.impulses) {
              if (imp.at >= ts - 1e-9 && imp.at < te - 1e-9) {
                const v = { x: imp.impulse[0], y: imp.impulse[1], z: imp.impulse[2] };
                if (imp.point) {
                  const c = l.rb.translation();
                  l.rb.applyImpulseAtPoint(v, { x: c.x + imp.point[0], y: c.y + imp.point[1], z: c.z + imp.point[2] }, true);
                } else l.rb.applyImpulse(v, true);
              }
            }
          }
        }
        // Kinematic bodies move to where their own motion puts them at the end of this step.
        const kin = live.filter((l) => l.body.type === 'kinematic');
        if (kin.length) {
          const state = evaluateScene(scene, te);
          for (const l of kin) {
            const fr = state.objects[l.object.id];
            l.rb.setNextKinematicTranslation({ x: fr.position[0], y: fr.position[1], z: fr.position[2] });
            l.rb.setNextKinematicRotation({ x: fr.quaternion[0], y: fr.quaternion[1], z: fr.quaternion[2], w: fr.quaternion[3] });
          }
        }
        before.clear();
        for (const l of dynamics) if (l.started && !l.fallen) before.set(l.object.id, { ...l.rb.linvel() });
        world.step(events);
        events.drainContactForceEvents((e) => {
          const a = names.get(e.collider1()) ?? '?';
          const b = names.get(e.collider2()) ?? '?';
          // The force of a resting contact carries the weight it supports every step, so it is not a measure of impact;
          // the velocity change the contact caused is.
          const speed = Math.max(jolt(a), jolt(b));
          if (!Number.isFinite(speed) || speed < IMPACT_MIN_SPEED) return;
          const [x, y] = a < b ? [a, b] : [b, a];
          const key = `${x}\0${y}`;
          const prev = lastByPair.get(key);
          if (prev && te - prev.t < IMPACT_MERGE_SEC) {
            prev.speed = r6(Math.max(prev.speed, speed));
            return;
          }
          const c: Contact = { t: r6(te), a: x, b: y, speed: r6(speed) };
          contacts.push(c);
          lastByPair.set(key, c);
        });
      }
      for (const l of live) {
        if (!l.track || l.fallen) continue;
        if (l.rb.translation().y < physics.killY) {
          l.fallen = true;
          fellOut.push({ object: l.object.id, t: r6((f + 1) / fps) });
          l.rb.setBodyType(R.RigidBodyType.Fixed, false);
        }
      }
      record();
    }
    const tracks: PhysicsBake['tracks'] = {};
    for (const l of live) if (l.track) tracks[l.object.id] = l.track;
    contacts.sort((p, q) => p.t - q.t || p.a.localeCompare(q.a) || p.b.localeCompare(q.b));
    return { version: 1, engine: await physicsEngine(), fps, frames, tracks, contacts, fellOut };
  } finally {
    events.free();
    world.free();
  }
}

function setVelocities(rb: RAPIER.RigidBody, body: Body): void {
  if (body.velocity) rb.setLinvel({ x: body.velocity[0], y: body.velocity[1], z: body.velocity[2] }, true);
  if (body.angularVelocity) rb.setAngvel({ x: body.angularVelocity[0], y: body.angularVelocity[1], z: body.angularVelocity[2] }, true);
}
