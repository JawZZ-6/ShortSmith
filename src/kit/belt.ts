import type { Sprocket } from './types.ts';

/** A point on a chain loop: position in the loop's plane and its travel direction (radians from +X). */
export interface BeltPoint {
  x: number;
  y: number;
  angle: number;
}

interface Segment {
  length: number;
  at(s: number): BeltPoint;
}

/**
 * The open (uncrossed) loop around two sprockets, travelled counter-clockwise seen from +Z: up the side to the right of
 * drive→driven, over the driven sprocket, down the other side, round the drive sprocket. Arc length 0 is where the loop
 * leaves the drive sprocket.
 */
export function beltLoop(drive: Sprocket, driven: Sprocket): { length: number; at(s: number): BeltPoint } {
  const [x1, y1] = drive.center;
  const [x2, y2] = driven.center;
  const r1 = drive.radiusM;
  const r2 = driven.radiusM;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const d = Math.hypot(dx, dy);
  if (d <= Math.abs(r2 - r1)) throw new Error('the sprockets overlap: move them further apart');
  const ux = dx / d;
  const uy = dy / d;
  const px = uy; // right-hand perpendicular of u
  const py = -ux;
  const sb = (r2 - r1) / d;
  const cb = Math.sqrt(1 - sb * sb);
  const nR = [-sb * ux + cb * px, -sb * uy + cb * py];
  const nL = [-sb * ux - cb * px, -sb * uy - cb * py];
  const aR = Math.atan2(nR[1], nR[0]);
  let aL = Math.atan2(nL[1], nL[0]);
  while (aL <= aR) aL += 2 * Math.PI;
  const straight = (ax: number, ay: number, bx: number, by: number): Segment => {
    const len = Math.hypot(bx - ax, by - ay);
    const angle = Math.atan2(by - ay, bx - ax);
    return { length: len, at: (s) => ({ x: ax + ((bx - ax) * s) / len, y: ay + ((by - ay) * s) / len, angle }) };
  };
  const arc = (cx: number, cy: number, r: number, from: number, to: number): Segment => ({
    length: r * (to - from),
    at: (s) => {
      const a = from + s / r;
      return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a), angle: a + Math.PI / 2 };
    },
  });
  const segs: Segment[] = [
    straight(x1 + r1 * nR[0], y1 + r1 * nR[1], x2 + r2 * nR[0], y2 + r2 * nR[1]),
    arc(x2, y2, r2, aR, aL),
    straight(x2 + r2 * nL[0], y2 + r2 * nL[1], x1 + r1 * nL[0], y1 + r1 * nL[1]),
    arc(x1, y1, r1, aL, aR + 2 * Math.PI),
  ];
  const length = segs.reduce((a, s) => a + s.length, 0);
  return {
    length,
    at(s: number) {
      let rem = ((s % length) + length) % length;
      for (const seg of segs) {
        if (rem <= seg.length) return seg.at(rem);
        rem -= seg.length;
      }
      return segs[3].at(segs[3].length);
    },
  };
}

/** Pitch radius of a sprocket with `teeth` teeth for a chain of pitch `pitchM`. */
export function pitchRadius(teeth: number, pitchM: number): number {
  return pitchM / (2 * Math.sin(Math.PI / teeth));
}
