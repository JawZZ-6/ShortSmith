import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { withBakery, type Card } from '../assets/bakery.ts';
import {
  PlanItemSchema,
  addUsed,
  assertPlanApproved,
  planHash,
  readProjectAssets,
  savePlan,
  describePlanItems,
  summarizePlan,
  type PlanItem,
} from '../assets/project-assets.ts';
import { assertTextTo3dEnabled } from '../assets/meshy.ts';
import { livingWord, scriptWritten, sourceFacts } from '../assets/living.ts';
import { quoteTextTo3d } from '../assets/text-to-3d.ts';
import { libraryDir } from '../config.ts';
import { readAsset } from '../library/read.ts';
import { draftFromFiles, prepareStep } from '../project/inputs.ts';
import { loadProject, saveStateFields } from '../project/state.ts';
import type { ServerOptions } from '../server.ts';
import { NO_FORM_HINT, askUserYesNo, supportsFormElicitation } from './elicit.ts';
import { assetPlanNeedsForm } from '../project/checkpoints.ts';
import { NO_APPROVAL_CHANNEL } from './project.ts';
import { writeProjectFile } from './script.ts';
import { toolResult } from './util.ts';

const money = (n: number) => (n > 0 ? '$' + n.toFixed(2) : 'free');

/** Why Codex may not build animals or people from code: they come out as rigid toys that move unnaturally. */
export const LIVING_REFUSAL =
  'a creature or person built from code (rigid parts, hand-keyed motion) looks like a toy and moves unnaturally. Use a rigged ' +
  'model instead: action "character" for a person (asset_create_character), or "import" of a rigged model the user downloaded ' +
  '(for example a Mixamo character with Mixamo clips, or a CC0 animated animal pack), or "generate" when text-to-3D is on. ' +
  'If none fits, tell the user and offer those options (see the assets skill); do not fake it.';

/**
 * Refuses a model Codex would build itself when it is alive: its subject is creature or person, or its name or tags name
 * an animal or a person (a "monkey" planned as subject "prop" is still a monkey).
 */
export function assertNotAlive(where: string, name: string, tags: string[], subject?: string, prefix = ''): void {
  if (subject === 'creature' || subject === 'person') throw new Error(`${where}: ${prefix}${LIVING_REFUSAL}`);
  const word = livingWord(name, tags);
  if (word) {
    throw new Error(
      `${where}: ${prefix}"${name}" is a living thing ("${word}"), whatever its subject says: ${LIVING_REFUSAL} ` +
        'If it really is a rigid object (a toy, a statue, a robot, a logo), say so in its name, for example "robot monkey" or "duck statue".',
    );
  }
}

/** Tools for the assets checkpoint (spec §5 step 4): the plan (4a) and the contact sheet (4b). */
export function registerAssetPlanTools(server: McpServer, opts: ServerOptions): void {
  server.registerTool(
    'save_asset_plan',
    {
      title: 'Save the asset plan (checkpoint 4a)',
      description:
        "Saves the plan for this video's assets: for each element of the storyboard, reuse a library asset, download from Poly Pizza " +
        '(free artist-made models, many rigged) or Poly Haven (free, CC0), generate with text-to-3D (paid) or bake procedurally. The server prices each generate item. Show the plan and its ' +
        'total to the user, then call approve_asset_plan. Nothing is fetched or generated here. Returns { plan, status, summary }.',
      inputSchema: { id: z.string(), items: z.array(PlanItemSchema.omit({ estUsd: true })).min(1) },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id, items }) =>
      toolResult(async () => {
        await prepareStep(id, 'assets');
        const priced: PlanItem[] = [];
        for (const [i, it] of items.entries()) {
          const where = `items[${i}] ("${it.name}")`;
          if (it.action === 'generate') assertTextTo3dEnabled();
          if (it.action === 'generate' && !it.prompt?.trim()) throw new Error(`${where}: a generate item needs a prompt`);
          if (it.action === 'polyhaven' && !it.polyhavenId) throw new Error(`${where}: a polyhaven item needs a polyhavenId`);
          if (it.action === 'polypizza' && !it.polypizzaId) throw new Error(`${where}: a polypizza item needs a polypizzaId`);
          if (it.action === 'import' && !it.path?.trim()) throw new Error(`${where}: an import item needs the model file's path`);
          if (it.action === 'import' && !existsSync(it.path!)) {
            throw new Error(
              `${where}: ${it.path} does not exist. Plan an import only for a file that is on disk (the user downloaded it). ` +
                'A model Codex would build itself is action "author", and only for props, machines and scenery.',
            );
          }
          if (it.action === 'author' || it.action === 'procedural') {
            if (it.action === 'author' && !it.subject) throw new Error(`${where}: an author item needs a subject (prop, machine or scenery)`);
            assertNotAlive(where, it.name, [], it.subject);
          }
          if (it.action === 'import' && scriptWritten(await sourceFacts(it.path!))) {
            // A .glb a script just wrote (three.js GLTFExporter, no generator) is Codex's own model, not a download.
            assertNotAlive(where, it.name, [], undefined, `${path.basename(it.path!)} was written by a script, not downloaded: `);
          }
          if (it.action === 'reuse') {
            if (!it.assetId) throw new Error(`${where}: a reuse item needs an assetId`);
            await readAsset(it.assetId);
          }
          const estUsd = it.action === 'generate' ? quoteTextTo3d(it.quality ?? 'standard').usd : 0;
          priced.push({ ...it, estUsd });
        }
        const data = await savePlan(id, priced);
        const state = await loadProject(id);
        return { plan: data.plan, status: state.assetPlan?.status, summary: summarizePlan(data.plan!) };
      }),
  );

  server.registerTool(
    'approve_asset_plan',
    {
      title: 'Approve the asset plan',
      description:
        'Approves the saved asset plan. A free plan has no form: show the plan, ask in chat, and call it only after the user said ' +
        'yes. A plan that costs money shows the USER a form with the cost, which the user answers, not you. Paid generation is ' +
        'refused until the plan is approved. Returns { approved }.',
      inputSchema: { id: z.string() },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id }) =>
      toolResult(async () => {
        await prepareStep(id, 'assets');
        const data = await readProjectAssets(id);
        if (!data.plan) throw new Error('There is no asset plan yet. Save one with save_asset_plan.');
        const shown = planHash(data.plan);
        let yes: boolean;
        const estUsd = data.plan.totalUsd;
        if (opts.approval === 'client') {
          // The client is configured to make the user approve this very tool call.
          yes = true;
        } else if (!assetPlanNeedsForm(estUsd)) {
          // A free plan: the user's yes in chat is the approval (the skills ask for it); no second form.
          yes = true;
        } else {
          if (!supportsFormElicitation(server)) throw new Error(NO_APPROVAL_CHANNEL);
          const message = `Approve the asset plan for ${id}? ${summarizePlan(data.plan)}\n\n${describePlanItems(data.plan)}`;
          yes = await askUserYesNo(server, message, {
            title: 'Approve asset plan',
            description: 'Approving allows the listed downloads and paid generations (each paid one still shows its cost).',
          });
        }
        if (!yes) return { approved: false, message: `Not approved by user. Ask the user what to change in the plan. ${NO_FORM_HINT}` };
        const now = await readProjectAssets(id);
        if (!now.plan || planHash(now.plan) !== shown) {
          throw new Error('Not approved: the plan changed while the user was being asked. Show the new plan and ask again.');
        }
        await saveStateFields(id, { assetPlan: { status: 'approved', hash: shown, approvedHash: shown } });
        return { approved: true };
      }),
  );

  server.registerTool(
    'use_asset',
    {
      title: 'Use a library asset in this video',
      description: "Adds an existing library asset (found with asset_search) to this video's asset list, marked \"reused\". Returns { assetId, ref }.",
      inputSchema: { id: z.string(), assetId: z.string() },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id, assetId }) =>
      toolResult(async () => {
        await prepareStep(id, 'assets');
        await readAsset(assetId);
        const data = await readProjectAssets(id);
        if (!data.used.some((u) => u.assetId === assetId)) await addUsed(id, { assetId, origin: 'reused', usd: 0 });
        return { assetId, ref: 'lib:' + assetId };
      }),
  );

  server.registerTool(
    'asset_contact_sheet',
    {
      title: "Contact sheet of the video's assets (checkpoint 4b)",
      description:
        'Renders assets/contact-sheet.png: one thumbnail per asset this video uses, marked reused / downloaded / generated / ' +
        'procedural / authored, with its cost and licence. For every animated model it also renders a motion test, ' +
        'assets/motion-<assetId>.png (a turntable row and frames across each clip). Show the sheet AND each motion test to the ' +
        'user, with your honest critique of the motion (see the review skill), then call approve_step(assets). Needs the asset ' +
        'plan approved. Marks the assets step as a draft. Returns { file, motion[{ assetId, file, clips }], assets[{ assetId, ref, ' +
        'name, kind, origin, usd }], totalUsd, credits? (CC-BY credit lines for the video description) }. Pass motionClips to show the clips the storyboard needs (a character has 13; ' +
        'without it the test shows the first 4).',
      inputSchema: {
        id: z.string(),
        motionClips: z
          .record(z.string(), z.array(z.string()).min(1).max(6))
          .optional()
          .describe('Per asset id, the clips to show in its motion test, e.g. { "alien-captain-01": ["Float", "Sniff", "Eat", "Talk"] }'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id, motionClips }) =>
      toolResult(async () => {
        await prepareStep(id, 'assets');
        const data = await assertPlanApproved(id);
        if (data.used.length === 0) {
          throw new Error('This video uses no assets yet. Add them with use_asset, asset_fetch_polypizza, asset_fetch_polyhaven, asset_generate_3d or asset_create_procedural.');
        }
        const rows: { assetId: string; ref: string; name: string; kind: string; origin: string; usd: number }[] = [];
        const licences: string[] = [];
        const motion: { assetId: string; file: string; clips: { name: string; durationSec: number; longestFreezeSec: number }[] }[] = [];
        const sheet = await withBakery(async (b) => {
          const cards: Card[] = [];
          for (const u of data.used) {
            const { meta, modelPath } = await readAsset(u.assetId);
            const thumbPath = path.join(libraryDir(), u.assetId, 'thumb.png');
            let png: Buffer;
            try {
              png = await readFile(thumbPath);
            } catch {
              const bytes = await readFile(modelPath);
              png = await b.thumbnail(meta.kind === 'hdri' ? { hdr: bytes } : { glb: bytes });
              await writeFile(thumbPath, png);
            }
            if (meta.kind !== 'hdri' && meta.animations.length > 0) {
              const want = motionClips?.[u.assetId];
              const missing = want?.filter((c) => !meta.animations.includes(c)) ?? [];
              if (missing.length) throw new Error(`motionClips: asset "${u.assetId}" has no clip ${missing.join(', ')} (has: ${meta.animations.join(', ')})`);
              const strip = await b.motionStrip(await readFile(modelPath), want ? { clips: want } : {});
              const file = await writeProjectFile(id, `assets/motion-${u.assetId}.png`, strip.png);
              motion.push({ assetId: u.assetId, file, clips: strip.clips });
            }
            const size = meta.stats ? ' · ' + meta.stats.height_m.toFixed(2) + ' m' : '';
            licences.push(meta.license);
            const licence = meta.license.startsWith('CC0') ? 'CC0' : meta.license.split(':')[0];
            const anim = meta.animations.length ? ` · ${meta.animations.length} clip${meta.animations.length > 1 ? 's' : ''}` : '';
            cards.push({ png, title: meta.name, badge: u.origin, note: money(u.usd) + ' · ' + licence + size + anim });
            rows.push({ assetId: u.assetId, ref: 'lib:' + u.assetId, name: meta.name, kind: meta.kind, origin: u.origin, usd: u.usd });
          }
          return b.contactSheet(cards, 'Assets for ' + id);
        });
        const file = await writeProjectFile(id, 'assets/contact-sheet.png', sheet);
        await draftFromFiles(id, 'assets');
        const credits = [...new Set(licences.filter((l) => /^CC-BY/i.test(l)).map((l) => l.slice(l.indexOf(':') + 1).trim()))];
        return {
          file,
          motion,
          assets: rows,
          totalUsd: Math.round(data.used.reduce((s, u) => s + u.usd, 0) * 100) / 100,
          ...(credits.length ? { credits, creditsNote: 'CC-BY models: put these credit lines in the video description.' } : {}),
        };
      }),
  );
}
