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
  type PlanetParams,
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
    case 'planet':
      return planet(parsed as PlanetParams);
  }
}

/** 3D simplex noise (Ashima Arts / Stefan Gustavson, MIT) and fractal sums of it. */
const NOISE_GLSL = /* glsl */ `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
float fbm(vec3 p) {
  float s = 0.0; float a = 0.5;
  for (int i = 0; i < 6; i++) { s += a * snoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s;
}`;

const SURFACE_PALETTE: Record<string, string> = {
  earthlike: '#4f7a3a',
  rocky: '#8a8178',
  gas: '#c9a27a',
  ice: '#cfe3f2',
  lava: '#2a1a14',
};

/** The atmosphere shell's radius, in planet radii. */
const SHELL = 1.06;

function planet(p: PlanetParams): Effect {
  const root = new THREE.Group();
  const sun = new THREE.Vector3(...p.sun).normalize();
  const spinRad = THREE.MathUtils.degToRad(p.spin);
  const seed = (p.seed % 97) * 3.7;
  const mats: THREE.ShaderMaterial[] = [];
  const surfaceKind = { earthlike: 0, rocky: 1, gas: 2, ice: 3, lava: 4, none: -1 }[p.surface];
  const vertex = /* glsl */ `
    uniform float uTime; uniform float uSpin;
    varying vec3 vObj; varying vec3 vNormalW; varying vec3 vViewW;
    void main() {
      float a = uSpin * uTime; float c = cos(a); float s = sin(a);
      vObj = vec3(c * position.x - s * position.z, position.y, s * position.x + c * position.z);
      vec4 world = modelMatrix * vec4(position, 1.0);
      vNormalW = normalize(mat3(modelMatrix) * normal);
      vViewW = normalize(cameraPosition - world.xyz);
      gl_Position = projectionMatrix * viewMatrix * world;
    }`;
  if (surfaceKind >= 0) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSpin: { value: spinRad },
        uSun: { value: sun },
        uKind: { value: surfaceKind },
        uColor: { value: linear(p.color ?? SURFACE_PALETTE[p.surface]) },
        uOcean: { value: linear(p.oceanColor) },
        uSeed: { value: seed },
        uOpacity: { value: 1 },
      },
      vertexShader: vertex,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun; uniform int uKind; uniform vec3 uColor; uniform vec3 uOcean; uniform float uSeed; uniform float uOpacity;
        varying vec3 vObj; varying vec3 vNormalW; varying vec3 vViewW;
        ${NOISE_GLSL}
        void main() {
          vec3 q = normalize(vObj);
          vec3 sp = q * 1.6 + uSeed;
          float h = fbm(sp);
          vec3 col; float spec = 0.0; vec3 emit = vec3(0.0);
          if (uKind == 0) {
            float land = smoothstep(0.02, 0.08, h);
            vec3 shallow = mix(uOcean, vec3(0.1, 0.45, 0.6), 0.35);
            vec3 sea = mix(uOcean, shallow, smoothstep(-0.25, 0.04, h));
            vec3 ground = mix(uColor, vec3(0.55, 0.45, 0.3), smoothstep(0.15, 0.4, h + 0.2 * fbm(sp * 3.0)));
            ground = mix(ground, vec3(0.5), smoothstep(0.42, 0.6, h));
            col = mix(sea, ground, land);
            spec = 1.0 - land;
            float ice = smoothstep(0.9, 0.95, abs(q.y) + 0.05 * fbm(sp * 4.0));
            col = mix(col, vec3(0.85, 0.88, 0.92), ice);
          } else if (uKind == 1) {
            float craters = smoothstep(0.35, 0.55, abs(snoise(sp * 4.0)));
            col = uColor * (0.75 + 0.35 * h) * (1.0 - 0.25 * craters);
          } else if (uKind == 2) {
            float turb = fbm(vec3(q.x * 2.0, q.y * 0.4, q.z * 2.0) + uSeed);
            float band = sin(q.y * 22.0 + turb * 3.0);
            col = mix(uColor, uColor * vec3(1.25, 1.1, 0.95), 0.5 + 0.5 * band);
            col = mix(col, col * 0.7, smoothstep(0.3, 0.9, sin(q.y * 7.0 + turb)));
          } else if (uKind == 3) {
            col = mix(uColor, vec3(0.75, 0.85, 0.95), 0.5 + 0.5 * h);
            spec = 0.4;
          } else {
            col = uColor * (0.6 + 0.4 * h);
            vec3 wp = sp * 1.4 + 0.6 * vec3(fbm(sp * 2.0), fbm(sp * 2.0 + 5.2), fbm(sp * 2.0 + 9.7));
            float cracks = 1.0 - smoothstep(0.0, 0.12, abs(snoise(wp)));
            float pools = smoothstep(0.35, 0.6, h);
            emit = vec3(1.0, 0.32, 0.04) * max(cracks * cracks, pools) * 2.2;
          }
          vec3 n = normalize(vNormalW);
          float diff = max(dot(n, uSun), 0.0);
          float wrap = smoothstep(-0.15, 0.25, dot(n, uSun));
          vec3 h2 = normalize(uSun + normalize(vViewW));
          float s = pow(max(dot(n, h2), 0.0), 160.0) * spec * 0.45;
          vec3 lit = col * (0.02 + 1.1 * diff * wrap) + vec3(s) * wrap + emit;
          gl_FragColor = vec4(lit, uOpacity);
        }`,
      transparent: true,
    });
    mats.push(mat);
    root.add(new THREE.Mesh(new THREE.SphereGeometry(p.radius, 96, 64), mat));
  }
  const cloudAmount = p.clouds ?? (p.surface === 'earthlike' ? 0.5 : 0);
  if (cloudAmount > 0) {
    const cm = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uSpin: { value: spinRad * 1.25 }, uSun: { value: sun }, uAmount: { value: cloudAmount }, uSeed: { value: seed + 11.0 }, uOpacity: { value: 1 } },
      vertexShader: vertex,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun; uniform float uAmount; uniform float uSeed; uniform float uOpacity;
        varying vec3 vObj; varying vec3 vNormalW; varying vec3 vViewW;
        ${NOISE_GLSL}
        void main() {
          vec3 q = normalize(vObj);
          float c = fbm(q * 2.4 + uSeed) + 0.35 * fbm(q * 7.0 + uSeed);
          float a = smoothstep(0.55 - uAmount * 0.75, 0.8 - uAmount * 0.6, c);
          float lit = smoothstep(-0.15, 0.3, dot(normalize(vNormalW), uSun));
          gl_FragColor = vec4(vec3(0.02 + 0.8 * lit), a * 0.85 * uOpacity);
        }`,
      transparent: true,
      depthWrite: false,
    });
    mats.push(cm);
    root.add(new THREE.Mesh(new THREE.SphereGeometry(p.radius * 1.012, 96, 64), cm));
  }
  if (p.atmosphere > 0) {
    const am = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uSpin: { value: 0 }, uSun: { value: sun }, uColor: { value: linear(p.atmosphereColor) }, uStrength: { value: p.atmosphere }, uOpacity: { value: 1 }, uPeak: { value: 1 - Math.sqrt(1 - 1 / (SHELL * SHELL)) } },
      vertexShader: vertex,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun; uniform vec3 uColor; uniform float uStrength; uniform float uOpacity; uniform float uPeak;
        varying vec3 vNormalW; varying vec3 vViewW;
        void main() {
          vec3 n = normalize(vNormalW);
          float rim = 1.0 - abs(dot(n, normalize(vViewW)));
          // Brightest just outside the planet's edge (where rim = uPeak on this shell), fading to nothing at the shell's edge.
          float inner = pow(clamp(rim / uPeak, 0.0, 1.0), 5.0);
          float outer = 1.0 - smoothstep(uPeak, 1.0, rim);
          float glow = inner * outer * outer * smoothstep(-0.35, 0.4, dot(n, uSun));
          gl_FragColor = vec4(uColor * 2.0, glow * uStrength * uOpacity);
        }`,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    mats.push(am);
    const shell = new THREE.Mesh(new THREE.SphereGeometry(p.radius * SHELL, 96, 64), am);
    shell.renderOrder = 6;
    root.add(shell);
  }
  return {
    root,
    update(t, opacity) {
      for (const m of mats) {
        m.uniforms.uTime.value = t;
        m.uniforms.uOpacity.value = opacity;
      }
    },
  };
}
