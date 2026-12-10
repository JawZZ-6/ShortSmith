import { kitMechanism } from '../kit/registry.ts';
import type { MechanismDef } from '../kit/types.ts';
import { crankAngleAt, maxRpmBetween, pistonTravel, rpmAt, valveLift } from '../runtime/mechanism.ts';
import type { Anchor, MechanismCue, Scene, SceneObject } from './schema.ts';
import type { ValidationError } from './validate.ts';

/**
 * Mechanism checks (design 2026-12-10 §2): parts that would collide, valve timing no engine runs with (errors), and
 * motion too fast to read or slow motion nobody is told about (warnings). Each message says what to change.
 */

/** Above this on-screen rpm (two turns a second) a label on a moving part cannot be read. */
export const READABLE_RPM = 120;
/** realRpm more than this many times the on-screen speed needs a line on screen saying so. */
const SLOW_FACTOR = 10;
const MAX_OVERLAP_DEG = 90;

function defOf(o: SceneObject): MechanismDef | null {
  if (!o.kit) return null;
  try {
    return kitMechanism(o.kit.type, o.kit.params ?? {});
  } catch {
    return null; // the params error is reported by validation
  }
}

/** "12° after TDC", "30° before BDC": a crank angle of the 720° cycle, named from the nearest dead centre. */
export function crankWords(deg: number): string {
  const d = Math.round((((deg % 360) + 360) % 360));
  if (d <= 90) return d === 0 ? 'TDC' : `${d}° after TDC`;
  if (d >= 270) return d === 360 ? 'TDC' : `${360 - d}° before TDC`;
  if (d === 180) return 'BDC';
  return d < 180 ? `${180 - d}° before BDC` : `${d - 180}° after BDC`;
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Valve-piston gaps over the 720° cycle, per interference pair. */
function interference(def: MechanismDef, o: SceneObject, cue: MechanismCue | undefined, duration: number): string[] {
  const out: string[] = [];
  const piston = def.joints.find((j) => j.kind === 'piston');
  if (!piston || piston.kind !== 'piston') return out;
  for (const pair of def.interference) {
    if (pair.check !== 'valve-piston') continue;
    const valve = def.joints.find((j) => j.kind === 'valve' && j.node === pair.a);
    if (!valve || valve.kind !== 'valve') continue;
    const angle = ((def.deck.valveAngleDeg[pair.a] ?? 0) * Math.PI) / 180;
    // The head leans with the valve: its outer edge sits radius × sin(angle) closer to the crown than its centre.
    const edge = (def.deck.valveHeadRadiusM?.[pair.a] ?? 0) * Math.sin(angle);
    const gap = (deg: number) => def.deck.clearanceAtTdcM + pistonTravel(deg, piston.strokeM, piston.rodM) - valveLift(deg, valve.openDeg, valve.closeDeg, valve.liftM) * Math.cos(angle) - edge;
    let worst = Infinity;
    let worstDeg = 0;
    for (let d = 0; d < 720; d++) {
      const g = gap(d);
      if (g < worst) {
        worst = g;
        worstDeg = d;
      }
    }
    if (worst >= pair.minGapM) continue;
    let when = '';
    if (cue) {
      const peak = maxRpmBetween(cue.crank.rpm, 0, duration);
      if (peak > 0) {
        const dt = Math.max(1 / (6 * peak), duration / 100_000); // about a degree a step
        for (let t = 0; t <= duration; t += dt) {
          if (gap(((crankAngleAt(cue.crank.rpm, t, cue.phaseDeg) % 720) + 720) % 720) < pair.minGapM) {
            when = ` (first at ${t.toFixed(2)} s)`;
            break;
          }
        }
      }
    }
    const a = def.labels[pair.a] ?? pair.a;
    const b = def.labels[pair.b] ?? pair.b;
    out.push(
      `The ${lower(a)} hits the ${lower(b)} at ${crankWords(worstDeg)}${when}: they would be ${((pair.minGapM - worst) * 1000).toFixed(1)} mm too close. ` +
        `On "${o.id}", lower the lift or the compression, or open the valve later.`,
    );
  }
  return out;
}

/** Valve windows no running engine has. */
function timing(def: MechanismDef): string[] {
  const out: string[] = [];
  const valve = (n: string) => def.joints.find((j) => j.kind === 'valve' && j.node === n) as { openDeg: number; closeDeg: number } | undefined;
  const intake = valve('intake-valve');
  const exhaust = valve('exhaust-valve');
  if (intake && intake.closeDeg < 180) out.push(`the intake must close after BDC (it closes ${crankWords(intake.closeDeg)}): raise intakeCloseAbdc to 0 or more (30-60 is typical)`);
  if (exhaust && exhaust.openDeg > 540) out.push(`the exhaust must open before BDC (it opens ${crankWords(exhaust.openDeg)}): raise exhaustOpenBbdc to 0 or more (30-60 is typical)`);
  if (intake && exhaust) {
    const overlap = exhaust.closeDeg - (intake.openDeg + 720);
    if (overlap >= MAX_OVERLAP_DEG) out.push(`the valves overlap by ${Math.round(overlap)}° around TDC (both open at once): keep it under ${MAX_OVERLAP_DEG}° (10-40° is typical for a road engine)`);
  }
  return out;
}

export function mechanismErrors(scene: Scene): ValidationError[] {
  const out: ValidationError[] = [];
  for (const [i, o] of scene.objects.entries()) {
    const def = defOf(o);
    if (!def) continue;
    const cue = scene.mechanisms?.find((m) => m.object === o.id);
    for (const m of [...timing(def), ...interference(def, o, cue, scene.format.duration)]) out.push({ path: `objects[${i}].kit.params`, message: m });
  }
  return out;
}

/** The nodes of a machine that move: jointed nodes, chain links, and everything parented under them. */
function movingParts(def: MechanismDef): Set<string> {
  const moving = new Set<string>();
  for (const j of def.joints) {
    if (j.kind === 'chain') j.nodes.forEach((n) => moving.add(n));
    else moving.add(j.node);
  }
  const parents = def.parents ?? {};
  const moves = (n: string): boolean => moving.has(n) || (parents[n] !== undefined && moves(parents[n]));
  for (const n of Object.keys(def.rest)) if (moves(n)) moving.add(n);
  return moving;
}

const SPEED_WORDS = /speed|slow|real[- ]?time|\d\s*[x×]|[x×]\s*\d|1\s*\/\s*\d+/i;

export function mechanismWarnings(scene: Scene): ValidationError[] {
  const out: ValidationError[] = [];
  const cues = new Map((scene.mechanisms ?? []).map((m) => [m.object, m]));
  const defs = new Map<string, MechanismDef | null>();
  const def = (id: string) => {
    if (!defs.has(id)) {
      const o = scene.objects.find((x) => x.id === id);
      defs.set(id, o ? defOf(o) : null);
    }
    return defs.get(id) ?? null;
  };

  // Labels and arrows on moving parts while they spin too fast to read.
  scene.overlays?.forEach((ov, i) => {
    const anchors: Anchor[] = ov.type === 'arrow' ? [ov.from, ov.to] : [ov.anchor];
    for (const a of anchors) {
      if (!('object' in a) || !a.node) continue;
      const cue = cues.get(a.object);
      const d = def(a.object);
      if (!cue || !d || !movingParts(d).has(a.node)) continue;
      const peak = maxRpmBetween(cue.crank.rpm, ov.start, ov.end);
      if (peak <= READABLE_RPM) continue;
      out.push({
        path: `overlays[${i}]`,
        message:
          `this ${ov.type} rides on "${a.node}" while "${a.object}" turns at up to ${Math.round(peak)} rpm on screen: too fast to follow. ` +
          `Slow the crank to ${READABLE_RPM} rpm or less (30-60 reads well) while it is up, and give the real speed with realRpm.`,
      });
      break;
    }
  });

  // Slow motion nobody is told about: every stretch where the engine turns more than SLOW_FACTOR× slower than real
  // needs an overlay that mentions speed on screen during it.
  const speedTexts = (scene.overlays ?? []).filter((o) => 'text' in o && SPEED_WORDS.test(o.text));
  const { duration } = scene.format;
  scene.mechanisms?.forEach((m, i) => {
    const real = m.crank.realRpm;
    if (!real) return;
    const slow = (t: number) => {
      const r = rpmAt(m.crank.rpm, t);
      return r > 0 && real / r > SLOW_FACTOR;
    };
    const step = Math.min(0.05, duration / 200);
    const spans: [number, number][] = [];
    for (let t = 0; t <= duration + 1e-9; t += step) {
      if (!slow(t)) continue;
      const last = spans[spans.length - 1];
      if (last && t - last[1] <= step * 1.5) last[1] = t;
      else spans.push([t, t]);
    }
    const unsaid = spans.find(([a, b]) => !speedTexts.some((o) => o.start <= b && o.end >= a));
    if (!unsaid) return;
    const factor = Math.round(real / rpmAt(m.crank.rpm, (unsaid[0] + unsaid[1]) / 2));
    out.push({
      path: `mechanisms[${i}].crank.realRpm`,
      message:
        `"${m.object}" really turns at ${real} rpm but about ${factor}× slower on screen from ${unsaid[0].toFixed(1)} s to ${unsaid[1].toFixed(1)} s, and nothing on screen says so then. ` +
        `Add a text overlay such as "1/${factor} speed" while it runs slowed.`,
    });
  });
  return out;
}
