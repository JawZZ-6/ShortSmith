/**
 * Built-in effects (scene objects with `custom`): a 3D galaxy made of stars, an engine flame, a parallax star field.
 * Everything is seeded and driven by the frame time only, so a frame renders the same every time.
 */
import * as THREE from 'three';
import { mulberry32 } from '../src/runtime/ease.ts';
import {
  EFFECTS,
  keyedAt,
  type EffectName,
  type GalaxyParams,
  type StarfieldParams,
  type ThrusterParams,
} from '../src/scene/effects.ts';

export interface Effect {
  root: THREE.Object3D;
  /** Poses the effect for time t at the object's current opacity (fades). */
  update(t: number, opacity: number): void;
}

function gaussian(rand: () => number): number {
  // Box-Muller, clamped so no star flies off.
  const u = Math.max(1e-6, rand());
  const v = rand();
  return Math.max(-3, Math.min(3, Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)));
}

function linear(hex: string): THREE.Color {
  return new THREE.Color(hex);
}

/** Round soft points, sized in metres (they shrink with distance like real objects), optionally turning like a galaxy. */
function pointsMaterial(blending: THREE.Blending, opts: { radius?: number; spinRad?: number } = {}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSpin: { value: opts.spinRad ?? 0 },
      uRadius: { value: opts.radius ?? 1 },
      uViewportH: { value: 1920 },
      uOpacity: { value: 1 },
      uBrightness: { value: 1 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime; uniform float uSpin; uniform float uRadius; uniform float uViewportH;
      attribute vec3 color; attribute float size;
      varying vec3 vColor; varying float vFade;
      void main() {
        vec3 p = position;
        if (uSpin != 0.0) {
          float r = length(p.xz) / uRadius;
          float a = uSpin * uTime * min(2.0, 0.5 / (r + 0.15));
          float c = cos(a); float s = sin(a);
          p.xz = vec2(c * p.x - s * p.z, s * p.x + c * p.z);
        }
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float objScale = length(modelMatrix[0].xyz);
        float px = size * objScale * projectionMatrix[1][1] * uViewportH * 0.5 / max(0.001, -mv.z);
        // Sub-pixel stars stay one pixel wide but dimmer, so distant galaxies don't sparkle.
        vFade = clamp(px, 0.0, 1.0);
        gl_PointSize = clamp(px, 1.0, 64.0);
        vColor = color;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uOpacity; uniform float uBrightness;
      varying vec3 vColor; varying float vFade;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float a = exp(-dot(d, d) * 14.0);
        if (a < 0.01) discard;
        gl_FragColor = vec4(vColor * uBrightness, a * vFade * uOpacity);
      }`,
    blending,
    transparent: true,
    depthWrite: false,
  });
}

function pointCloud(positions: number[], colors: number[], sizes: number[], material: THREE.ShaderMaterial): THREE.Points {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setAttribute('size', new THREE.Float32BufferAttribute(sizes, 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  const p = new THREE.Points(g, material);
  p.frustumCulled = false;
  return p;
}

let glowTexture: THREE.Texture | null = null;
/** A white radial gradient, tinted by the material colour. */
function glow(): THREE.Texture {
  if (glowTexture) return glowTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.2, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.12)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  glowTexture = new THREE.CanvasTexture(c);
  glowTexture.colorSpace = THREE.SRGBColorSpace;
  return glowTexture;
}

function galaxy(p: GalaxyParams, viewportH: number): Effect {
  const rand = mulberry32(p.seed * 7919 + 17);
  const R = p.radius;
  const core = linear(p.coreColor);
  const arm = linear(p.armColor);
  const pink = linear('#ff6fae');
  const sizeScale = (p.starSize * R) / 10;
  const pos: number[] = [];
  const col: number[] = [];
  const size: number[] = [];
  const dPos: number[] = [];
  const dCol: number[] = [];
  const dSize: number[] = [];
  const tmp = new THREE.Color();
  const barLen = p.shape === 'barred' ? 0.28 : 0;

  for (let i = 0; i < p.stars; i++) {
    let x: number;
    let y: number;
    let z: number;
    let r01: number;
    const roll = rand();
    if (p.shape === 'elliptical' || roll < p.bulge) {
      // Bulge (or the whole elliptical galaxy): dense, warm, falls off exponentially.
      const ext = p.shape === 'elliptical' ? 0.45 : 0.16;
      const d = -Math.log(Math.max(1e-4, rand())) * ext * R * 0.6;
      const th = rand() * Math.PI * 2;
      const ph = Math.acos(2 * rand() - 1);
      x = d * Math.sin(ph) * Math.cos(th);
      z = d * Math.sin(ph) * Math.sin(th);
      y = d * Math.cos(ph) * (p.shape === 'elliptical' ? 0.7 : 0.55);
      r01 = Math.min(1, d / R);
      tmp.copy(core).lerp(new THREE.Color(1, 1, 1), rand() * 0.35);
      if (p.shape === 'elliptical') tmp.lerp(arm, r01 * 0.3);
    } else if (barLen > 0 && roll < p.bulge + 0.12) {
      // The bar: a straight bright band through the centre.
      x = (rand() * 2 - 1) * barLen * R;
      z = gaussian(rand) * 0.035 * R;
      y = gaussian(rand) * p.thickness * R * 0.6;
      r01 = Math.abs(x) / R;
      tmp.copy(core).lerp(arm, 0.25);
    } else {
      const field = rand() < 0.12;
      const k = Math.floor(rand() * p.arms);
      const start = Math.max(0.04, barLen);
      r01 = start + (1 - start) * Math.pow(rand(), field ? 0.5 : 0.85);
      const base = (k / p.arms) * Math.PI * 2 + p.twist * Math.PI * 2 * (r01 - start);
      const young = !field && rand() < 0.04;
      const scatter = field ? rand() * Math.PI * 2 : gaussian(rand) * (young ? 0.1 : 0.2 + 0.25 * (1 - r01));
      const a = base + scatter;
      const rr = r01 * R * (1 + gaussian(rand) * 0.07);
      x = Math.cos(a) * rr;
      z = Math.sin(a) * rr;
      y = gaussian(rand) * p.thickness * R * (1 - 0.6 * r01);
      tmp.copy(core).lerp(arm, Math.min(1, r01 / 0.55));
      if (young) {
        // Young hot stars trace the arms: few, blue-white, bright.
        pos.push(x, y, z);
        col.push(0.75 + 0.25 * arm.r, 0.8 + 0.2 * arm.g, 1);
        size.push(sizeScale * (1 + rand() * 1.5));
        continue;
      }
      if (!field && rand() < 0.07) {
        // Unresolved starlight: big, very faint soft blobs that make the arms glow as one band.
        pos.push(x, y, z);
        col.push(tmp.r * 0.045, tmp.g * 0.045, tmp.b * 0.045);
        size.push(sizeScale * (10 + rand() * 10));
        continue;
      }
      if (!field && rand() < p.nebulae * 0.02) {
        // Star-forming knot: pink, bigger, soft and faint.
        pos.push(x, y, z);
        col.push(pink.r * 0.3, pink.g * 0.3, pink.b * 0.3);
        size.push(sizeScale * (2 + rand() * 2.5));
        continue;
      }
      if (!field && r01 > 0.12 && rand() < p.dust * 0.2) {
        // Dust sits on the inner edge of the arm and only darkens what is behind it.
        const da = base - 0.1 + gaussian(rand) * 0.07;
        dPos.push(Math.cos(da) * rr, y * 0.3, Math.sin(da) * rr);
        dCol.push(1, 1, 1);
        dSize.push(sizeScale * (4 + rand() * 5));
      }
    }
    // Most stars are faint and blend into a glow; a few stand out.
    const bright = 0.16 + Math.pow(rand(), 6) * 1.1;
    pos.push(x, y, z);
    col.push(tmp.r * bright, tmp.g * bright, tmp.b * bright);
    size.push(sizeScale * (0.5 + Math.pow(rand(), 8) * 3) * (r01 < 0.15 ? 1.3 : 1));
  }

  const spinRad = THREE.MathUtils.degToRad(p.spin);
  const root = new THREE.Group();
  const starsMat = pointsMaterial(THREE.AdditiveBlending, { radius: R, spinRad });
  const stars = pointCloud(pos, col, size, starsMat);
  stars.renderOrder = 1;
  root.add(stars);
  const mats = [starsMat];
  if (dPos.length) {
    const dustMat = pointsMaterial(THREE.CustomBlending, { radius: R, spinRad });
    // Darken only: result = background × (1 - alpha × strength).
    dustMat.blendEquation = THREE.AddEquation;
    dustMat.blendSrc = THREE.ZeroFactor;
    dustMat.blendDst = THREE.OneMinusSrcAlphaFactor;
    dustMat.uniforms.uBrightness.value = 1;
    const dust = pointCloud(dPos, dCol, dSize, dustMat);
    dust.renderOrder = 2;
    root.add(dust);
    mats.push(dustMat);
  }
  // Diffuse light between the stars: a soft glow in the disk plane, and a brighter core.
  const haze = new THREE.Mesh(
    new THREE.PlaneGeometry(R * 2.2, R * 2.2),
    new THREE.MeshBasicMaterial({ map: glow(), color: arm.clone().lerp(core, 0.5), transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  );
  haze.rotation.x = -Math.PI / 2;
  haze.scale.y = p.shape === 'elliptical' ? 0.7 : 1;
  root.add(haze);
  const coreGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow(), color: core, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
  coreGlow.scale.setScalar(R * (p.shape === 'elliptical' ? 1.4 : 0.7));
  root.add(coreGlow);
  const hazeMat = haze.material as THREE.MeshBasicMaterial;
  const coreMat = coreGlow.material as THREE.SpriteMaterial;

  for (const m of mats) m.uniforms.uViewportH.value = viewportH;
  return {
    root,
    update(t, opacity) {
      for (const m of mats) {
        m.uniforms.uTime.value = t;
        m.uniforms.uOpacity.value = m === starsMat ? opacity : opacity * 0.45 * p.dust;
      }
      starsMat.uniforms.uBrightness.value = p.brightness;
      hazeMat.opacity = 0.18 * p.brightness * opacity;
      coreMat.opacity = 0.55 * p.brightness * opacity;
    },
  };
}

function starfield(p: StarfieldParams, viewportH: number): Effect {
  const rand = mulberry32(p.seed * 104729 + 3);
  const pos: number[] = [];
  const col: number[] = [];
  const size: number[] = [];
  const blue = new THREE.Color('#9ec2ff');
  const orange = new THREE.Color('#ffc98a');
  const white = new THREE.Color(1, 1, 1);
  const c = new THREE.Color();
  for (let i = 0; i < p.stars; i++) {
    const inBand = rand() < p.band * 0.5;
    const th = rand() * Math.PI * 2;
    const yDir = inBand ? Math.max(-1, Math.min(1, gaussian(rand) * 0.08)) : 2 * rand() - 1;
    const s = Math.sqrt(1 - yDir * yDir);
    const d = p.radius * (0.25 + 0.75 * Math.pow(rand(), 0.6));
    pos.push(Math.cos(th) * s * d, yDir * d, Math.sin(th) * s * d);
    const tint = rand();
    c.copy(white);
    if (tint < p.tint * 0.5) c.lerp(blue, 0.7);
    else if (tint < p.tint) c.lerp(orange, 0.7);
    const bright = 0.25 + Math.pow(rand(), 4) * 1.6 * (inBand ? 0.7 : 1);
    col.push(c.r * bright, c.g * bright, c.b * bright);
    size.push(p.starSize * (d / 100) * (0.5 + Math.pow(rand(), 6) * 2.5));
  }
  const mat = pointsMaterial(THREE.AdditiveBlending);
  mat.uniforms.uViewportH.value = viewportH;
  const root = pointCloud(pos, col, size, mat);
  return {
    root,
    update(_t, opacity) {
      mat.uniforms.uOpacity.value = opacity;
      mat.uniforms.uBrightness.value = p.brightness;
    },
  };
}

function flameMaterial(colorHex: string, strength: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: linear(colorHex) }, uAlpha: { value: 1 }, uStrength: { value: strength }, uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      varying float vAlong; varying vec3 vNormalV; varying vec3 vViewV; varying float vAround;
      void main() {
        vAlong = clamp(-position.y, 0.0, 1.0);
        vAround = atan(position.z, position.x);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormalV = normalize(normalMatrix * normal);
        vViewV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uAlpha; uniform float uStrength; uniform float uTime;
      varying float vAlong; varying vec3 vNormalV; varying vec3 vViewV; varying float vAround;
      void main() {
        float facing = abs(dot(normalize(vNormalV), normalize(vViewV)));
        float body = pow(1.0 - vAlong, 1.4) * pow(facing, 1.6);
        // Shock diamonds: faint bright bands along the plume.
        float bands = 0.85 + 0.15 * sin(vAlong * 26.0 - uTime * 40.0);
        float streak = 0.9 + 0.1 * sin(vAround * 7.0 + vAlong * 9.0 + uTime * 23.0);
        float a = body * bands * streak * uAlpha;
        gl_FragColor = vec4(uColor * uStrength, a);
      }`,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

function thruster(p: ThrusterParams): Effect {
  const root = new THREE.Group();
  const cone = (top: number, tip: number) => {
    const g = new THREE.CylinderGeometry(top, tip, 1, 32, 12, true);
    g.translate(0, -0.5, 0);
    return g;
  };
  const outerMat = flameMaterial(p.color, 1.6);
  const innerMat = flameMaterial(p.coreColor, 2.4);
  const outer = new THREE.Mesh(cone(p.radius * 0.95, p.radius * 0.35), outerMat);
  const inner = new THREE.Mesh(cone(p.radius * 0.55, p.radius * 0.04), innerMat);
  outer.renderOrder = 3;
  inner.renderOrder = 4;
  root.add(outer, inner);
  const nozzleGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: glow(), color: linear(p.color).lerp(linear(p.coreColor), 0.5), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  nozzleGlow.position.y = -p.radius * 0.4;
  nozzleGlow.renderOrder = 5;
  root.add(nozzleGlow);
  const light = new THREE.PointLight(linear(p.color), 0, p.length * 6, 2);
  light.position.y = -p.radius * 1.2;
  if (p.light > 0) root.add(light);
  const glowMat = nozzleGlow.material as THREE.SpriteMaterial;
  return {
    root,
    update(t, opacity) {
      const throttle = keyedAt(p.throttle, t);
      const ph = p.seed * 1.7;
      const n = 0.5 * Math.sin(t * 47.3 + ph) * Math.sin(t * 29.1 + 2.1 * ph) + 0.5 * Math.sin(t * 83.7 + ph * 0.3);
      const flick = 1 + p.flicker * 0.22 * n;
      const on = throttle * opacity;
      root.visible = on > 0.002;
      const len = p.length * (0.25 + 0.75 * throttle) * flick;
      outer.scale.set(1, len, 1);
      inner.scale.set(1, len * 0.45, 1);
      for (const m of [outerMat, innerMat]) {
        m.uniforms.uAlpha.value = on * p.brightness;
        m.uniforms.uTime.value = t;
      }
      glowMat.opacity = Math.min(1, on * p.brightness);
      nozzleGlow.scale.setScalar(p.radius * (4.5 + 1.5 * throttle) * flick);
      light.intensity = p.light * on * flick * 6 * p.length * p.length;
    },
  };
}

/** Builds a built-in effect from its validated params (defaults applied here, so the page never trusts raw JSON). */
export function createEffect(name: string, params: unknown, viewportH: number): Effect {
  if (!Object.hasOwn(EFFECTS, name)) throw new Error(`Unknown effect "${name}" (built in: ${Object.keys(EFFECTS).join(', ')})`);
  const effect = name as EffectName;
  const parsed = EFFECTS[effect].parse(params ?? {});
  switch (effect) {
    case 'galaxy':
      return galaxy(parsed as GalaxyParams, viewportH);
    case 'starfield':
      return starfield(parsed as StarfieldParams, viewportH);
    case 'thruster':
      return thruster(parsed as ThrusterParams);
  }
}
