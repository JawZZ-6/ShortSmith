# shortsmith craft addendum: videos that feel hand-made

Addendum to [the design spec](2026-12-08-shortsmith-design.md). Branch `feat/craft`, stacked on `feat/skills-plugin`.

**Goal:** videos that feel made by a human animator, not AI slop. Motion has weight and timing, shots have a reason, sound reacts to what happens, and a style gives every video one coherent look.

**Hard constraints:**

- Everything is free and runs locally. No paid APIs, and no downloads beyond what the product already does (Poly Haven, Hugging Face models).
- Output is deterministic: the same scene renders the same frames and audio. Randomness always comes from a seed in the scene.
- Existing scenes keep rendering as before. Every new field is optional, and the default style `natural` reproduces today's defaults.
- English only, as in the MVP.

## 1. Physics (Rapier)

- The engine is `@dimforge/rapier3d-compat` 0.21 (Apache-2.0, WASM embedded in JS). It runs in Node, not in the render page.
- The scene gets an optional `physics` section:
  - `gravity`: default `[0, -9.81, 0]`
  - `ground`: an infinite static plane at `y`, default `{ y: 0 }`; `null` means no ground
  - `substeps`: default 4
  - `killY`: default -20
  - `bodies[]`:
    - `object`: the object id
    - `type`: `dynamic`, `fixed` or `kinematic`
    - `collider`: `auto` (the default), `box`, `sphere`, `capsule` or `cylinder`
    - `size`: overrides the collider's full size in metres; a number for spheres
    - `mass`, `restitution` (default 0.3), `friction` (default 0.6)
    - `velocity`, `angularVelocity` (rad/s)
    - `impulses[]`: `{ at, impulse, point? }`
    - `start`: the body is frozen in place until this time
- An `auto` collider is a box sized from the asset's measured `stats` × scale, centred at half height (pivots are at the base).
- **Bake:** a fixed step of 1/fps, split into `substeps`. Each body gets a per-frame track `{ p: [x,y,z][], q: [x,y,z,w][] }`. Contacts are recorded as `{ t, a, b, force }`, where `force` is the total contact force magnitude reported by Rapier contact-force events.
- Bodies whose y falls below `killY` are reported as `fellOut: [{ object, t }]`.
- The bake is written to the project's `physics.json` together with `sceneHash`. It is rebaked when the hash differs.
- `validate_scene` and `save_scene` bake and return a `physics` summary: bodies, contacts, fellOut. `preview_frames` and `render_video` load the baked tracks; they rebake only when the file is stale.
- **Kinematic bodies** follow the object's evaluated motion: their next pose is set from `evaluateScene` at t + dt, so they push dynamic bodies.
- **Validation errors:**
  - a dynamic or fixed body whose object also has a `path` motion ("path and physics both drive …")
  - an unknown object, or the same object listed twice
  - an `auto` collider on an object without stats
- **Evaluation:** for a body object, the track sets position and rotation. `scale`, `fade` and `wobble` still apply on top.

## 2. Animation principles

- **New eases** (all closed-form):
  - `backIn`, `backOut`, `backInOut`: overshoot of 1.70158
  - `elasticOut`
  - `bounceOut`
  - `spring`: an underdamped spring, ζ = 0.35, that settles at 1
- **`path` and `scale` motions gain:**
  - `anticipation`: 0-0.5. A pull-back of that fraction of the move, in the opposite direction, during the first 25% of the window.
  - `overshoot`: 0-0.5. Passes the end by that fraction, then settles with a damped spring during the last 30%.
- **`path` also gains:**
  - `orient`: the object turns to face the path tangent (yaw only)
  - `followThrough`: degrees. When the path ends, the object rocks about the axis perpendicular to the final travel direction: a damped sine, 2.5 Hz, decaying over about 1 s.
- **New motion `wobble`** (secondary motion):
  - `amplitude` (degrees), `frequency` (Hz)
  - `axis`: x, y, z or `all`
  - `start`, `end`
  - `decay`: per second, default 0
  - `seed`
  - It is a sum of two sines with seeded phases, so it is deterministic.
- **New motion `squash`:**
  - `at`, `amount` (0-0.6), `duration` (default 0.35)
  - Volume-preserving: y scales by 1-a, x and z by 1/√(1-a). It springs back.
  - Used on landings and impacts.

## 3. Style presets

- **Files:**
  - A style is `~/shortsmith/styles/<name>.json`, checked against `StyleSchema`.
  - Built-in styles ship in the repo under `styles/`: `natural`, `warm-film`, `neon-night`, `clean-studio`, `storybook`.
  - They are copied into `~/shortsmith/styles` when missing; a user's edits are never overwritten.
- **Fields:**
  - `palette`: named hex colours
  - `environment`: `exposure`, `hdriMood` (words used to choose an HDRI), `background?`
  - `toneMapping`
  - `fov`: `{ min, max, default }`
  - `post`: `bloom`, `grain` (0-1), `vignette` (0-1), `shutter` (degrees, 0 = no motion blur, default 180 for film styles), `motionBlurSamples` (default 6)
  - `captions`: `color`, `highlight`, `stroke`, `placement` (`lower`, `center`, `upper`), `size` (a scale factor)
  - `graphics`: `color`, `accent`, `background`
  - `motion`: `defaultEase`, `handheld` (0-1)
  - `sfx`: `impact`, `whoosh`, `ambience` (sfx ids)
  - `description`
- **Project style:**
  - `project_set_style({ id, style })` snapshots the style into the project's `style.json`. `style.json` is one of the scene step's inputs, so changing the style makes an approved scene stale.
  - The scene inherits the style: before parsing, the style fills every field the scene leaves out (`environment.exposure`, `post.*`, camera `fov`, motion `ease`, caption style, overlay colours).
  - A project without `style.json` uses `natural`, which equals the old defaults.
- **Warnings:** validation returns `warnings[]` (never errors) for off-style overrides:
  - a fov outside the style's range
  - a different tone mapping
  - exposure more than ±40% from the style's
  - bloom more than 2× the style's
- **Tools:**
  - `style_list` returns name, description and palette
  - `style_save({ name, style })` creates or edits a user style
  - `project_set_style`

## 4. Craft rules (skills)

The storyboard, scene-author and review skills get a "craft rules" section:

- Vary shot lengths (about 1.5-5 s; never three equal shots in a row).
- Every camera move has a reason (reveal, follow, emphasis); otherwise hold.
- Hold on key moments for at least 0.8 s.
- Avoid constant motion: some shots are static.
- One focal subject per shot.
- Cut on narration beats (word ends, sentence ends).
- Use the animation principles: anticipation before big moves, overshoot and settle on arrivals, squash on impacts, follow-through on stops.

The review skill checks preview frames and the storyboard against these rules and lists any violations before the scene checkpoint.

## 5. Character import

- **`asset_import({ path, name, tags, heightM?, rotateY?, license, sourceUrl? })`** takes `.glb`, `.gltf` (with its side files in the same folder) and `.fbx`.
  - FBX goes through three's `FBXLoader` in the bakery and is exported as GLB.
  - Every model is normalized: pivot at the base, metres, textures of 2K at most.
  - Clip names go in `meta.animations`.
  - The path must be a file the user names. The tool reads only that file and its referenced siblings in the same folder; `..` and absolute side-file URIs are refused.
- **`meta.character`**, for any asset with bones: `{ rig: 'mixamo' | 'other', bones: n, clips: { [name]: { durationSec, strideM? } } }`.
  - `strideM` is measured for clips whose name contains walk or run: the forward travel of the feet relative to the hips over one loop, doubled.
- **Scene changes:**
  - `animation` gains `matchSpeed: true`, with a `path` on the same object. The clip time is then the distance travelled ÷ strideM × the clip duration, so feet don't slide.
  - `path.orient` makes the character face where it walks.
- **Test fixtures:** there is no Quaternius download (downloads need the owner's go-ahead). The tests use a rigged fixture made by the procedural character builder (§6) and a tiny hand-written ASCII FBX. TESTING-TOMORROW documents the manual Quaternius and Mixamo download and import.

## 6. Procedural rigged characters

- **`asset_create_character({ name, heightM = 1.75, build: slim | average | stocky, palette?: { skin, top, bottom, shoes, hair }, seed })`** builds a character in the bakery:
  - a `THREE.Skeleton` with Mixamo bone names (`mixamorig:Hips`, `Spine`, `Spine1`, `Spine2`, `Neck`, `Head`, `LeftShoulder`, `LeftArm`, `LeftForeArm`, `LeftHand`, the right-hand equivalents, `LeftUpLeg`, `LeftLeg`, `LeftFoot`, `LeftToeBase`, and the right-leg equivalents)
  - segmented-puppet meshes (rounded capsules and boxes) parented to the bones
  - one small skinned torso mesh, so the GLB carries a skin with every joint
- **Built-in clips:** `Idle`, `Walk`, `Run`, `Jump`, `Wave`. They are keyframed at 30 fps from functions that use the principles:
  - overlapping arm swing that lags the legs
  - hip bob at twice the step rate
  - anticipation crouch and landing squash in `Jump`
  - follow-through on `Wave`
  - The clips loop seamlessly. They are stored in the GLB and listed in `meta.animations`, with `meta.character` filled in.
- **`asset_retarget({ from, to, clips? })`** copies clips from one rigged asset onto another with `SkeletonUtils.retargetClip`, matching bones by name, and installs the result as a new library asset. Example: procedural clips onto an imported Mixamo character.
- The assets and scene-author skills get a "character builder" section.

## 7. Sound design

- **The SFX library** is `~/shortsmith/sfx/<id>/{sound.wav, meta.json}`:
  - meta: `id`, `name`, `tags`, `category` (impact, whoosh, pop, ui, ambience, foley), `license`, `source`, `sourceUrl?`, `durationSec`
- **Seed pack:** about ten sounds synthesized deterministically by shortsmith itself (CC0, `source: 'shortsmith'`): impacts (soft, wood, heavy), whooshes, a pop, a click, a ding and ambience beds (wind, water, room tone). They are installed when missing.
  - `sfx_import({ path, name, tags, category, license, sourceUrl? })` adds packs the user downloads, for example Kenney CC0 audio. TESTING-TOMORROW documents how.
- **Tools:** `sfx_search({ query, category? })` and `sfx_import`.
- **Scene audio:**
  - `audio.sfx[]`: `{ sound, at? | atShot?, gain = -6, offset? }`
    - `sound` is an sfx id, or a role (`impact`, `whoosh`, `ambience`) that resolves to the style's set
    - `atShot` means the start of that shot
  - `audio.ambience`: `{ sound, gain = -24 }`, looped
  - `audio.impacts`: `{ sound?, minForce = 1, gain = 0, maxCues = 24 }`. It turns baked physics contacts into cues. Volume rises with log(force) from -18 dB at minForce to 0 dB at 100× minForce. Contacts of the same pair within 0.12 s merge.
- **Mix:** SFX and ambience are summed into an effects bus. Music and the effects bus are ducked under the narration with `sidechaincompress`: music strongly (ratio 8), effects lightly (ratio 3).
- **Validation:** unknown sfx ids or shots, cue times outside the video, and `impacts` without `physics` are errors.

## 8. Motion blur and camera feel

- **Motion blur:** sub-frame accumulation. For frame i, N samples (style `post.motionBlurSamples`) are rendered at `t_k = i/fps + ((k + 0.5)/N − 0.5) · (shutter/360) / fps` and averaged in a float accumulation target. Captions and overlays are drawn once, sharp, on top. `shutter: 0` turns it off. The scene can override it with `post.shutter`.
- **Handheld:** `handheld` (0-1) on any camera shot, or the style default. A seeded smooth noise (three summed sines per axis) offsets the camera position (up to 1.5 cm × intensity) and its aim (up to 0.6° × intensity). Seeded by `shot` id, so it's deterministic.
- **Focus pulls:** `post.dof.focus` may be an object id (as now) or keys `[{ at, target, pull = 0.6 }]`. The focus distance eases (inOut) from the previous key's distance over `pull` seconds starting at `at`. Evaluated as `focusDistanceAt(scene, state, t)`.
- **Grain and vignette:** one shader pass after the output pass. Grain is seeded per frame index.

## 9. On-screen graphics

- `overlays[]` in the scene, drawn on the 2D output canvas after the 3D frame and before the captions.
- **Types:**
  - `text`: `text`, `anchor`, `size`
  - `label`: `text`, `anchor` (object), a leader line
  - `arrow`: `from` and `to` anchors, drawn on
  - `counter`: `from`, `to` (numbers), `decimals`, `prefix`, `suffix`, `anchor`, `ease`
  - `circle`: `anchor`, `radius` (as a fraction of width), drawn on
- **Shared fields:** `start`, `end`, `enter` (`pop`, `fade`, `slide`, `draw`, `type`), `exit` (`fade`, `pop`, `none`) and `color?`. Without `color`, the style's `graphics` colours apply.
- **Anchors:** `{ object, offset?: Vec3 }`, projected through the current camera, or `{ screen: [x, y] }` in fractions of the frame.
- **Enter and exit** use the principles: pop is `backOut` with overshoot, exit has a small anticipation.
- **Code split:** timing and progress maths live in `src/runtime/overlays.ts` (pure, unit-tested). Drawing lives in `render-page/overlays.ts`.

## 10. Draft renders

- `render_video({ id, draft: true })` renders `out/draft.mp4` at half resolution, 15 fps, with no motion blur and the same audio.
- It needs only a validated scene (the scene step is draft or approved). It never touches `final.mp4` or the render step state.
- `make-short` offers a draft before the final render, as a pacing check.

## Showcase

`C:\Users\JZJ\shortsmith\showcase\` holds one short clip per feature: 1080×1920, each under 15 s. Its `README.md` says what to look for and which features aren't shown. `scripts/showcase.ts` builds them from scenes in `scripts/showcase/`.
