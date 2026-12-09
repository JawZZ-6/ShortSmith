import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { withBakery } from '../assets/bakery.ts';
import { importFile } from '../assets/import-file.ts';
import { importProcedural } from '../assets/importer.ts';
import { runGenerate } from '../assets/generate.ts';
import { createPolyHaven } from '../assets/polyhaven.ts';
import { addUsed } from '../assets/project-assets.ts';
import { libraryDir } from '../config.ts';
import { readAsset } from '../library/read.ts';
import { searchLibrary } from '../library/search.ts';
import { updateMeta } from '../library/write.ts';
import { prepareStep } from '../project/inputs.ts';
import type { ServerOptions } from '../server.ts';
import { toolResult } from './util.ts';

const Kind = z.enum(['object', 'environment', 'hdri', 'material', 'procedural']);

export function registerAssetTools(server: McpServer, _opts: ServerOptions): void {
  server.registerTool(
    'asset_search',
    {
      title: 'Search the asset library',
      description:
        'Searches the shared asset library by name and tags (always do this first: reuse beats downloading or generating). ' +
        'Returns { hits: [{ id, ref, name, kind, source, license, tags, score, thumb?, stats? }] }; use ref ("lib:<id>") in scene.json.',
      inputSchema: {
        query: z.string().describe('Words to look for, e.g. "duck" or "pond water"'),
        tags: z.array(z.string()).optional().describe('Only assets with all of these tags'),
        kind: Kind.optional(),
      },
      annotations: { readOnlyHint: true },
    },
    ({ query, tags, kind }) => toolResult(async () => ({ hits: await searchLibrary({ query, tags, kind }) })),
  );

  server.registerTool(
    'asset_create_procedural',
    {
      title: 'Bake a procedural asset',
      description:
        'Creates a library asset from three.js code, for simple shapes and props (last resort after library, Poly Haven and ' +
        'text-to-3D). `code` is the BODY of `async function create(THREE, params, rng)` and must return a THREE.Object3D ' +
        '(Mesh/Group) built in metres with realistic PBR materials (MeshStandardMaterial/MeshPhysicalMaterial). rng() is a ' +
        'seeded random in [0,1); Math.random is not deterministic. The code runs once in an isolated offline page (no network, ' +
        'no files, 20 s limit); the result is normalized (pivot at base, optional heightM) and stored as model.glb. Free. ' +
        'Adds the asset to the video. Returns { assetId, ref, stats, thumb }. Needs the storyboard approved.',
      inputSchema: {
        id: z.string().describe('Project id'),
        code: z.string().min(1),
        name: z.string().min(1),
        tags: z.array(z.string()),
        heightM: z.number().positive().optional().describe('Scale the result to this height in metres'),
        params: z.record(z.string(), z.unknown()).optional(),
        seed: z.number().int().optional(),
      },
    },
    ({ id, code, name, tags, heightM, params, seed }) =>
      toolResult(async () => {
        await prepareStep(id, 'assets');
        const meta = await importProcedural({ name, tags, code, params, seed, heightM });
        await addUsed(id, { assetId: meta.id, origin: 'procedural', usd: 0 });
        return { assetId: meta.id, ref: `lib:${meta.id}`, stats: meta.stats, thumb: path.join(libraryDir(), meta.id, 'thumb.png') };
      }),
  );

  server.registerTool(
    'asset_import',
    {
      title: 'Import a model file',
      description:
        'Adds a 3D model the user has on disk to the library: an absolute path to a .glb, .gltf (its buffers and textures must sit ' +
        'in its own folder) or .fbx (converted to GLB; textures are taken from its folder; centimetre FBX is detected). ' +
        'Rigged models keep their animation clips (meta.animations): use one in the scene with "animation": { "clip": ... }. ' +
        'Free. Use it for models the user downloaded, for example from Quaternius (CC0) or Mixamo. Record the licence the ' +
        'user gives you. Adds the asset to the video. Returns { assetId, ref, stats, animations, thumb }. Needs the storyboard approved.',
      inputSchema: {
        id: z.string().describe('Project id'),
        path: z.string().min(1).describe('Absolute path of the .glb, .gltf or .fbx file'),
        name: z.string().min(1),
        tags: z.array(z.string()),
        license: z.string().min(1).describe('For example CC0-1.0, or "Mixamo: free for projects, see adobe.com"'),
        sourceUrl: z.string().optional(),
        heightM: z.number().positive().optional().describe('Scale to this height in metres'),
        rotateY: z.number().optional().describe('Turn about Y (degrees) so the model faces -Z'),
      },
    },
    ({ id, ...input }) =>
      toolResult(async () => {
        await prepareStep(id, 'assets');
        const meta = await importFile(input);
        await addUsed(id, { assetId: meta.id, origin: 'downloaded', usd: 0 });
        return {
          assetId: meta.id,
          ref: `lib:${meta.id}`,
          stats: meta.stats,
          animations: meta.animations,
          thumb: path.join(libraryDir(), meta.id, 'thumb.png'),
        };
      }),
  );

  server.registerTool(
    'asset_fetch_polyhaven',
    {
      title: 'Find or download a Poly Haven asset (free, CC0)',
      description:
        'Poly Haven has free CC0 HDRIs (skies, lighting) and realistic scanned models. With `query`: returns { candidates } to choose ' +
        'from (nothing downloaded). With `polyhavenId`: downloads it (models are normalized: metres, pivot at base, textures ≤ 2K), ' +
        'stores it in the library, adds it to this video, and returns { assetId, ref, kind, reused, thumb, stats? }. An asset fetched ' +
        'before is reused without downloading. Content from Poly Haven (polyhaven.com). Needs the storyboard approved.',
      inputSchema: {
        id: z.string().describe('Project id'),
        polyhavenId: z.string().optional().describe('Poly Haven asset id, e.g. "rubber_duck_toy"'),
        query: z.string().optional().describe('Search words, e.g. "sunset meadow"'),
        type: z.enum(['models', 'hdris']).optional().describe('What to search for (default models)'),
        resolution: z.enum(['1k', '2k']).optional().describe('Texture/HDRI resolution (default 2k)'),
      },
    },
    ({ id, polyhavenId, query, type, resolution }) =>
      toolResult(async () => {
        await prepareStep(id, 'assets');
        const ph = createPolyHaven();
        if (!polyhavenId) {
          if (!query) throw new Error('Give a polyhavenId or query');
          return { candidates: await ph.search(query, type ?? 'models') };
        }
        const { meta, reused } = await ph.fetchAsset(polyhavenId, resolution ?? '2k');
        await addUsed(id, { assetId: meta.id, origin: 'downloaded', usd: 0 });
        return {
          assetId: meta.id,
          ref: `lib:${meta.id}`,
          kind: meta.kind,
          reused,
          thumb: path.join(libraryDir(), meta.id, 'thumb.png'),
          ...(meta.stats ? { stats: meta.stats } : {}),
        };
      }),
  );

  server.registerTool(
    'asset_generate_3d',
    {
      title: 'Generate a 3D model from text (paid)',
      description:
        'Text-to-3D with Meshy, for specific objects the library and Poly Haven do not have. PAID: dryRun=true returns the quote ' +
        '{ credits, usd } without spending. A real run needs the user-approved asset plan to list this exact prompt as a generate ' +
        'item, then asks the user to confirm the cost, and respects the per-video budget. Takes 1-5 minutes (progress is reported). ' +
        'Prompt tips: one object, its material and colour, "realistic", no scene or background. The model is normalized (pivot at ' +
        'base; heightM scales it) and added to the video. Returns { assetId, ref, usd, credits, stats, thumb }.',
      inputSchema: {
        id: z.string().describe('Project id'),
        prompt: z.string().min(1).max(800),
        quality: z.enum(['draft', 'standard', 'high']).optional().describe('draft 15 credits, standard 30 (default), high 35'),
        name: z.string().min(1),
        tags: z.array(z.string()),
        heightM: z.number().positive().optional().describe('Real-world height in metres to scale the model to'),
        dryRun: z.boolean().optional(),
      },
    },
    ({ id, prompt, quality, name, tags, heightM, dryRun }, extra) =>
      toolResult(async () => {
        const token = extra._meta?.progressToken;
        return runGenerate(server, id, { prompt, quality, name, tags, heightM, dryRun }, {
          onProgress: (pct) => {
            if (token === undefined) return;
            void extra
              .sendNotification({ method: 'notifications/progress', params: { progressToken: token, progress: pct, total: 100, message: `Generating ${name}: ${pct}%` } })
              .catch(() => {});
          },
        });
      }),
  );

  server.registerTool(
    'asset_thumbnail',
    {
      title: 'Render an asset thumbnail',
      description: 'Renders (or re-renders) thumb.png of a library asset: a 3/4 studio view for models, sky + spheres for HDRIs. Returns { thumb }.',
      inputSchema: { assetId: z.string() },
    },
    ({ assetId }) =>
      toolResult(async () => {
        const { meta, modelPath } = await readAsset(assetId);
        const bytes = await readFile(modelPath);
        const png = await withBakery((b) => b.thumbnail(meta.kind === 'hdri' ? { hdr: bytes } : { glb: bytes }));
        const thumb = path.join(libraryDir(), assetId, 'thumb.png');
        await writeFile(thumb, png);
        if (meta.thumb !== 'thumb.png') await updateMeta(assetId, { thumb: 'thumb.png' });
        return { thumb };
      }),
  );
}
