# ShortSmith: Blender refine and Blender final render

Design, 2026-12-09. Builds on [the design spec](2026-12-08-shortsmith-design.md) and [the craft addendum](2026-12-08-shortsmith-craft-addendum.md). Starts from main at 7e7b09d.

## Why

The person makes faceless YouTube Shorts and TikTok reels (30-60 s, vertical) from any idea, and later wants to sell the tool as a SaaS. Videos must feel crafted by a human 3D artist and must not look like AI slop. Photorealism is not the goal; stylized is fine. Today the models can look homemade, and the frames look "web 3D". ShortSmith already builds props in Blender (`asset_create_blender`), but:

1. Codex builds a model blind, in one shot, from a single thumbnail.
2. Models from other sources (Poly Pizza, Grab3D, code-built characters) are never improved.
3. three.js draws every frame. The final video has no direct light and **no shadows** (`render-page/main.ts` lights only with an HDRI or a RoomEnvironment). Objects float, and Blender-made models lose their look.

The person chose a **mix**: make the model → Blender refines it → three.js animates and drafts → Blender renders the final. The person picked approach A: ShortSmith runs Blender itself, headless.

## Goals

- **Refine:** any model in the library (downloaded, code-built or Blender-built) can be refined in Blender: smoother surfaces, rounded edges, better materials. Codex sees the result from several angles and can fix it, as a modeller would.
- **Final render in Blender:** the approved three.js scene is handed to Blender and rendered with Eevee on the home PC's RX 9070. That adds soft key light, real shadows (including where things touch), bounce light, depth of field and motion blur. Captions, overlays and audio stay exactly as they are.
- **Drafts stay three.js:** fast, with every approval step unchanged. Drafts get basic lights and shadows too, so they look closer to the final.
- Free, local and deterministic, as before.

## Non-goals

- Codex driving a live, open Blender window (the community "MCP for Blender" add-on). It's not used or bundled. The person may install it separately for hand-tweaking.
- Animating in Blender. All motion stays in the scene JSON and the three.js runtime.
- Photorealism, Cycles path tracing as the default, or paid services.
- Creating animals or people from scratch in Blender. Refining downloaded or code-built ones is allowed.

## Anti-goals (failure even if it works)

- The Blender final looks different from the approved draft in timing, framing or motion. The approved draft is the contract; Blender only changes the look.
- A long render that dies at frame 1,400 of 1,800 and starts over.
- Codex-written code that runs with file or system access on the person's PC.
- A refine that breaks a rigged model's animation.

## Constraints

- Blender 4.2+ is required for Eevee Next (ray tracing, GI); 5.1+ is recommended (AMD hardware ray tracing on by default). The installer checks the version.
- Home PC: RX 9070 16 GB, on Windows. Office PC: onboard graphics only, so Blender finals are allowed but warned about as slow, and three.js finals stay the default there (`SHORTSMITH_GPU_TIER`).
- Codex tool calls time out (`tool_timeout_sec = 1800`), but a Blender final can take longer than 30 minutes.
- Licence: Blender's Python API is GPL. The scripts that ShortSmith runs inside Blender live in their own folder, `blender/`, under GPL-3.0-or-later. The rest of ShortSmith only talks to Blender as a separate process, through files. Running it as a hosted SaaS is not distribution. (Correction to the thread message "safe to sell later": the small Blender scripts are GPL either way. The same is true of today's `asset_create_blender` prelude.)

## Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | ShortSmith runs headless Blender itself: a refine tool and a final-render bridge | The most building, mainly the hand-off of the animated scene. Safe, repeatable and free, with no open window | **Chosen** by the person |
| B | Community "MCP for Blender" add-on for refining | Exists today, and Codex sees the live window. But Blender must be open, its code is unchecked, telemetry is on by default and v2.4+ is GPL. It still needs A's render bridge | Rejected; optional side tool |
| C | Blender does everything, including animation | Best look in theory. It throws away the timeline, captions and approval flow, every preview becomes a slow render, and AI-written Blender animation is less reliable | Rejected |

## Design

### 1. Lights and shadows in the scene (three.js and Blender both honor them)

New optional `lights` section in the scene schema. The style fills the defaults, so old scenes keep working:

```json
"lights": {
  "key":  { "direction": [-0.4, -1, -0.6], "color": "#fff4e0", "intensity": 2.5, "softness": 0.3 },
  "rim":  { "direction": [0.5, -0.3, 0.8], "color": "#9fc6ff", "intensity": 1.0 },
  "ground": { "y": 0, "shadow": 0.6 }
}
```

- `key` is a sun-style light that casts shadows; `softness` (0-1) maps to the shadow blur in three.js and to the sun's angle in Blender. `rim` is optional and never casts shadows.
- `ground.shadow`: when the scene has no ground model, an invisible shadow catcher at `y` shows shadows only (three.js `ShadowMaterial`; Blender's holdout or shadow-catcher setup). `null` turns it off.
- **Ground detection** (decides whether the catcher is needed): an object counts as ground if its asset is tagged `ground`, `floor` or `terrain`, or its measured footprint is wide and flat (at least 3 m across and under 0.3 m tall) with its top within 0.1 m of `ground.y`. If any object counts, the catcher stays off, so shadows never double or flicker. `validate_scene` reports which rule applied. The asset skills tag floors and terrain as `ground`.
- three.js: a `DirectionalLight` with a shadow map, its frustum fitted to the scene's measured bounds; PCF soft shadows; meshes cast and receive.
- Each style in `styles/*.json` gets a `lights` default that matches its mood (`warm-film`: low warm key; `neon-night`: weak key, strong coloured rim).
- `scene-author` skill: when and how to set the key light (direction from the HDRI's sun when known).

### 2. Refine: `asset_refine_blender`

`asset_refine_blender({ id, assetId, code?, preset?, name? })`

- Blender imports the asset's GLB. A `preset` and/or Codex `code` (the body of `def refine(objs):`) run on it. Then it exports a **new** library asset, with `refinedFrom: <old id>` in its meta. The original stays untouched, and the project's scene references switch to the new one when it is approved at the assets checkpoint.
- Presets (trusted code in `blender/refine.py`):
  - `soften`: weighted normals, auto-smooth and a small bevel on hard edges. Safe on anything, including rigged models.
  - `smooth`: subdivision on low-poly meshes. Refused on meshes over a triangle budget (they don't need it).
  - `cleanup`: merge doubles, fix flipped normals, and remove hidden or degenerate geometry.
  - `decimate`: reduce heavy downloads (for example Grab3D's ~300k-triangle meshes) to a target count, keeping the silhouette.
  - `materials`: let the style's palette retint flat colours, set sane roughness and metal values, and add subtle colour variation (baked, below).
- Codex code uses the same guard as `asset_create_blender` (allowed imports, no file, system or render access) plus helpers: everything in today's prelude, plus `objs` (the imported meshes), `decimate(obj, ratio)`, `remesh(obj, voxel)` (props only) and `retint(obj, palette)`.
- **Rigged models:** the armature, skin weights and animation clips must survive. Topology changes (`smooth`, `remesh`, `decimate`) are allowed on skinned meshes only if Blender keeps the vertex groups, which applied modifiers do. After export, the server checks that every clip name and the bone count match the original. If they don't, the tool fails and says why.
- **Procedural detail baked into textures (stretch goal for this part):** Blender shader effects such as noise, wear, gradients and edge highlights don't survive GLB export unless baked. A `bake(obj, kind)` helper bakes them to a texture with Cycles on the CPU, at 1024 px. That keeps it working on the office PC, and three.js drafts see the detail too.
- Living-thing names are allowed here (refine only), unlike `asset_create_blender`.
- **Swapping it into the scene:** `replaceInScene` (default true) makes the server rewrite every `lib:<old>` reference in the project's scene.json to the new id. Refining is allowed at any step. If the scene was already approved, the changed scene hash sends it back to draft (existing behaviour), and the physics bake reruns because its hash changes too.
- **Checks before swapping:** the refined model is rescaled to the original's height (bevels and subdivision must not change sizes). Every node or bone name that the scene's holds use (`attach.node`, `attach.childNode`) must still exist. For rigged models, clip names, bone count and bone names must match. If any check fails, the new asset is kept in the library but not swapped in, and the tool says exactly what broke.

### 3. Turnaround: Codex and the person see the model properly

- After `asset_create_blender` and `asset_refine_blender`, trusted code (`blender/turnaround.py`) renders four views (front, three-quarter, side, back) in Eevee, at 512 px each, on a neutral studio light with a ground shadow. They're tiled into one image and returned **as an MCP image** in the tool result, so Codex actually sees it, plus a file path.
- For rigged models, a fifth tile shows the model mid-pose in its main clip.
- The assets skill: build or refine, look at the turnaround, then fix and repeat, at most 3 rounds per asset. Then show the person at the assets checkpoint (the contact sheet uses the turnaround's front three-quarter view).
- The office PC uses Blender's Workbench engine for the turnaround when Eevee is too slow. It's still useful for checking shape.

### 4. The bridge: handing the animated scene to Blender

The approved three.js scene is the source of truth. Blender gets **what three.js evaluated**, frame by frame, so motion, physics, holds and clip blending match the draft exactly.

- A new render-page function, `exportForBlender(fps)`, steps through every frame of the final format:
  - For every object: the world transform of its root, and for skinned models every bone's local transform. These are written as per-frame keyframes (linear) into one GLB with `GLTFExporter` (meshes, materials, skins, and one combined animation).
  - Morph-target weights are included if present.
- A sidecar `blender-scene.json` holds what glTF can't carry cleanly:
  - Per frame: the camera position, rotation, FOV and focus distance, and each object's opacity.
  - The environment (HDRI path, rotation, exposure, background colour, fog), the lights from §1, and post settings (bloom, tone mapping, grade, grain, vignette, shutter, DOF aperture), plus the format.
- Motion blur: Eevee's motion blur samples between keyframes. Keyframes at the final fps with linear interpolation are accurate enough for 180° shutters. (Builder: if fast spins smear wrongly, sample at 2× fps.)
- Objects Blender can't take (anything not loaded from a GLB) fail the bridge with a clear message, and the final falls back to three.js.

### 5. Look check (a new checkpoint before a Blender final)

- The render form (resolution, fps, and now renderer) moves here: it is asked at the start of the look check, and the final reuses the same choice (it is asked again only if the person wants to change it).
- `render_look_check({ id })`: Blender renders three stills (start, middle and end of the video, or the storyboard's key beats) at final resolution with captions and overlays composited, so the person sees exactly what the final will look like. It also measures seconds per frame.
- The server enforces it: a look-check record (scene hash, output choice, the stills, seconds per frame, and the person's approval through the usual form) is stored in the project. A Blender final refuses to start without an approved record that matches the current scene hash and output choice. It is a record, not a new step in `STEPS`, so existing projects need no migration, and three.js finals don't need it.
- This is the person's approval point for the Blender look. If they want changes ("warmer", "less shadow"), Codex edits `lights` and `post` in the scene and runs it again. The scene must be re-approved, as today.
- The measured speed gives an estimate ("about 40 minutes at 1080p 30 fps") that the render form shows.

### 6. Blender final render

- The render form (resolution and fps, from 7e7b09d) gets a third field: **Renderer: Blender (best look, slower, about N min) / three.js (fast)**. Blender is the default on a high GPU tier once a look check has run, otherwise three.js.
- **Runs as a background job**, because it can exceed Codex's 30-minute tool limit:
  - `render_video` starts Blender as a **detached** process and returns at once with a job id. The job's state (pid, frames done, start time, errors) is kept in `out/blender-job.json`, so the render keeps going if Codex closes or restarts the server. Status and cancel work from a fresh server.
  - `render_status({ id, waitSec? })` reports frames done, the time remaining and the last error. It waits up to `waitSec` (default 600 s, under the tool limit) for the job to finish, so Codex can follow it within one turn by calling it again. If the person ends the turn, they can come back later and ask.
  - Once all frames exist, the next `render_status` call runs the composite and encode (about a minute) and then reports the finished file.
  - One job per project. `render_cancel` stops it.
- Blender script (`blender/final.py`, trusted, not Codex-written):
  - Imports the bridge GLB and applies the sidecar: camera keys, opacity (material alpha keys), HDRI world, the sun and rim lights, the shadow catcher, Eevee settings (ray tracing and GI on, soft shadows, motion blur from the shutter, DOF from focus keys), bloom through the compositor's glare node, AgX or Filmic tone mapping, and the colour grade, vignette and grain in the compositor (grain seeded per frame).
  - Renders a numbered PNG sequence into `out/blender-frames/`.
  - Progress comes from Blender's `Fra:` output lines.
- **Resumable:** frames already on disk with a matching scene hash are skipped, so a crash or a restart continues where it stopped.
- **Captions and overlays:** the render page draws an overlay-only pass (transparent background, the same `drawOverlays` and `drawCaptions` at the same evaluated state). ffmpeg composites it over the Blender frames and mixes the existing narration, music, SFX and ambience. The output is `out/final.mp4`, with the same partial-file-then-rename safety as today.
- On failure (Blender missing, a crash, a bridge refusal), the job reports it clearly and offers a three.js final. No silent fallback.

### 7. Skills, installer and docs

- `assets` skill: when to refine (always, for downloaded models with flat or odd shading, heavy meshes or code-built props). It also covers the preset-first approach, the turnaround loop, and the rules for rigged models.
- `scene-author`: setting lights.
- `make-short` and `review`: the look-check checkpoint, choosing the renderer, and following a background job.
- `install-codex.ps1`: check the Blender version (4.2+ required, 5.1+ recommended) and offer the winget command.
- `docs/codex-setup.md`: the Blender section and expected render times.

## Build order (each part is testable by the person on its own)

1. **Refine and turnaround** (§2 and §3, without texture baking): the quickest visible win, and it works on the office PC.
2. **Lights and shadows in three.js** (§1): every draft and three.js final improves at once.
3. **Bridge and look check** (§4 and §5): the person tests the stills on the home PC, and the timing is measured.
4. **Blender final render** (§6) and the skills, installer and docs (§7). Texture baking from §2 comes last, as a stretch goal.

## Testing

- Unit tests as today (vitest). Blender scripts are tested in the cloud with the pip `bpy` shim (`SHORTSMITH_TEST_BLENDER`), using Workbench or Cycles on the CPU, because the cloud has no GPU for Eevee.
- Bridge parity test: render the same frame in three.js and in Blender Workbench. Compare object silhouettes (masks), not colours. They must overlap at least 98%.
- Rig survival test: refine a rigged character, then compare clip names, bone count and a mid-clip bone pose with the original.
- Resume test: kill Blender midway, restart, check that no frame is rendered twice and that the MP4 is complete.
- Eevee speed and look can only be checked on the person's home PC. Part 3 asks them for one look check and reports the measured timing.

## Left to the builder

- Exact Eevee settings per style (sample counts, ray-tracing resolution). Start with Eevee's defaults plus ray tracing, and tune with the person's look checks.
- Whether the bridge GLB carries per-frame keys for all bones or only for bones that move.
- Shadow-map size and frustum fitting in three.js.
- Turnaround camera framing.
- Whether a dead Blender process (detected by pid when `render_status` is called) is restarted automatically or only on request. Either way, rendered frames are kept.

## Calls made by the thread (not discussed with the person)

- The Blender final is a background job with a status tool, rather than one long tool call.
- A look check of 3 stills is a new checkpoint before every Blender final.
- Refine always makes a new library asset, and the original stays.
- Build order: refine first (quick win), Blender final last.
- `lights` becomes part of the scene, so drafts and finals agree.
- Ground detection by tag or flat footprint, so the shadow catcher never doubles a floor's shadow.
- A refined asset replaces the old one in the scene automatically, but only if sizes, hold nodes and rig names still match.
- The resolution and fps form moves to the start of the look check; the look check is enforced for Blender finals.
- A Blender final keeps running if Codex closes; `render_status` waits up to 10 minutes per call.
