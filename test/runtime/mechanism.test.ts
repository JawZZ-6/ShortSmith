import { describe, expect, it } from 'vitest';
import { kitMechanism } from '../../src/kit/registry.ts';
import { crankAngleAt, mechanismEvents, pistonTravel, rodAngle, solveMechanism, strokeAt, valveLift } from '../../src/runtime/mechanism.ts';

describe('crankAngleAt', () => {
  it('integrates rpm keys: 60 rpm for 2 s is 720°', () => expect(crankAngleAt([{ at: 0, rpm: 60 }], 2)).toBeCloseTo(720));
  it('ramps smoothly: 0→60 rpm over 2 s covers 360°', () => expect(crankAngleAt([{ at: 0, rpm: 0 }, { at: 2, rpm: 60 }], 2)).toBeCloseTo(360));
  it('holds the first rpm before the first key', () => expect(crankAngleAt([{ at: 1, rpm: 60 }], 1)).toBeCloseTo(360));
  it('holds the last rpm after the last key and stops at 0', () => {
    const k = [{ at: 0, rpm: 60 }, { at: 1, rpm: 0 }];
    expect(crankAngleAt(k, 5)).toBeCloseTo(crankAngleAt(k, 1));
    expect(crankAngleAt(k, 1)).toBeCloseTo(180);
  });
  it('adds the phase', () => expect(crankAngleAt([{ at: 0, rpm: 60 }], 0, 90)).toBe(90));
  it('never runs backwards across a ramp', () => {
    const k = [{ at: 0, rpm: 30 }, { at: 1, rpm: 3000 }, { at: 2, rpm: 0 }];
    let last = -1;
    for (let t = 0; t <= 3; t += 0.01) {
      const a = crankAngleAt(k, t);
      expect(a).toBeGreaterThanOrEqual(last);
      last = a;
    }
  });
});

describe('crank-slider', () => {
  it('matches the closed form', () => {
    const r = 0.0289;
    const l = 0.103;
    const y = (d: number) => r * Math.cos((d * Math.PI) / 180) + Math.sqrt(l * l - (r * Math.sin((d * Math.PI) / 180)) ** 2);
    expect(pistonTravel(73, 2 * r, l)).toBeCloseTo(y(0) - y(73), 9);
    expect(pistonTravel(180, 2 * r, l)).toBeCloseTo(2 * r, 9);
    expect(pistonTravel(0, 2 * r, l)).toBe(0);
  });
  it('swings the rod most at 90°', () => expect(rodAngle(90, 0.0578, 0.103)).toBeCloseTo((Math.asin(0.0289 / 0.103) * 180) / Math.PI, 9));
});

describe('valveLift', () => {
  it('opens the intake valve only in its window', () => {
    expect(valveLift(200, -10, 220, 0.0075)).toBeGreaterThan(0);
    expect(valveLift(300, -10, 220, 0.0075)).toBe(0);
    expect(valveLift(715, -10, 220, 0.0075)).toBeGreaterThan(0); // wraps
    expect(valveLift(105, -10, 220, 0.0075)).toBeCloseTo(0.0075, 6);
    expect(valveLift(105 + 720 * 3, -10, 220, 0.0075)).toBeCloseTo(0.0075, 6);
  });
  it('opens the exhaust window that crosses 720', () => {
    expect(valveLift(5, 500, 730, 0.0075)).toBeGreaterThan(0);
    expect(valveLift(20, 500, 730, 0.0075)).toBe(0);
  });
});

it('names the strokes', () => expect([10, 200, 400, 600, 730].map(strokeAt)).toEqual(['intake', 'compression', 'power', 'exhaust', 'intake']));

describe('solveMechanism', () => {
  const d = kitMechanism('engine-4t-single', {});
  it('moves the piston down by the crank-slider travel', () => {
    const p = solveMechanism(d, 90);
    expect(d.rest.piston.position[1] - p.piston.position[1]).toBeCloseTo(pistonTravel(90, 0.0578, 0.103), 9);
  });
  it('keeps the rod on the piston pin and its big end on the crankpin', () => {
    for (const th of [0, 37, 90, 211, 300]) {
      const p = solveMechanism(d, th);
      expect(p.conrod.position[1]).toBeCloseTo(p.piston.position[1], 9);
      // The big end: rod origin plus the rod's length along its local −Y, turned by its quaternion about Z.
      const [, , qz, qw] = p.conrod.quaternion;
      const ang = 2 * Math.atan2(qz, qw);
      const big = [p.conrod.position[0] + 0.103 * Math.sin(ang), p.conrod.position[1] - 0.103 * Math.cos(ang)];
      const rad = (th * Math.PI) / 180;
      expect(big[0]).toBeCloseTo(-0.0289 * Math.sin(rad), 6);
      expect(big[1]).toBeCloseTo(0.0289 * Math.cos(rad), 6);
    }
  });
  it('turns the camshaft half as far as the crank', () => {
    const [, , qz, qw] = solveMechanism(d, 180).camshaft.quaternion;
    expect((2 * Math.atan2(qz, qw) * 180) / Math.PI).toBeCloseTo(90, 6);
  });
  it('opens the intake valve along its axis in the intake stroke only', () => {
    const at = (th: number) => {
      const p = solveMechanism(d, th)['intake-valve'].position;
      const r = d.rest['intake-valve'].position;
      return Math.hypot(p[0] - r[0], p[1] - r[1]);
    };
    expect(at(105)).toBeCloseTo(0.0075, 6);
    expect(at(400)).toBe(0);
  });
  it('shortens the spring as its valve opens', () => {
    const s = solveMechanism(d, 105)['intake-spring'].scale[1];
    expect(s).toBeLessThan(1);
    expect(solveMechanism(d, 400)['intake-spring'].scale[1]).toBe(1);
  });
  it('moves chain links along the loop at the crank sprocket rim speed and keeps them evenly spaced', () => {
    const a = solveMechanism(d, 0);
    const b = solveMechanism(d, 360);
    const n = Object.keys(d.rest).filter((k) => k.startsWith('chain-link-')).length;
    // A full crank turn moves each link 2π r1 along the loop: link 0 lands near where link k was.
    const r1 = (d.joints.find((j) => j.kind === 'chain') as { drive: { radiusM: number }; spacingM: number }).drive.radiusM;
    const spacing = (d.joints.find((j) => j.kind === 'chain') as { spacingM: number }).spacingM;
    const k = Math.round((2 * Math.PI * r1) / spacing) % n;
    const name = (i: number) => `chain-link-${String(i).padStart(3, '0')}`;
    const p0 = b[name(0)].position;
    const pk = a[name(k)].position;
    expect(Math.hypot(p0[0] - pk[0], p0[1] - pk[1])).toBeLessThan(spacing);
  });
});

describe('mechanismEvents', () => {
  const d = kitMechanism('engine-4t-single', {});
  it('lists spark times: 120 rpm for 3 s fires 3 times', () => {
    const ev = mechanismEvents(d, [{ at: 0, rpm: 120 }], 3).filter((e) => e.name === 'spark');
    expect(ev.map((e) => e.index)).toEqual([1, 2, 3]);
    expect(ev[0].time).toBeCloseTo(350 / 720, 4);
    expect(ev[2].time).toBeCloseTo(2 + 350 / 720, 4);
  });
  it('returns events in time order, including TDC at t = 0', () => {
    const ev = mechanismEvents(d, [{ at: 0, rpm: 60 }], 1);
    expect(ev.find((e) => e.name === 'tdc')).toMatchObject({ time: 0, index: 1 });
    for (let i = 1; i < ev.length; i++) expect(ev[i].time).toBeGreaterThanOrEqual(ev[i - 1].time);
  });
  it('finds nothing while the crank stands still', () => {
    expect(mechanismEvents(d, [{ at: 0, rpm: 0 }], 5, 30).filter((e) => e.name === 'spark')).toEqual([]);
  });
});
