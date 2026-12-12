/**
 * How strong this computer's graphics card is, set by scripts/install-codex.ps1 in the user env var SHORTSMITH_GPU_TIER:
 * "high" for a dedicated card (Radeon RX, GeForce/RTX, Arc...), anything else for onboard graphics. Only the
 * triangle warnings depend on it: a dedicated card draws several times more before previews and renders slow down.
 */
export type GpuTier = 'high' | 'standard';

export function gpuTier(): GpuTier {
  return process.env.SHORTSMITH_GPU_TIER?.trim().toLowerCase() === 'high' ? 'high' : 'standard';
}

/** Triangles one model may have before it is called heavy. */
export function modelTriangleBudget(): number {
  return gpuTier() === 'high' ? 200_000 : 50_000;
}

/** Triangles a whole scene may have before previews and renders get slow. */
export function sceneTriangleBudget(): number {
  return gpuTier() === 'high' ? 2_000_000 : 500_000;
}

/**
 * The largest texture (px) J's-world sets, props and places are prepared with on this computer. The garage alone has 40
 * textures: at 2048 px they take about 0.9 GB of graphics memory, which crashes the renderer on onboard graphics
 * (office PC, 2026-12-12); at 1024 px about a quarter of that.
 */
export function worldTextureCap(): number {
  return gpuTier() === 'high' ? 2048 : 1024;
}
