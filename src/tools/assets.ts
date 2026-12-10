import { sizeWarning } from '../assets/sizes.ts';
import { flatCardWarning } from '../assets/flat.ts';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { withBakery } from '../assets/bakery.ts';
import { importFile } from '../assets/import-file.ts';
import { importCharacter, retargetAsset } from '../assets/character.ts';
import { importProcedural } from '../assets/importer.ts';
import { runGenerate } from '../assets/generate.ts';
import { createPolyHaven } from '../assets/polyhaven.ts';
import { createPolyPizza } from '../assets/polypizza.ts';
import { importBlender } from '../assets/blender.ts';
import { addUsed, removeUsed } from '../assets/project-assets.ts';
import { triangleBudget, glbInfo, modelWarnings } from '../library/glb-info.ts';
import { scenePath } from '../scene/validate.ts';
import { assertNotAlive } from './asset-plan.ts';
import { livingWord, scriptWritten, sourceFacts } from '../assets/living.ts';
import { libraryDir, projectDir } from '../config.ts';
import { readAsset } from '../library/read.ts';
import { searchLibrary } from '../library/search.ts';
import { updateMeta } from '../library/write.ts';
import { draftFromFiles, prepareStep } from '../project/inputs.ts';
import type { ServerOptions } from '../server.ts';
import { toolResult } from './util.ts';
import { LOOK_LABEL, lookOf, lookProblem, promptProblems, samePath, type Look } from '../style/art.ts';
import { guardLook } from '../style/guard.ts';
import { projectStyle } from '../style/store.ts';
import type { PlanItem } from '../assets/project-assets.ts';

const Kind = z.enum(['object', 'environment', 'hdri', 'material', 'procedural']);

const Subject = z
  .enum(['prop', 'machine', 'scenery', 'creature', 'person'])
  .describe('What the model is. Creatures and people are refused: build those as rigged models (asset_create_character or asset_import).');

/** The narration length in seconds (end of the last word), or undefined before narration. */
async function narrationSec(id: string): Promise<number | undefined> {
  try {
    const words = JSON.parse(await readFile(path.join(projectDir(id), 'audio', 'words.json'), 'utf8')) as { words?: { end: number }[] } | { end: number }[];
    const list = Array.isArray(words) ? words : (words.words ?? []);
    return list.length ? list[list.length - 1].end : undefined;
  } catch {
    return undefined;
  }
}

const LookParam = z.enum(['photoreal', 'stylized', 'code-built']);

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** A plan item for a model built from code with this name (procedural or author). */
const codeBuiltItem = (name: string) => (it: PlanItem) =>
  (it.action === 'procedural' || it.action === 'author') && (norm(it.name) === norm(name) || norm(name).includes(norm(it.name)));

/** Triangle and clip-length warnings for a model just added to the library. */
async function warningsFor(id: string, assetId: string, triangles: number | undefined): Promise<string[]> {
  const { modelPath, meta } = await readAsset(assetId);
  const out = modelWarnings(await glbInfo(modelPath), triangles, await narrationSec(id));
  const size = sizeWarning(meta.name, meta.tags, meta.stats);
  if (size) out.push(size);
  return out;
}

export function registerAssetTools(server: McpServer, _opts: ServerOptions): void {
  server.registerTool(
    'asset_search',
    {
      title: 'Search the asset library',
      description:
        'Searches the shared asset library by name and tags (always do this first: reuse beats downloading or generating). ' +
        'Returns { hits: [{ id, ref, name, kind, source, license, tags, score, thumb?, stats?, look?, fitsStyle? }] }; use ref ("lib:<id>") in scene.json. ' +
        "With the project id, each hit says its look and whether it fits the video's style (fitting hits first).",
      inputSchema: {
        query: z.string().describe('Words to look for, e.g. "duck" or "pond water"'),
        tags: z.array(z.string()).optional().describe('Only assets with all of these tags'),
        kind: Kind.optional(),
        id: z.string().optional().describe("Project id: rank and mark hits by the video's style"),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    ({ query, tags, kind, id }) =>
      toolResult(async () => {
        const hits = await searchLibrary({ query, tags, kind });
        const style = id ? await projectStyle(id) : null;
        if (!style) return { hits };
        const marked = [];
        for (const h of hits) {
          let look: Look | null = null;
          try {
            look = lookOf((await readAsset(h.id)).meta);
          } catch {
            // listed by search, so readable; a race with a removal is harmless
          }
          const problem = lookProblem(style, look);
          marked.push({ ...h, ...(look ? { look } : {}), fitsStyle: !problem, ...(problem ? { offStyle: problem } : {}) });
        }
        marked.sort((a, b) => Number(b.fitsStyle) - Number(a.fitsStyle));
        return { hits: marked, style: { name: style.name, fidelity: style.art.fidelity } };
      }),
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
        'Only for props, machines and scenery: animals and people built from code look like toys and are refused. ' +
        'Adds the asset to the video. Returns { assetId, ref, stats, thumb, warnings? }. Needs the storyboard approved.',
      inputSchema: {
        id: z.string().describe('Project id'),
        code: z.string().min(1),
        subject: Subject.optional(),
        name: z.string().min(1),
        tags: z.array(z.string()),
        heightM: z.number().positive().optional().describe('Scale the result to this height in metres'),
        params: z.record(z.string(), z.unknown()).optional(),
        seed: z.number().int().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id, code, subject, name, tags, heightM, params, seed }) =>
      toolResult(async () => {
        assertNotAlive('Refused', name, tags, subject);
        await prepareStep(id, 'assets');
        await guardLook(id, `"${name}"`, 'code-built', codeBuiltItem(name), { subject: subject ?? 'prop' });
        const meta = await importProcedural({ name, tags, code, params, seed, heightM });
        await addUsed(id, { assetId: meta.id, origin: 'procedural', usd: 0 });
        const warnings = await warningsFor(id, meta.id, meta.stats?.triangles);
        return { assetId: meta.id, ref: `lib:${meta.id}`, stats: meta.stats, thumb: path.join(libraryDir(), meta.id, 'thumb.png'), ...(warnings.length ? { warnings } : {}) };
      }),
  );

  server.registerTool(
    'asset_create_blender',
    {
      title: 'Build a crafted model with Blender (free)',
      description:
        'Builds a prop, machine or scenery model in Blender (free, must be installed) from Python you write: smoother and more ' +
        'crafted than asset_create_procedural, because Blender has subdivision surfaces, bevels and smooth shading. `code` is ' +
        'the BODY of def create(): build the model in an empty scene in metres, Z up, its front facing -Y (Blender\'s Front ' +
        'view), standing on z = 0. Use bpy.ops.mesh.primitive_* / bmesh / bpy.data, then the helpers: material(name, "#rrggbb", ' +
        'roughness, metallic, emission), assign(obj, mat), smooth(obj, levels) for rounded organic forms, bevel(obj, width, ' +
        'segments) for manufactured edges, shade_smooth(obj), mesh_object(name, bm). Only bpy, bmesh, math, mathutils, random ' +
        'and colorsys can be imported; no files, no operators outside modelling. 120 s limit. Every mesh in the scene is ' +
        'exported. Animals and people are refused (use Poly Pizza or the character builder). Adds the asset to the video. ' +
        'Returns { assetId, ref, stats, thumb, warnings? }. Needs the storyboard approved.',
      inputSchema: {
        id: z.string().describe('Project id'),
        code: z.string().min(1),
        subject: Subject.optional(),
        name: z.string().min(1),
        tags: z.array(z.string()),
        heightM: z.number().positive().optional().describe('Scale the result to this height in metres'),
        seed: z.number().int().optional().describe('Seeds random (default 1)'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id, code, subject, name, tags, heightM, seed }) =>
      toolResult(async () => {
        assertNotAlive('Refused', name, tags, subject);
        await prepareStep(id, 'assets');
        await guardLook(id, `"${name}"`, 'code-built', codeBuiltItem(name), { subject: subject ?? 'prop' });
        const meta = await importBlender({ name, tags, code, heightM, seed });
        await addUsed(id, { assetId: meta.id, origin: 'procedural', usd: 0 });
        const warnings = await warningsFor(id, meta.id, meta.stats?.triangles);
        return { assetId: meta.id, ref: `lib:${meta.id}`, stats: meta.stats, thumb: path.join(libraryDir(), meta.id, 'thumb.png'), ...(warnings.length ? { warnings } : {}) };
      }),
  );

  server.registerTool(
    'asset_create_character',
    {
      title: 'Build a rigged character',
      description:
        'Creates a procedural rigged character (stylized puppet look: rounded body parts, vertex colours, a face) with a ' +
        'Mixamo-named skeleton. style: "human" (default), "cartoon" (big head and eyes, mitten hands) or "alien" (big cranium, ' +
        'almond eyes, antennae, slim suit; humanoid aliens, robots-with-faces stay as machines). Clips: Idle (3 s loop), Walk ' +
        '(1.1 s), Run (0.68 s), Jump (1.5 s, once), Wave (2 s), and acting clips Talk (3 s loop, gestures while speaking), ' +
        'Point (1.8 s, right arm forward), Nod (1 s), Sniff (2 s, head up, three sniffs), Eat (2.2 s, right hand to mouth: attach ' +
        'the food to mixamorigRightHand), PickUp (2 s, crouch and come up carrying in both hands), Float (3 s loop, hovering off ' +
        'the ground) and LookAround (4 s loop). One-shots start and end standing, so chain them with animation.then. ' +
        'It faces -Z and stands in a T-pose until a clip plays, so always give it an animation in the scene. ' +
        'meta.character.clips has each clip durationSec, and strideM (metres one cycle covers) for Walk and Run: use ' +
        '"matchSpeed": true with a path so the feet do not slide. The same seed gives the same person; colours can be set. ' +
        'Free. Adds the asset to the video. Returns { assetId, ref, stats, animations, character, thumb }. Needs the storyboard approved.',
      inputSchema: {
        id: z.string().describe('Project id'),
        name: z.string().min(1),
        tags: z.array(z.string()),
        heightM: z.number().min(0.3).max(3).optional().describe('Height in metres (default 1.75; a child about 1.2)'),
        seed: z.number().int().optional().describe('Picks skin, hair and clothes colours (default 1)'),
        build: z.enum(['slim', 'average', 'stocky']).optional(),
        style: z.enum(['human', 'cartoon', 'alien']).optional().describe('Body and face style (default human)'),
        antennae: z.boolean().optional().describe('Alien only: antennae on the head (default true)'),
        palette: z
          .object({ skin: z.string(), hair: z.string(), shirt: z.string(), pants: z.string(), shoes: z.string(), eyes: z.string() })
          .partial()
          .optional()
          .describe('Colours as #rrggbb, overriding the seed. On an alien, hair colours the antenna tips and shirt/pants the suit'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id, name, tags, ...params }) =>
      toolResult(async () => {
        await prepareStep(id, 'assets');
        await guardLook(id, `the character builder's "${name}"`, 'stylized', (it) => it.action === 'character');
        const meta = await importCharacter({ name, tags, ...params });
        await addUsed(id, { assetId: meta.id, origin: 'procedural', usd: 0 });
        return { assetId: meta.id, ref: `lib:${meta.id}`, stats: meta.stats, animations: meta.animations, character: meta.character, thumb: path.join(libraryDir(), meta.id, 'thumb.png') };
      }),
  );

  server.registerTool(
    'asset_retarget',
    {
      title: 'Copy animation clips between rigs',
      description:
        'Copies animation clips from one rigged library asset onto another rig with Mixamo bone names, as a new asset: for ' +
        'example a Mixamo dance (imported with asset_import) onto a procedural character, or the Run of a character onto a ' +
        'Mixamo model the user imported. Hip motion and strides scale with leg length. Free. Adds the new asset to the video. ' +
        'Returns { assetId, ref, animations, character, thumb }. Needs the storyboard approved.',
      inputSchema: {
        id: z.string().describe('Project id'),
        sourceId: z.string().describe('Library id of the asset that has the clips'),
        targetId: z.string().describe('Library id of the rig that should get them'),
        clips: z.array(z.string().min(1)).min(1),
        name: z.string().min(1),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id, sourceId, targetId, clips, name }) =>
      toolResult(async () => {
        await prepareStep(id, 'assets');
        const meta = await retargetAsset({ sourceId, targetId, clips, name });
        await addUsed(id, { assetId: meta.id, origin: 'procedural', usd: 0 });
        return { assetId: meta.id, ref: `lib:${meta.id}`, animations: meta.animations, character: meta.character, thumb: path.join(libraryDir(), meta.id, 'thumb.png') };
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
        'user gives you. A model Codex wrote itself (a .glb made by a script) is origin "authored" and must be a prop, machine ' +
        'or scenery: authored animals and people are refused (also when the name or tags name an animal or a person). A file a script ' +
        'wrote (three.js GLTFExporter) is recorded as authored unless sourceUrl names where the user downloaded it. Adds the asset to the video. Returns { assetId, ref, stats, ' +
        'animations, clips (seconds), thumb, warnings? }: show any warnings (heavy model, a clip that is a whole performance) to the user. ' +
        'Needs the storyboard approved.',
      inputSchema: {
        id: z.string().describe('Project id'),
        path: z.string().min(1).describe('Absolute path of the .glb, .gltf or .fbx file'),
        name: z.string().min(1),
        tags: z.array(z.string()),
        license: z.string().min(1).describe('For example CC0-1.0, or "Mixamo: free for projects, see adobe.com"'),
        sourceUrl: z.string().optional(),
        heightM: z.number().positive().optional().describe('Scale to this height in metres'),
        rotateY: z.number().optional().describe('Turn about Y (degrees) so the model faces -Z'),
        origin: z
          .enum(['downloaded', 'authored'])
          .optional()
          .describe('authored: a model Codex built itself. Default: downloaded, except a file a script wrote (three.js GLTFExporter) counts as authored'),
        subject: Subject.optional().describe('Required for authored models: prop, machine or scenery'),
        look: LookParam.optional().describe(
          "What the model honestly looks like: photoreal (scanned or realistic with textures), stylized (low-poly, cartoon, toy-like) or code-built. Required when the video's style is photoreal or stylized; photoreal needs textures.",
        ),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id, origin, subject, look: declared, ...input }) =>
      toolResult(async () => {
        const facts = await sourceFacts(input.path);
        const written = scriptWritten(facts);
        if (origin === 'downloaded' && written && !input.sourceUrl) {
          throw new Error(
            `${path.basename(input.path)} was written by a script (${facts?.generator ? `"${facts.generator}"` : 'no generator recorded'}), ` +
              'not by a modelling tool or a store. If Codex built it, import it with origin "authored" and a subject (prop, machine ' +
              'or scenery). If the user really downloaded it, pass the page it came from as sourceUrl.',
          );
        }
        // Label honestly: a script-written file is Codex's own work unless the user named where it came from.
        const effective = origin ?? (written && !input.sourceUrl ? 'authored' : 'downloaded');
        if (effective === 'authored') {
          if (origin === 'authored' && !subject) throw new Error('An authored model needs a subject: prop, machine or scenery.');
          assertNotAlive('Refused', input.name, input.tags, subject, origin ? '' : `${path.basename(input.path)} was written by a script, so it counts as built by Codex: `);
        }
        await prepareStep(id, 'assets');
        const look: Look | undefined = effective === 'authored' ? 'code-built' : declared;
        const style = await projectStyle(id);
        if (style && style.art.fidelity !== 'any' && !look) {
          throw new Error(
            `The "${style.name}" look is ${style.art.fidelity}: pass look (photoreal, stylized or code-built), honestly what this model looks like.`,
          );
        }
        let meta = await importFile(input);
        const { modelPath } = await readAsset(meta.id);
        const info = await glbInfo(modelPath);
        if (look === 'photoreal' && info.materials.textured === 0) {
          throw new Error(
            `"${input.name}" has no textures (${info.materials.count} flat-colour material${info.materials.count === 1 ? '' : 's'}), so it is not ` +
              `${LOOK_LABEL.photoreal}: flat colours read as a toy. Find a version with PBR textures (colour, normal, roughness maps), or ` +
              'import it honestly as look "stylized". It stays in the library but is not added to this video.',
          );
        }
        if (look) meta = await updateMeta(meta.id, { look });
        await guardLook(
          id,
          `"${input.name}"`,
          look ?? null,
          (it) => (it.action === 'import' && !!it.path && samePath(it.path, input.path)) || (effective === 'authored' && codeBuiltItem(input.name)(it)),
          { subject: effective === 'authored' ? (subject ?? 'prop') : subject, keptInLibrary: true },
        );
        await addUsed(id, { assetId: meta.id, origin: effective, usd: 0 });
        const warnings = modelWarnings(info, meta.stats?.triangles, await narrationSec(id));
        const size = sizeWarning(meta.name, meta.tags, meta.stats);
        if (size) warnings.push(size);
        if (effective !== origin && effective === 'authored') {
          warnings.unshift(`recorded as "authored" (built by Codex), not "downloaded": ${path.basename(input.path)} was written by a script.`);
        }
        const flat = flatCardWarning(input.name, meta.stats);
        if (flat) warnings.push(flat);
        const alive = livingWord(input.name, input.tags);
        if (alive && Object.keys(info.clips).length === 0) {
          warnings.push(
            `"${input.name}" looks like a living thing ("${alive}") but has no animation clips: it can only stand still. Use it ` +
              'small in the background, or import a rigged version with clips (see the assets skill).',
          );
        }
        return {
          assetId: meta.id,
          ref: `lib:${meta.id}`,
          stats: meta.stats,
          animations: meta.animations,
          clips: info.clips,
          thumb: path.join(libraryDir(), meta.id, 'thumb.png'),
          ...(warnings.length ? { warnings } : {}),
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
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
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
        await guardLook(id, `Poly Haven "${polyhavenId}"`, lookOf(meta), (it) => it.action === 'polyhaven' && it.polyhavenId === polyhavenId, {
          keptInLibrary: true,
        });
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
    'asset_fetch_polypizza',
    {
      title: 'Find or download a Poly Pizza model (free, artist-made)',
      description:
        'Poly Pizza has thousands of free low-poly models made by artists (Quaternius, Kenney and others): animals, people, ' +
        'vehicles, food, buildings, nature, props. Many animals and characters are rigged with clips (walk, run, idle, attack). ' +
        'With `query`: returns { candidates[{ polypizzaId, title, creator, licence, triangles, animated, thumbnailUrl, pageUrl }] } ' +
        '(nothing downloaded); set animated: true for anything alive that moves. With `polypizzaId`: downloads the .glb, ' +
        'normalizes it (metres, pivot at base; heightM scales it), stores it in the library, adds it to this video and returns ' +
        '{ assetId, ref, licence, credit?, animations, clips, stats, thumb, warnings? }. CC-BY models need the credit line in the ' +
        "video description (the contact sheet lists them). A model fetched before is reused. Needs a free POLYPIZZA_API_KEY. " +
        'Needs the storyboard approved.',
      inputSchema: {
        id: z.string().describe('Project id'),
        query: z.string().optional().describe('Search words, e.g. "monkey", "alien", "pizza box"'),
        animated: z.boolean().optional().describe('Search: only rigged models with animation clips'),
        maxTriangles: z.number().int().positive().optional().describe('Search: skip heavier models (default 50000)'),
        polypizzaId: z.string().optional().describe('Download this model'),
        heightM: z.number().positive().optional().describe('Download: scale to this real height in metres'),
        rotateY: z.number().optional().describe('Download: turn about Y (degrees) so the model faces -Z'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    ({ id, query, animated, maxTriangles, polypizzaId, heightM, rotateY }) =>
      toolResult(async () => {
        await prepareStep(id, 'assets');
        const pp = createPolyPizza();
        if (!polypizzaId) {
          if (!query) throw new Error('Give a polypizzaId or query');
          const candidates = await pp.search(query, { animated, maxTriangles: maxTriangles ?? triangleBudget() });
          const style = await projectStyle(id);
          const problem = style ? lookProblem(style, 'stylized') : null;
          return { candidates, ...(problem ? { styleNote: `Poly Pizza models do not fit this video: ${problem}. Downloads are refused unless the approved plan lists one with offStyle.` } : {}) };
        }
        await guardLook(id, `Poly Pizza "${polypizzaId}"`, 'stylized', (it) => it.action === 'polypizza' && it.polypizzaId === polypizzaId);
        const { meta, hit, reused } = await pp.fetchModel(polypizzaId, { heightM, rotateY });
        await addUsed(id, { assetId: meta.id, origin: 'downloaded', usd: 0 });
        const { modelPath } = await readAsset(meta.id);
        const info = await glbInfo(modelPath);
        const warnings = modelWarnings(info, meta.stats?.triangles, await narrationSec(id));
        const size = sizeWarning(meta.name, meta.tags, meta.stats);
        if (size) warnings.push(size);
        return {
          assetId: meta.id,
          ref: `lib:${meta.id}`,
          reused,
          licence: hit.licence,
          ...(meta.license.startsWith('CC-BY') ? { credit: meta.license.slice(meta.license.indexOf(':') + 1).trim() } : {}),
          animations: meta.animations,
          clips: info.clips,
          thumb: path.join(libraryDir(), meta.id, 'thumb.png'),
          ...(meta.stats ? { stats: meta.stats } : {}),
          ...(warnings.length ? { warnings } : {}),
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
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    ({ id, prompt, quality, name, tags, heightM, dryRun }, extra) =>
      toolResult(async () => {
        const style = await projectStyle(id).catch(() => null);
        const bad = style ? promptProblems(style, prompt) : [];
        if (bad.length) throw new Error(`Refused by this video's style: ${bad.join('; ')}.`);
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
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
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

  server.registerTool(
    'asset_remove',
    {
      title: 'Remove an asset from this video',
      description:
        "Takes an asset off this video's asset list (and its contact sheet), for example a superseded version or a model the user " +
        'rejected. The library keeps the file. Refused while scene.json still uses it. Marks the assets step as a draft again. ' +
        'Returns { removed, used }.',
      inputSchema: { id: z.string().describe('Project id'), assetId: z.string() },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    ({ id, assetId }) =>
      toolResult(async () => {
        await prepareStep(id, 'assets');
        let scene = '';
        try {
          scene = await readFile(scenePath(id), 'utf8');
        } catch {
          /* no scene yet */
        }
        if (scene.includes(`"lib:${assetId}"`)) {
          throw new Error(`scene.json still uses lib:${assetId}: change the scene to another asset first`);
        }
        const data = await removeUsed(id, assetId);
        await draftFromFiles(id, 'assets');
        return { removed: assetId, used: data.used.map((u) => u.assetId) };
      }),
  );
}
