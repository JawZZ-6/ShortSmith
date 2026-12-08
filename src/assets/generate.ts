import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { libraryDir } from '../config.ts';
import { confirmSpend, usd as money } from '../cost/confirm.ts';
import { record } from '../cost/ledger.ts';
import { prepareStep } from '../project/inputs.ts';
import { writeProjectFile } from '../tools/script.ts';
import { MESHY_LICENSE, importModel } from './importer.ts';
import { getTextTo3dProvider } from './meshy.ts';
import { addUsed, assertPlanApproved } from './project-assets.ts';
import { creditsToUsd, type Quality, type TextTo3dProvider } from './text-to-3d.ts';

export interface GenerateArgs {
  prompt: string;
  quality?: Quality;
  name: string;
  tags: string[];
  heightM?: number;
  dryRun?: boolean;
}

/**
 * asset_generate_3d (spec §6.2, §8): a dry run only quotes. A real run needs the user-approved asset plan to list this
 * exact prompt, the user's OK for the cost, and the budget. The cost is recorded as soon as the provider has charged
 * (even if the import then fails; the raw GLB is kept in the project's assets/raw/ so nothing paid for is lost).
 */
export async function runGenerate(
  server: McpServer,
  id: string,
  args: GenerateArgs,
  opts: { provider?: TextTo3dProvider; onProgress?: (pct: number) => void } = {},
) {
  await prepareStep(id, 'assets');
  const provider = opts.provider ?? getTextTo3dProvider();
  const prompt = args.prompt.trim();
  if (!prompt) throw new Error('Give a prompt');

  if (args.dryRun) {
    const quality = args.quality ?? 'standard';
    return { dryRun: true, provider: provider.name, quality, ...provider.quote(prompt, quality) };
  }

  const plan = await assertPlanApproved(id);
  const item = plan.plan!.items.find((i) => i.action === 'generate' && i.prompt?.trim() === prompt);
  if (!item) {
    throw new Error('This prompt is not a generate item of the approved asset plan. Add it to the plan (save_asset_plan) and ask the user to approve the plan again.');
  }
  const planned = item.quality ?? 'standard';
  const quality = args.quality ?? planned;
  if (quality !== planned) throw new Error(`The approved plan generates this asset at "${planned}" quality, not "${quality}".`);

  const quote = provider.quote(prompt, quality);
  const ok = await confirmSpend(server, id, 'assets', `Generating "${args.name}" with ${provider.name} (${quality}, ${quote.credits} credits)`, quote.usd);
  if (ok !== 'ok') throw new Error(ok.refused);

  const result = await provider.generate(prompt, quality, opts.onProgress);
  const spent = provider.name === 'fake' ? 0 : creditsToUsd(result.credits);
  if (spent > 0) await record(id, 'assets', `Text-to-3D "${args.name}" (${provider.name} ${quality}, task ${result.taskId})`, spent);
  const raw = await writeProjectFile(id, `assets/raw/${result.taskId.replace(/[^a-zA-Z0-9_-]/g, '_')}.glb`, result.glb);

  let meta;
  try {
    meta = await importModel({
      name: args.name,
      tags: args.tags,
      source: provider.name === 'fake' ? 'procedural' : 'meshy',
      license: provider.name === 'fake' ? 'CC0-1.0' : MESHY_LICENSE,
      main: 'model.glb',
      files: { 'model.glb': result.glb },
      targetHeight: args.heightM,
      generationPrompt: prompt,
    });
  } catch (err) {
    throw new Error(`The model was generated (${money(spent)} spent) but importing it failed: ${(err as Error).message}. The raw file is kept at ${raw}.`);
  }
  await addUsed(id, { assetId: meta.id, origin: 'generated', usd: spent });
  return {
    assetId: meta.id,
    ref: `lib:${meta.id}`,
    usd: spent,
    credits: result.credits,
    stats: meta.stats,
    thumb: path.join(libraryDir(), meta.id, 'thumb.png'),
  };
}
