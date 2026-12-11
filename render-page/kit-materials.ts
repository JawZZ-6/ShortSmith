import * as THREE from 'three';
import { applyKitWear, MATERIALS, type MaterialSlot } from '../src/kit/build/materials.ts';

/**
 * Real materials on kit parts (design 2026-12-10 quality gate §4): each slot's CC0 texture set (colour, normal,
 * roughness) is sampled triplanar in the part's own space, so no UVs are needed and the texture stays put on a moving
 * piston. A curvature term from the smooth normals brightens small radii (worn edges, bolt heads). Slots with no
 * texture set keep the procedural wear map.
 */

export type KitMaps = Partial<Record<MaterialSlot, { color: THREE.Texture; normal: THREE.Texture; roughness: THREE.Texture }>>;

/** Metres per texture repeat, per slot. */
export const TEXTURE_TILE_M: Partial<Record<MaterialSlot, number>> = {
  'cast-aluminium': 0.12,
  'machined-aluminium': 0.08,
  'forged-steel': 0.1,
  chrome: 0.2,
  'black-oxide': 0.1,
  brass: 0.1,
};

/** Loads every slot's maps (colour in sRGB, the others linear), all before the first frame. */
export async function loadKitMaps(urls: Partial<Record<MaterialSlot, Record<'color' | 'normal' | 'roughness', string>>>): Promise<KitMaps> {
  const loader = new THREE.TextureLoader();
  const out: KitMaps = {};
  await Promise.all(
    (Object.entries(urls) as [MaterialSlot, Record<'color' | 'normal' | 'roughness', string>][]).map(async ([slot, u]) => {
      const [color, normal, roughness] = await Promise.all([u.color, u.normal, u.roughness].map((x) => loader.loadAsync(x)));
      color.colorSpace = THREE.SRGBColorSpace;
      for (const t of [color, normal, roughness]) {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = 8;
      }
      out[slot] = { color, normal, roughness };
    }),
  );
  return out;
}

const VERT_DECL = 'varying vec3 vTriPos;\nvarying vec3 vTriNormal;\n';
const FRAG_DECL = /* glsl */ `
varying vec3 vTriPos;
varying vec3 vTriNormal;
uniform float uTile;
uniform float uWear;
uniform mat3 normalMatrix;
vec3 triWeights(vec3 n) { vec3 w = pow(abs(n), vec3(4.0)); return w / (w.x + w.y + w.z); }
vec4 triSample(sampler2D t, vec3 p, vec3 w) { return texture2D(t, p.zy) * w.x + texture2D(t, p.xz) * w.y + texture2D(t, p.xy) * w.z; }
`;

/**
 * Gives a loaded kit material ("kit:<slot>") its slot's textures, or the procedural wear map when it has none, and the
 * studio HDRI as its reflections (the scene's own HDRI wins: the renderer passes none then).
 */
export function applyKitMaterial(material: THREE.Material, maps: KitMaps, studioEnv: THREE.Texture | null = null): void {
  const std = material as THREE.MeshStandardMaterial;
  if (studioEnv && std.isMeshStandardMaterial) std.envMap = studioEnv;
  const slot = material.name.startsWith('kit:') ? (material.name.slice(4) as MaterialSlot) : null;
  const set = slot ? maps[slot] : undefined;
  if (!slot || !(slot in MATERIALS) || !std.isMeshStandardMaterial || !set) {
    applyKitWear(material);
    return;
  }
  std.map = set.color;
  std.normalMap = set.normal;
  std.roughnessMap = set.roughness;
  // Keep a little of the slot's own tone so cast, machined and black parts stay apart under the same light.
  std.color.lerp(new THREE.Color('#ffffff'), 0.6);
  std.roughness = Math.min(1, MATERIALS[slot].roughness * 1.6);
  const tile = TEXTURE_TILE_M[slot] ?? 0.1;
  const wear = MATERIALS[slot].wear;
  std.onBeforeCompile = (shader) => {
    shader.uniforms.uTile = { value: tile };
    shader.uniforms.uWear = { value: wear };
    shader.vertexShader = VERT_DECL + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n  vTriPos = transformed;\n  vTriNormal = objectNormal;',
    );
    shader.fragmentShader = (FRAG_DECL + shader.fragmentShader)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
  vec3 triP = vTriPos / uTile;
  vec3 triN = normalize(vTriNormal);
  vec3 triW = triWeights(triN);
  // Curvature of the smooth surface (1/m): high on small radii, i.e. edges and bolt heads that wear bright.
  float triCurv = length(fwidth(vTriNormal)) / max(length(fwidth(vTriPos)), 1e-6);
  float triWear = smoothstep(60.0, 400.0, triCurv) * uWear * 4.0;
  diffuseColor *= triSample(map, triP, triW);
  diffuseColor.rgb *= 1.0 + 0.35 * clamp(triWear, 0.0, 1.0);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
  float roughnessFactor = roughness * triSample(roughnessMap, triP, triW).g;
  roughnessFactor *= 1.0 - 0.4 * clamp(triWear, 0.0, 1.0);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
  {
    // Whiteout-blended triplanar normal map in the part's own space, then into view space.
    vec3 nX = texture2D(normalMap, triP.zy).xyz * 2.0 - 1.0;
    vec3 nY = texture2D(normalMap, triP.xz).xyz * 2.0 - 1.0;
    vec3 nZ = texture2D(normalMap, triP.xy).xyz * 2.0 - 1.0;
    nX.xy *= normalScale; nY.xy *= normalScale; nZ.xy *= normalScale;
    nX = vec3(nX.xy + triN.zy, abs(nX.z) * triN.x);
    nY = vec3(nY.xy + triN.xz, abs(nY.z) * triN.y);
    nZ = vec3(nZ.xy + triN.xy, abs(nZ.z) * triN.z);
    vec3 objN = normalize(nX.zyx * triW.x + nY.xzy * triW.y + nZ.xyz * triW.z);
    normal = normalize(normalMatrix * objN) * faceDirection;
  }`,
      );
  };
  std.customProgramCacheKey = () => `kit-tri:${slot}`;
  std.needsUpdate = true;
}
