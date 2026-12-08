/**
 * Text-to-3D provider interface (spec §6.2) and the Meshy quality table (docs.meshy.ai pricing, checked 2026-12-08).
 * Meshy publishes credits per request but no USD price per credit; 0.02 USD/credit is the Pro plan ($20 for 1,000
 * credits). Override with MESHY_USD_PER_CREDIT for other plans.
 */
export type Quality = 'draft' | 'standard' | 'high';

export interface QualitySpec {
  ai_model: string;
  texture_model: string;
  credits: number;
  geometry_resolution?: '2k';
  enable_pbr: boolean;
}

export const MESHY_QUALITIES: Record<Quality, QualitySpec> = {
  draft: { ai_model: 'meshy-6-lite', texture_model: 'meshy-6-lite', credits: 15, enable_pbr: false },
  standard: { ai_model: 'meshy-7.5', texture_model: 'meshy-7', credits: 30, enable_pbr: true },
  high: { ai_model: 'meshy-7.5', texture_model: 'meshy-7', credits: 35, geometry_resolution: '2k', enable_pbr: true },
};

export const DEFAULT_USD_PER_CREDIT = 0.02;

export function usdPerCredit(): number {
  const raw = process.env.MESHY_USD_PER_CREDIT?.trim();
  const n = Number(raw);
  return raw && Number.isFinite(n) && n >= 0 ? n : DEFAULT_USD_PER_CREDIT;
}

export function creditsToUsd(credits: number): number {
  return Math.round(credits * usdPerCredit() * 10000) / 10000;
}

export function quoteTextTo3d(quality: Quality = 'standard'): { credits: number; usd: number } {
  const credits = MESHY_QUALITIES[quality].credits;
  return { credits, usd: creditsToUsd(credits) };
}

export interface GenerateResult {
  glb: Buffer;
  credits: number;
  taskId: string;
}

export interface TextTo3dProvider {
  name: string;
  quote(prompt: string, quality: Quality): { credits: number; usd: number };
  /**
   * Generates a model. Providers that bill per task call onCharged as soon as the task is charged (before downloading the
   * result), so the cost is recorded even if the download then fails.
   */
  generate(
    prompt: string,
    quality: Quality,
    onProgress?: (pct: number) => void,
    onCharged?: (charge: { taskId: string; credits: number }) => Promise<void>,
  ): Promise<GenerateResult>;
}
