import * as THREE from 'three';
import { sanitizeNodeName } from '../src/runtime/attach-pose.ts';
import { revealAmount } from '../src/runtime/reveal.ts';
import type { MechanismDef } from '../src/kit/types.ts';
import type { Reveal, Scene } from '../src/scene/schema.ts';

/**
 * Reveals (design 2026-12-10 §3): cutaway (a clipping plane swept in from outside the parts, cut faces capped through
 * the stencil buffer), ghost (parts fade with a soft fresnel edge), isolate (everything else greys and darkens),
 * highlight (parts glow). Amounts come from revealAmount, so every frame is a pure function of t.
 */

const CAP = '#c9452e';
const ACCENT = '#F2A33A';
const EDGE = '#BFD9F2';

interface Base {
  color?: THREE.Color;
  emissive?: THREE.Color;
  emissiveIntensity: number;
  depthWrite: boolean;
}

interface Active {
  reveal: Reveal;
  meshes: THREE.Mesh[];
  /** Materials of the object outside the parts (isolate). */
  others: THREE.Material[];
  root: THREE.Object3D;
  cut?: { local: THREE.Plane; world: THREE.Plane; far: number; helpers: THREE.Object3D[]; cap: THREE.Mesh; size: number; centre: THREE.Vector3 };
  edges?: { meshes: THREE.Mesh[]; material: THREE.ShaderMaterial };
  amount: number;
}

const active: Active[] = [];
const bases = new Map<THREE.Material, Base>();
const opacity = new Map<THREE.Material, number>();
let time = 0;

const mats = (m: THREE.Mesh): THREE.Material[] => (Array.isArray(m.material) ? m.material : [m.material]);
const isStd = (m: THREE.Material): m is THREE.MeshStandardMaterial => (m as THREE.MeshStandardMaterial).isMeshStandardMaterial === true;

function remember(m: THREE.Material): void {
  if (bases.has(m)) return;
  const s = isStd(m) ? m : undefined;
  bases.set(m, { color: s?.color.clone(), emissive: s?.emissive.clone(), emissiveIntensity: s?.emissiveIntensity ?? 1, depthWrite: m.depthWrite });
}

function meshesUnder(root: THREE.Object3D, parts: string[]): THREE.Mesh[] {
  const out = new Set<THREE.Mesh>();
  for (const p of parts) {
    const node = root.getObjectByName(sanitizeNodeName(p));
    node?.traverse((n) => {
      if ((n as THREE.Mesh).isMesh && !n.userData.revealHelper) out.add(n as THREE.Mesh);
    });
  }
  return [...out];
}

function edgeMaterial(color: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(color) }, amount: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 color; uniform float amount; varying vec3 vN; varying vec3 vV;
      void main() {
        float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.5) * amount;
        gl_FragColor = vec4(color * f, f);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

function helper(mesh: THREE.Mesh, material: THREE.Material, order: number): THREE.Mesh {
  const h = new THREE.Mesh(mesh.geometry, material);
  h.userData.revealHelper = true;
  h.renderOrder = order;
  h.castShadow = false;
  h.receiveShadow = false;
  h.visible = false;
  mesh.add(h);
  return h;
}

function stencilMaterial(side: THREE.Side, op: THREE.StencilOp, plane: THREE.Plane): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    side,
    clippingPlanes: [plane],
    depthWrite: false,
    depthTest: false,
    colorWrite: false,
    stencilWrite: true,
    stencilFunc: THREE.AlwaysStencilFunc,
    stencilFail: op,
    stencilZFail: op,
    stencilZPass: op,
  });
}

export function resetReveals(): void {
  active.length = 0;
  bases.clear();
  opacity.clear();
}

/** Builds each object's reveals once the objects are loaded (before the first frame). */
export function setupReveals(
  three: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  scene: Scene,
  roots: Map<string, { root: THREE.Object3D; materials: THREE.Material[] }>,
  kits: Record<string, MechanismDef> | undefined,
): void {
  resetReveals();
  let order = 1;
  for (const o of scene.objects) {
    const loaded = roots.get(o.id);
    if (!o.reveal?.length || !loaded) continue;
    const { root } = loaded;
    root.updateMatrixWorld(true);
    for (const reveal of o.reveal) {
      const parts = reveal.parts ?? kits?.[o.id]?.shells ?? [];
      const meshes = meshesUnder(root, parts);
      const inside = new Set(meshes.flatMap(mats));
      const others = reveal.type === 'isolate' ? loaded.materials.filter((m) => !inside.has(m)) : [];
      for (const m of [...inside, ...others]) remember(m);
      const a: Active = { reveal, meshes, others, root, amount: 0 };
      if (reveal.type === 'cutaway') {
        renderer.localClippingEnabled = true;
        const n = new THREE.Vector3(...reveal.normal).normalize();
        // Extent of the parts along the normal, in the object's own frame (the root is untransformed at load).
        const inv = root.matrixWorld.clone().invert();
        const box = new THREE.Box3();
        for (const m of meshes) {
          if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
          box.union(m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld).applyMatrix4(inv));
        }
        let far = reveal.depth;
        let size = 1;
        const centre = new THREE.Vector3();
        if (!box.isEmpty()) {
          const c = [box.min, box.max];
          for (const x of c) for (const y of c) for (const z of c) far = Math.max(far, n.x * x.x + n.y * y.y + n.z * z.z);
          size = box.getSize(new THREE.Vector3()).length() * 2;
          box.getCenter(centre);
        }
        far += 0.002;
        const local = new THREE.Plane(n.clone().negate(), far);
        const world = local.clone();
        for (const m of meshes) {
          for (const mat of mats(m)) {
            mat.clippingPlanes = [...(mat.clippingPlanes ?? []), world];
            mat.clipShadows = true;
            mat.needsUpdate = true;
          }
        }
        const back = stencilMaterial(THREE.BackSide, THREE.IncrementWrapStencilOp, world);
        const front = stencilMaterial(THREE.FrontSide, THREE.DecrementWrapStencilOp, world);
        const helpers = meshes.filter((m) => !(m as THREE.SkinnedMesh).isSkinnedMesh).flatMap((m) => [helper(m, back, order), helper(m, front, order)]);
        const cap = new THREE.Mesh(
          new THREE.PlaneGeometry(1, 1),
          new THREE.MeshStandardMaterial({
            color: reveal.capColor ?? CAP,
            roughness: 0.55,
            metalness: 0,
            side: THREE.DoubleSide,
            stencilWrite: true,
            stencilRef: 0,
            stencilFunc: THREE.NotEqualStencilFunc,
            stencilFail: THREE.ReplaceStencilOp,
            stencilZFail: THREE.ReplaceStencilOp,
            stencilZPass: THREE.ReplaceStencilOp,
          }),
        );
        cap.userData.revealHelper = true;
        cap.renderOrder = order + 0.1;
        cap.frustumCulled = false;
        cap.receiveShadow = true;
        cap.visible = false;
        cap.onAfterRender = (r) => r.clearStencil();
        three.add(cap);
        a.cut = { local, world, far, helpers, cap, size, centre };
        order += 1;
      }
      if (reveal.type === 'ghost') {
        const material = edgeMaterial(reveal.edgeColor ?? EDGE);
        for (const m of meshes) m.userData.castBase = m.castShadow;
        a.edges = { material, meshes: meshes.filter((m) => !(m as THREE.SkinnedMesh).isSkinnedMesh).map((m) => helper(m, material, 0)) };
      }
      active.push(a);
    }
  }
}

/** Computes this frame's amounts and the ghost opacity factors (call before materials take their opacity). */
export function updateReveals(t: number): void {
  time = t;
  opacity.clear();
  for (const a of active) {
    a.amount = revealAmount(a.reveal, t);
    if (a.reveal.type !== 'ghost') continue;
    const f = 1 + (a.reveal.opacity - 1) * a.amount;
    for (const m of a.meshes) for (const mat of mats(m)) opacity.set(mat, (opacity.get(mat) ?? 1) * f);
  }
}

/** The ghost factor of a material this frame (1 when not ghosted). */
export function revealOpacity(m: THREE.Material): number {
  return opacity.get(m) ?? 1;
}

const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();
const grey = new THREE.Color();
const tint = new THREE.Color();

/** Applies colours, glows, planes and helpers (call after every object is posed). */
export function applyReveals(): void {
  for (const [m, b] of bases) {
    if (!isStd(m)) continue;
    if (b.color) m.color.copy(b.color);
    if (b.emissive) m.emissive.copy(b.emissive);
    m.emissiveIntensity = b.emissiveIntensity;
    m.depthWrite = (opacity.get(m) ?? 1) < 0.999 ? false : b.depthWrite;
  }
  for (const a of active) {
    const { reveal: r, amount } = a;
    if (r.type === 'cutaway' && a.cut) {
      const c = a.cut;
      c.local.constant = c.far + (r.depth - c.far) * amount;
      a.root.updateMatrixWorld(true);
      c.world.copy(c.local).applyMatrix4(a.root.matrixWorld);
      const on = amount > 0 && a.root.visible;
      for (const h of c.helpers) h.visible = on;
      c.cap.visible = on;
      if (on) {
        // The cap sits on the plane beside the parts (their centre projected onto it), wherever the machine is.
        c.world.projectPoint(tmp2.copy(c.centre).applyMatrix4(a.root.matrixWorld), c.cap.position);
        c.cap.lookAt(tmp.copy(c.cap.position).add(c.world.normal));
        const s = c.size * a.root.getWorldScale(tmp).x;
        c.cap.scale.set(s, s, 1);
      }
    } else if (r.type === 'ghost' && a.edges) {
      a.edges.material.uniforms.amount.value = amount * 0.9;
      for (const h of a.edges.meshes) h.visible = amount > 0;
      for (const m of a.meshes) m.castShadow = amount < 0.5 && m.userData.castBase !== false;
    } else if (r.type === 'isolate' && amount > 0) {
      for (const m of a.others) {
        if (!isStd(m)) continue;
        const l = 0.2126 * m.color.r + 0.7152 * m.color.g + 0.0722 * m.color.b;
        grey.setRGB(l * 0.3, l * 0.3, l * 0.3);
        m.color.lerp(grey, r.dim * amount);
      }
    } else if (r.type === 'highlight' && amount > 0) {
      const pulse = r.pulse ? 0.6 + 0.4 * (0.5 + 0.5 * Math.sin(2 * Math.PI * 1.5 * time)) : 1;
      for (const m of a.meshes) {
        for (const mat of mats(m)) {
          if (!isStd(mat)) continue;
          mat.emissive.set(r.color ?? ACCENT);
          mat.emissiveIntensity = amount * pulse;
          // Tint the metal itself too, or bright studio reflections wash the glow out to a pastel.
          mat.color.lerp(tint.set(r.color ?? ACCENT), 0.7 * amount * pulse);
        }
      }
    }
  }
}

/**
 * How much ambient occlusion may show this frame, 0-1: the AO pass draws every mesh solid and unclipped, so it would
 * shade a cut-open or see-through machine as if it were closed. It fades out while a cutaway or ghost is in.
 */
export function occlusionScale(): number {
  let open = 0;
  for (const a of active) if (a.reveal.type === 'cutaway' || a.reveal.type === 'ghost') open = Math.max(open, a.amount);
  return 1 - open;
}
