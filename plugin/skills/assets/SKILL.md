---
name: assets
description: Use when choosing, finding, downloading, generating or building the 3D models and skies (HDRIs) for a shortsmith video (step 4), or when the user asks about the asset library, Poly Haven, Meshy, text-to-3D or asset costs.
---

# Assets

Realism comes from assets: scanned or generated models with real materials, and an HDRI sky that lights the scene. This step has two checkpoints: the **plan** (with its cost, before anything is spent) and the **result** (a contact sheet).

## The style decides the models (read this first)

Read the project's style (`project_file` with file `style.json`) before you search for anything. Its `art` section is the brief for every model, and the server enforces its `fidelity`:

| fidelity | Fits | Refused (unless the user approves an `offStyle` item) |
|---|---|---|
| **photoreal** (realism) | Poly Haven scans, NASA and Smithsonian scans, imports with PBR textures declared `look: "photoreal"`, text-to-3D whose prompt says photorealistic/realistic; code-built models **only as scenery** (ground, water, walls, plinths) | Poly Pizza, the character builder, code-built props/machines (`procedural`, `author`, Blender) as anything but scenery, imports without textures claimed as photoreal, a code-built hero, prompts with cartoon / low-poly / stylized / toy-like |
| **stylized** (storybook) | One Poly Pizza artist's set, the character builder, Blender and code-built models, stylized imports | Poly Haven and other photo-scanned models (HDRI skies are fine), prompts with photorealistic / realistic / scan |
| **any** | Anything, but still **one look per video** (`validate_scene` warns on a mix) | Nothing by look; the art text still guides the choice |

What this means in practice:

- **Search in the look.** `asset_search` with the project `id` marks each hit with its `look` and `fitsStyle`, fitting hits first. A hit that does not fit is not a candidate.
- **The source order below depends on fidelity.** In a photoreal look the order is: library (photoreal hits) → Poly Haven → NASA / Smithsonian → a realistic import the user downloads (Sketchfab with PBR textures, CC0 or CC-BY) → paid text-to-3D with a photorealistic prompt. Skip Poly Pizza, the character builder and code-built models except for scenery. In a stylized look the order is: library (stylized hits) → Poly Pizza (one artist) → the character builder → Blender → procedural; skip Poly Haven models.
- **Follow `art.models`, `art.materials` and `art.characters`** when choosing between candidates: a realism rocket is a real launcher with soot, panels and textures, not a chunky toy; a storybook rocket is round and bright.
- **Text-to-3D prompts** must contain one of `art.promptMust` and none of `art.promptAvoid`; the plan and the generate tool refuse others.
- **Imports declare their look** (`look` on the plan item and on `asset_import`): photoreal, stylized or code-built, honestly. A model claimed as photoreal with no textures is refused: flat colours read as a toy.
- **`offStyle`** on a plan item is the only way past the rules: one sentence on why no in-look model can work ("no realistic rigged macaque exists in any free library; Poly Pizza's is used small in the background"). The user sees it when approving. Use it rarely, never to save effort, and say it to the user plainly.
- **Heroes are held highest.** In a photoreal look the focal model of each shot must be photoreal, textured (`art.heroNeedsTextures`) and detailed (`art.heroMinTriangles`); `validate_scene` warns otherwise. Spend the effort and the budget on the heroes.
- **No style set?** `save_asset_plan` says so. Stop and choose the style with the user first.

## Machines in real videos: the honest stop

A real machine video (a photoreal or workshop look, or a plan with a kit machine or machine parts) holds every machine part to "looks like the real thing". A carburettor, injector, throttle body, gearbox or any other machine part that you would build by hand (`procedural`, `author`, Blender) comes out as a CAD toy, so `save_asset_plan` refuses it, whatever its `subject` says and even with `offStyle`. Supporting props (a stand, a spanner, a torque wrench, a gauge) may still be built.

When it refuses, do not look for a way around it. Tell the person plainly: "the part kit can't make a real-looking carburettor yet, so this video would look fake". Offer a nearby topic the kit can do (`kit_list`), or waiting for the kit part. Only if the person says in chat to build it anyway, call `gate_override` with what "plan" and their words verbatim, then save the same plan again; the result says it was saved on their override, and you tell them the hand-built parts will not pass as real.

For a machine video, the look is **workshop** (`project_set_style`): `save_asset_plan` warns when a kit plan uses another look.

## Anything that moves like a living thing: decide in this order

Animals, people, monsters and anything else that walks, breathes or fights are the hardest assets to fake and the first thing viewers judge. A creature built from code (spheres and boxes stacked into a body, one part per limb, key-framed by hand) looks like a jointed toy: stiff, with dead stops between poses. The server refuses it (`author` or `procedural` with `subject` "creature" or "person"). Go down this list and stop at the first that fits **and fits the style** (in a photoreal look, steps 2 and 3 are refused: go to step 4 with realistic models, Mixamo's realistic characters and Sketchfab animals with PBR textures):

1. **A rigged model already in the library** → reuse it.
2. **Poly Pizza, animated** (`asset_fetch_polypizza` with `query` and `animated: true`): free artist-made animals, people, monsters and robots with clips, downloaded by the server itself, no work for the user. Search the species and synonyms ("monkey", "ape", "chimp"). Prefer one artist's set for all the characters of a video (Quaternius models share a style). Check the clips it returns cover the storyboard's verbs.
3. **The character builder** for people and humanoid aliens: `asset_create_character` (free, stylized, `style` human, cartoon or alien, with acting clips; more moves from Mixamo via `asset_retarget`).
4. **An imported rigged model with motion capture** (`asset_import`, then `asset_retarget` for extra clips). This is the route for animals and realistic people. Ask the user to download one, since you cannot download it yourself:
   - People and humanoid monsters: Mixamo (free with an Adobe account). Pick a character, click **Download**, Format **FBX Binary**, Skin **With Skin**. Then each animation the shot needs (for a fight: Idle, Punch, Hit Reaction, Dodge, Fall), same settings. Give me the folder path.
   - Animals, free sources in this order (tell the user the exact steps):
     - **Quaternius** (quaternius.com, CC0, no account): the animated animal packs (for example the Ultimate Animated Animal Pack and the Farm Animal Pack) have rigged glTF/FBX animals with clips such as Idle, Walk, Run and Attack. Download the pack, unzip it, give me the path of the species' .gltf/.glb (or .fbx). Check the pack has the species first.
     - **Sketchfab** (sketchfab.com, free account): search the species, turn on the **Downloadable** and **Animated** filters, open a model whose licence is CC0 or CC Attribution (CC-BY: the author must be credited in the video description), click **Download 3D Model**, pick **glTF** or **GLB**. Prefer low-poly or stylized models under about 50,000 triangles (the page shows the count).
     - **OpenGameArt** (opengameart.org, many CC0): search "rigged" plus the species; check the licence and that the download says rigged or animated.
     - Check before planning: the model has a rig and at least the clips the shot needs. Static (unrigged) animal models are fine only small in the background.
   - Record the source page as `sourceUrl` and the licence the page shows.
   - Say which clips you need and why. Import each file with `asset_import` (licence: "CC0" or "Mixamo (Adobe) licence").
5. **Paid text-to-3D** (`asset_generate_3d`), only in paid mode, and only for a creature that stands still or is tiny in frame: generated models have no rig.
6. **None fits:** tell the user plainly ("there is no free rigged monkey in the library; the best result is a Quaternius CC0 animal pack, here is how to get it") and wait. Do not build a stand-in and call it fine. Offering a different subject (a robot instead of an animal) is fine if the user agrees.

Machines, vehicles, robots and props can be built from code: plan them as `author` with `subject` "machine", "prop" or "scenery". Rigid parts read as intentional on a robot.

The server checks the **name and tags** too, not only the subject: an `author` or `procedural` item called "monkey" is refused even with subject "prop". If the thing really is a rigid object (a toy, a statue, a robot, a logo), say so in its name ("robot monkey", "duck statue").

**Label provenance honestly.** "downloaded" means the user downloaded it from a real source, which you name with `sourceUrl`. A .glb you wrote with a script is "authored". The server recognises script-written files (three.js GLTFExporter and similar) and records them as authored; it refuses to call one "downloaded" without a `sourceUrl`. Never describe a model you built as downloaded, found or generated.

### Motion is short clips, chained

Never make one long clip that performs the whole video (a 48 s "BananaPerformance"). It cannot be re-timed when the narration changes, it holds poses for seconds and the server warns about it. Make or import **short reusable clips**, each one action of 0.5-4 s (Idle, Walk, Punch, Dodge, Hit, Fall, Celebrate), and let the scene chain them with `animation.then`. Idles loop; actions play once.

## J's world comes first (motorbike channel)

For anything J owns (J, his three bikes, the garage, its props, the engines, the outdoor places), use the installed pack
by slot name (`lib:bike-naked`, `lib:garage`, ...; see `world_status`). Never search for, download or build a
substitute bike, rider or garage. If a slot is missing, run `world_status` and tell the user which Sketchfab download it
needs and where to put it; then `world_install`.

J himself (`lib:j`) is built by `world_install` from a Microsoft Rocketbox body (downloaded by the plugin) plus the
helmet and boots downloads; he is refitted automatically when a bike is installed after him (`world_status` shows him
out of date: run `world_install` again).

## Where assets come from, in this order (within the style's look, above)

**Machines first come from the part kit.** Any engine (and, as the kit grows, clutch, gearbox, chain drive, brakes, suspension) is built by the kit from real measurements, never searched for, downloaded or built from code: call `kit_list`, plan it as a `kit` item (`kitType`, optional `kitParams`), and build it with `asset_build_kit`. Kit machines are "engineered": they fit photoreal looks. Parts are generic and unbranded: no maker names, logos or model numbers in the plan, the prompt or on screen. `kit_list` gives each type's parameters with units and limits; change one only for a reason the script names ("a 250 cc engine": raise bore and stroke). A whole bike in a wide comes from the normal sources below, but never fit kit parts onto a downloaded bike: the parts would not line up with its frame, and up close it reads as fake. Cut from the bike to the kit engine on its own instead.

1. **Library** (`asset_search` with the project `id`): free, instant, already normalized. Always search first, for every asset name in the storyboard. Search with a few words and synonyms ("duck", "rubber duck", "toy"). Use only hits with `fitsStyle: true`.
2. **Poly Pizza** (`asset_fetch_polypizza` with `query`, then with `polypizzaId`): free, artist-made low-poly models (Quaternius, Kenney and many others): animals, characters, vehicles, food, buildings, nature, props, often in matching sets. **In a stylized or "any" look, the first choice for anything the library lacks**, because a real artist's model always beats one built from code. **Refused in a photoreal look.** Search returns candidates with triangle counts, licence and whether it is animated; pick light ones (under about 50,000 triangles) and keep one art style per video. CC0 needs no credit; CC-BY needs the credit line in the video description (the contact sheet returns `credits`; show them to the user). Needs the free `POLYPIZZA_API_KEY`: if the tool says it is not set, pass on its steps to the user and carry on with the other sources.
3. **Poly Haven** (`asset_fetch_polyhaven` with `query`, then with `polyhavenId`): free, CC0, photoreal scans. Best for HDRI skies (type "hdris"), furniture, rocks, plants, food, tools, everyday props. Search returns candidates; nothing downloads until you pass `polyhavenId`.
4. **Text-to-3D** (`asset_generate_3d`, Meshy): **paid**, about $0.30-0.70 per model, 1-5 minutes. Only for a specific object neither source has (a cargo ship, a robot, a branded-looking gadget). Get the quote first with `dryRun: true`. **Off in free mode** (the default): the server refuses generate items, so plan a library, Poly Haven or procedural stand-in instead and tell the user what paid mode would add.
5. **The user's own files** (`asset_import`): free. If the user has a model on disk (a .glb, .gltf or .fbx they downloaded, for example a CC0 character from Quaternius or an animated character from Mixamo), import it. Ask for its path and licence. Rigged models keep their animation clips.
6. **Procedural characters** (`asset_create_character`): free rigged people and aliens with walking, running and acting clips. See "Character builder" below.
7. **Blender** (`asset_create_blender`): free, if installed (`project_status` → `sources.blender`). For props, machines, vehicles, buildings and scenery that no library has. You write Python for Blender; its subdivision (`smooth`) and bevels (`bevel`) make shapes look crafted, not stacked. Prefer it over three.js procedural code for anything the viewer looks at. See "Building with Blender" below.
8. **Procedural** (`asset_create_procedural`): free three.js code baked once into a model. For simple geometric things: a ground plane, water surface, a plinth, a stylized wave, simple buildings, abstract shapes, signs. Not for organic or detailed objects, never for creatures or people.
9. **Authored by you** (a .glb you write with a script, then `asset_import` with `origin: "authored"` and a `subject`): for machines, props and scenery too detailed for one procedural function (a robot with moving parts). Plan it as `author`. Never for creatures or people.

**Free museum and agency models** (also `asset_import`): accurate models of real things, better than anything built from code when the video names a real object.
- **NASA 3D Resources** (science.nasa.gov/3d-resources): spacecraft, rovers, telescopes, planets and moons, many as .glb. Free to use under NASA's media guidelines: no NASA logo on your own work and nothing that suggests NASA endorses the video. Licence: "NASA media usage guidelines (public domain)".
- **Smithsonian 3D** (3d.si.edu): fossils, animal skeletons, tools, instruments, artefacts, historic objects. Use only items marked **CC0** on their page (others are not free for reuse). Licence: "CC0 (Smithsonian Open Access)".
- Download the .glb yourself when the item page gives a direct file link, otherwise ask the user to download it. Then `asset_import` with the file's path, the licence above and `sourceUrl` (the item's page). Scans can be heavy: read the triangle warnings and use them as hero models, not dozens of copies.

**Built-in effects need no asset.** Galaxies, star fields, flames and thrusters, planets, and the world pieces (backdrop sky, studio sweep, ground) come from the renderer (scene-author "Built-in effects"). When the storyboard lists "galaxy (built-in)" and the like, leave them out of the asset plan.

## Model rules (what makes the models look right together)

- **Hero vs background.** The subject a shot is about (the one the camera aims at or that fills the frame) must be the best model in the video: real detail, real materials (textures or several materials), clips if it moves. Simple low-poly models are fine in the background, small in frame. `validate_scene` warns when a shot's hero is a very plain model; replace it with a richer one (another Poly Pizza artist, a Poly Haven scan, a museum model, Blender) or move it to the background.
- **One art style per video.** Photo-real scans (Poly Haven, museum scans) and flat-shaded low-poly models (Poly Pizza, Kenney) look wrong side by side. The project style fixes the look (`art.fidelity`); in an "any" style pick it at the plan and keep every model in it: one Poly Pizza artist's set, or scans throughout. `validate_scene` warns on a mix; a scan HDRI sky with low-poly models is fine.
- **Materials.** A hero with no textures and one grey or single-colour material reads as plastic. Check the contact sheet: if the hero looks untextured, find a better one before the scene.
- **Real sizes.** Models must be in real metres: a duck about 0.3 m, a cat 0.25 m tall, a person 1.75 m, a car 1.5 m tall and 4.5 m long, a bus 3 m tall. `asset_import` and the Poly Pizza download warn when a known thing is far off its usual size; pass `heightM` to fix it rather than scaling in the scene.
- **No flat cards.** A picture on a plane (a photo of a galaxy, a tree, a planet) is not a 3D model: `asset_import` warns about these. Use a real model or a built-in effect.

Every scene needs an environment: pick an HDRI that matches the mood (sunset, overcast, studio, night city). It lights everything. Every shot also needs a world behind the subject (never a black void): the shown HDRI sky, or the built-in `backdrop`, `sweep`, `ground`, `starfield` (scene-author "Worlds"), which need no asset. Pick an HDRI whose light matches the style's backdrop colours.

## Step 4a: the plan

1. Read the style's `art` and `scenery` sections. For each distinct asset in the storyboard, decide its source using the style's look and the order above. Search the library (with the project `id`) and the look's sources before deciding. Plan the sets' ground and sky from `scenery.ground` and `scenery.sky` too.
2. Save the plan with `save_asset_plan`: one item per asset with `name` (the storyboard name), `action` (reuse / polypizza / polyhaven / generate / procedural / import / character / author) and the matching field: `assetId` for reuse, `polypizzaId` for polypizza, `polyhavenId` for polyhaven, `prompt` (+ optional `quality`) for generate, `path` and `look` for import (the file must already be on disk: the server refuses a path that does not exist), `subject` (prop / machine / scenery) for author. Give procedural items a `subject` too. The server prices each generate item and refuses items that break the style (read its message: it names what fits instead). The result carries the style's brief (`style`).
3. Show the user a table: asset, source, id or prompt, look, estimated cost, and the total from `summary`. Say what each paid item is for and why the free sources don't have it. If any item has `offStyle`, say first, in plain words, which items break the look and why.
4. A free plan is a chat step: ask "Good to go, or anything to change?" and on the user's explicit yes call `approve_asset_plan` (no form). A plan that costs money is a form step: call `approve_asset_plan` right after showing it; the form shows the user each price. If the user changes the plan, save it again and show it again.

## Step 4b: get them

Only after the plan is approved (then fetch and build without asking the user before each download or build):

- reuse → `use_asset` with the library id
- polyhaven → `asset_fetch_polyhaven` with `polyhavenId` (default resolution 2k; use 1k for small background props)
- polypizza → `asset_fetch_polypizza` with the plan's `polypizzaId` (and `heightM` for its real height)
- generate → `asset_generate_3d` with exactly the plan's prompt and quality, a `name`, `tags` and `heightM` (real height in metres). The server asks the user to confirm the cost again.
- procedural → `asset_create_blender` when Blender is available, otherwise `asset_create_procedural`
- character → `asset_create_character` (see below)
- import → `asset_import` with the plan's `path`, a `name`, `tags`, the `license` the user gave, and `heightM` if the model is not in metres. It returns the model's `animations` (clip names) and `clips` (their lengths) for the scene.
- author → write the model with a script, then `asset_import` with `origin: "authored"` and the plan's `subject`.

Read the `warnings` these tools return: a model over the triangle limit slows previews and renders (ask for a lighter one or use it small in frame). The limit depends on the computer: about 50,000 a model and 500,000 a scene on onboard graphics, 200,000 and 2,000,000 on a dedicated card (`project_status` shows `gpu`). On a dedicated card, don't trim good models below that, and a clip over 8 s or as long as the narration is a baked performance (replace it with short clips).

To take an asset off the video (a replaced version, a model you no longer need), call `asset_remove`. It refuses while scene.json still uses it.

Each returns a `ref` ("lib:<id>") for the scene and a `stats` object (height, width, depth in metres). Check the sizes: a duck is about 0.1-0.3 m tall, a chair about 0.9 m, a person about 1.75 m. If a model is far off, pass `heightM` (generate, procedural) or plan to scale it in the scene.

The fetch and build tools enforce the style too: a model that breaks the look is refused (or, when the download already happened, kept in the library but not added to the video), unless the approved plan lists it with `offStyle`. Follow the fix the refusal names; do not retry through another tool.

Then call `asset_contact_sheet`, show the user the PNG path and the list (asset, origin, cost) with your motion-test critique (below) and your style check: look at every thumbnail against `art.models` and `art.materials` and say honestly whether each model fits the look (a "realistic" model that still reads as a toy fails). If the sheet returns `styleIssues`, replace those models unless the approved plan lists them with `offStyle`, and name them to the user either way. Ask "Good to go, or anything to change?", and on an explicit yes call `approve_step` with step "assets" (a chat step: no form).

For every animated model the sheet also writes a **motion test** (`motion[]`: `assets/motion-<assetId>.png`): a turntable, then one row per clip with six frames across it, each row titled with the clip length and, when the model holds still for 0.5 s or more, the longest freeze. Look at every motion test before showing it, and critique it honestly to the user, using the review skill's motion checks: frozen holds over about 1.5 s, the same pose in every frame, a creature that moves like a jointed doll (rigid parts, no squash or follow-through), the wrong posture for the species (a monkey standing like a person), an uncanny face. If it fails, say so and go back to the character decision order; do not hope the scene hides it. To look at one asset on its own (or refresh a stale picture), `asset_thumbnail` renders its `thumb.png`.

If an asset looks wrong, replace it (search again, a different Poly Haven id, a better prompt) and make a new contact sheet. A new paid generation not in the approved plan needs the plan changed and approved first.

## Text-to-3D prompts

- One object, nothing else: no scene, no ground, no background, no "on a table".
- Say what it is, its shape, material, colour and condition: "a small wooden fishing boat, weathered blue paint, rope coiled on the deck, realistic".
- Use the style's words: one of `art.promptMust` ("photorealistic" in realism, "stylized" or "cartoon" in storybook) and none of `art.promptAvoid`. With no rule, "realistic" suits this pipeline's look.
- In a photoreal look, describe the real object's materials and wear: "photorealistic two-stage orbital rocket, white painted aluminium with soot streaks near the engines, black interstage, PBR textures".
- No text, logos or brand names. No people's likenesses.
- `quality`: draft (15 credits) for background props, standard (30, default) for most, high (35) for the hero object in close-ups.

## Building with Blender

`code` is the body of `def create():`. Model in metres, Z up, the front facing -Y (Blender's Front view), standing on z = 0; the server turns it to face -Z. Helpers: `material(name, "#rrggbb", roughness, metallic, emission=None, alpha=1)`, `assign(obj, mat)`, `smooth(obj, levels=2)` (subdivision: rounded bodies, cushions, rocks, hulls), `bevel(obj, width, segments)` (rounded manufactured edges that catch light), `shade_smooth(obj)`, `mesh_object(name, bm)`, `active()` (the object a `bpy.ops.mesh.primitive_*_add` just made). Only bpy, bmesh, math, mathutils, random and colorsys can be imported.

Craft rules, so it looks made by a person:
- Start from a few simple forms with clear proportions, then `smooth` organic parts and `bevel` hard ones. No raw cubes or cylinders with sharp edges.
- Fewer, bigger shapes beat many small ones. Add 2-3 details that tell the story (a ticket stuck to the hull, a dent, a light strip), not noise.
- One coherent palette (the style's colours), roughness 0.3-0.7 for most surfaces; metal only where it is metal.
- Keep it under about 30,000 triangles: subdivision level 2 at most, and on the parts that need it.
- After it builds, look at the thumbnail. If it reads as a pile of parts, simplify and rebuild.

## Procedural code contract

`code` is the **body** of `async function create(THREE, params, rng)` and must `return` a THREE.Object3D.

- Units are metres, Y is up. The server puts the pivot at the base; `heightM` rescales.
- Use MeshStandardMaterial or MeshPhysicalMaterial with sensible roughness/metalness and colours. Never MeshBasicMaterial or default grey.
- Use `rng()` for randomness (seeded, reproducible), never Math.random.
- No network, no files, no textures from URLs, no DOM. 20 s time limit. Keep it under about 200k triangles.
- `params` are yours to define and pass; `seed` changes the random variation.

Example, a ground of rounded stones:

```js
const g = new THREE.Group();
const ground = new THREE.Mesh(new THREE.CircleGeometry(6, 64), new THREE.MeshStandardMaterial({ color: '#6b6153', roughness: 0.95 }));
ground.rotation.x = -Math.PI / 2;
g.add(ground);
const stone = new THREE.MeshStandardMaterial({ color: '#8a857c', roughness: 0.8 });
for (let i = 0; i < (params.count ?? 40); i++) {
  const r = 0.05 + rng() * 0.15;
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), stone);
  m.scale.y = 0.5 + rng() * 0.3;
  const a = rng() * Math.PI * 2, d = 1 + rng() * 4.5;
  m.position.set(Math.cos(a) * d, r * m.scale.y * 0.6, Math.sin(a) * d);
  g.add(m);
}
return g;
```

## Character builder

`asset_create_character` builds a stylized character (one smooth body, limbs that bend, solid colours, a face with eyes and a mouth), rigged with Mixamo bone names. Plan it as action `character`.

- `style`: **human** (default, everyday proportions), **cartoon** (big head and eyes, mitten hands: kids' stories, mascots, comedy), **alien** (big cranium, almond eyes, antennae unless `antennae: false`, slim suit). Pick the style that fits the script; a "green alien" is `style: "alien"`, never a human painted green.
- Clips: **Idle**, **Walk**, **Run**, **Jump** (once, 1.5 s), **Wave**, and acting clips **Talk** (3 s loop of gestures while speaking), **Point** (1.8 s), **Nod** (1 s), **Sniff** (2 s), **Eat** (2.2 s, right hand to mouth), **PickUp** (2 s, ends carrying in both hands), **Float** (3 s loop, hovering) and **LookAround** (4 s loop). Match the storyboard's verbs to clips at this step ("sniffed the air" → Sniff, "one bite" → Eat, "floated down" → Float). If a verb has no clip, say so and propose the closest or a Mixamo download.
- At the contact sheet, pass `motionClips` with the clips the shots will use, so the motion test shows those.

- `heightM`: 1.75 for an adult (default), 1.6 smaller, 1.2 a child. `build`: slim, average or stocky.
- `seed` picks skin, hair and clothes colours; two people in one video need two seeds. `palette` sets colours exactly (`shirt`, `pants`, `shoes`, `skin`, `hair`, `eyes` as #rrggbb), for example the style's palette. On an alien, `hair` colours the antenna tips and `shirt`/`pants` the suit.
- The same name, seed and options always give the same person, so it can be rebuilt.
- `meta.character.clips` gives each clip's length, and `strideM` for Walk and Run (the metres one cycle covers), which the scene uses to keep feet from sliding.
- More moves: the user downloads a Mixamo animation as FBX **"With Skin"** (a skin-less file has no mesh and is refused), you import it with `asset_import`, then copy it onto the character with `asset_retarget` (source: the import, target: the character, clips: the names `asset_import` returned). Generic clip names such as "mixamo.com" become the file name (`Silly_Dancing.fbx` gives "Silly Dancing"), so several downloads can go onto one character, one after another. The new asset has the character's clips plus the new ones. Retargeting needs Mixamo bone names on both rigs (any `mixamorig` prefix); other skeletons are refused with an error that lists both rigs' bones.
- It is a stylized figure, not a photoreal human: say so to the user when you plan it, and offer `asset_import` if they have a realistic rigged model (Quaternius and Mixamo characters are free).

## Sounds the user downloaded

If the user has sound effects of their own (for example Kenney's free CC0 audio packs), add each file with `sfx_import` (its absolute path, a name, tags, a category and its licence). Ask for the licence if you don't know it; only import sounds the licence allows in videos.

## Naming and tags

- `name`: what it is, plainly: "Rubber duck", "Stony ground", "Cargo ship". The server makes the id from it ("rubber-duck-01").
- `tags`: 3-6 lowercase words a future search would use: what it is, its category, material, setting ("duck", "toy", "rubber", "bath", "yellow").
- Library assets are shared by every video; good names and tags make the next video cheaper.
