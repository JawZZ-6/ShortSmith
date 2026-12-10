import * as THREE from 'three';
import type { FrameState } from '../src/runtime/evaluate.ts';
import { overlayState } from '../src/runtime/overlays.ts';
import type { Anchor, Overlay, Scene } from '../src/scene/schema.ts';
import { CAPTION_FONT_FAMILY } from './captions.ts';

/** On-screen graphics (craft addendum §9): drawn on the 2D output canvas, after the 3D frame, before the captions. */

const DEFAULT = { color: '#FFFFFF', accent: '#FFD400', background: '#111111' };

/** Screen position in pixels, or null when an object anchor is behind the camera. */
type Offsets = Record<string, [number, number, number]> | undefined;
let centres: Offsets;
/** World position of a part inside an object at this frame, or null. */
export type NodeLookup = (object: string, node: string) => [number, number, number] | null;
let nodeAt: NodeLookup | undefined;

/** Object anchors aim at the object's centre unless they give their own offset from its base. */
function project(a: Anchor, state: FrameState, camera: THREE.PerspectiveCamera, w: number, h: number): [number, number] | null {
  if ('screen' in a) return [a.screen[0] * w, a.screen[1] * h];
  const o = state.objects[a.object];
  if (!o) return null;
  let p: THREE.Vector3;
  if (a.node) {
    const n = nodeAt?.(a.object, a.node);
    if (!n) return null;
    p = new THREE.Vector3(...n);
    if (a.offset) p.add(new THREE.Vector3(...a.offset));
  } else {
    p = new THREE.Vector3(...o.position);
    const off = a.offset ?? centres?.[a.object];
    if (off) p.add(new THREE.Vector3(...off));
  }
  const v = p.project(camera);
  if (v.z > 1 || v.z < -1) return null;
  return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h];
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** A text pill centred at (x, y), scaled around its centre. */
function pill(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, px: number, scale: number, fg: string, bg: string, full = text): void {
  ctx.font = `800 ${px}px "${CAPTION_FONT_FAMILY}", sans-serif`;
  // Size the box for the full text so typed text does not make the box grow.
  const tw = ctx.measureText(full).width;
  const padX = px * 0.55;
  const padY = px * 0.35;
  const bw = tw + padX * 2;
  const bh = px + padY * 2;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.globalAlpha *= 0.88;
  ctx.fillStyle = bg;
  roundRect(ctx, -bw / 2, -bh / 2, bw, bh, bh * 0.3);
  ctx.fill();
  ctx.globalAlpha /= 0.88;
  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(text, -tw / 2, px * 0.04);
  ctx.restore();
}

function drawOne(ctx: CanvasRenderingContext2D, o: Overlay, state: FrameState, camera: THREE.PerspectiveCamera, t: number): void {
  const f = overlayState(o, t);
  if (!f.visible) return;
  const { width: w, height: h } = ctx.canvas;
  const fg = o.color ?? DEFAULT.color;
  const accent = o.accent ?? DEFAULT.accent;
  const bg = o.background ?? DEFAULT.background;
  const unit = w * o.size;
  ctx.save();
  ctx.globalAlpha = f.alpha;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  switch (o.type) {
    case 'text': {
      const p = project(o.anchor, state, camera, w, h);
      if (p) pill(ctx, f.text, p[0], p[1] + f.offsetY * h, unit * 0.055, f.scale, fg, bg, o.text);
      break;
    }
    case 'label': {
      const p = project(o.anchor, state, camera, w, h);
      if (!p) break;
      const bx = p[0] + o.shift[0] * w;
      const by = p[1] + o.shift[1] * h + f.offsetY * h;
      ctx.strokeStyle = accent;
      ctx.lineWidth = unit * 0.006;
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      ctx.lineTo(p[0] + (bx - p[0]) * Math.min(1, f.scale), p[1] + (by - p[1]) * Math.min(1, f.scale));
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(p[0], p[1], unit * 0.012 * Math.min(1, f.scale), 0, Math.PI * 2);
      ctx.fill();
      pill(ctx, f.text, bx, by, unit * 0.05, f.scale, fg, bg, o.text);
      break;
    }
    case 'arrow': {
      const a = project(o.from, state, camera, w, h);
      const b = project(o.to, state, camera, w, h);
      if (!a || !b) break;
      const ex = a[0] + (b[0] - a[0]) * f.drawn;
      const ey = a[1] + (b[1] - a[1]) * f.drawn;
      ctx.strokeStyle = accent;
      ctx.lineWidth = unit * 0.012;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      if (f.drawn > 0.05) {
        const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
        const head = unit * 0.045 * Math.min(1, f.drawn * 1.5) * f.scale;
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.moveTo(ex + Math.cos(ang) * head * 0.3, ey + Math.sin(ang) * head * 0.3);
        ctx.lineTo(ex - Math.cos(ang - 0.5) * head, ey - Math.sin(ang - 0.5) * head);
        ctx.lineTo(ex - Math.cos(ang + 0.5) * head, ey - Math.sin(ang + 0.5) * head);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case 'counter': {
      const p = project(o.anchor, state, camera, w, h);
      if (!p) break;
      const px = unit * 0.13;
      ctx.translate(p[0], p[1] + f.offsetY * h);
      ctx.scale(f.scale, f.scale);
      ctx.font = `800 ${px}px "${CAPTION_FONT_FAMILY}", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = px * 0.14;
      ctx.strokeStyle = bg;
      ctx.strokeText(f.text, 0, 0);
      ctx.fillStyle = accent;
      ctx.fillText(f.text, 0, 0);
      break;
    }
    case 'circle': {
      const p = project(o.anchor, state, camera, w, h);
      if (!p) break;
      ctx.strokeStyle = accent;
      ctx.lineWidth = unit * 0.011;
      ctx.beginPath();
      ctx.arc(p[0], p[1], o.radius * w * f.scale, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * f.drawn);
      ctx.stroke();
      break;
    }
  }
  ctx.restore();
}

export function drawOverlays(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  state: FrameState,
  camera: THREE.PerspectiveCamera,
  t: number,
  focusOffsets?: Offsets,
  nodes?: NodeLookup,
): void {
  centres = focusOffsets;
  nodeAt = nodes;
  for (const o of scene.overlays ?? []) drawOne(ctx, o, state, camera, t);
}
