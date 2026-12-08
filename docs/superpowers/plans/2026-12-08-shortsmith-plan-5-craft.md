# shortsmith craft Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Physics, animation principles, style presets, characters (imported and procedural), sound design, motion blur and camera feel, on-screen graphics and draft renders, so shortsmith videos feel hand-animated.

**Architecture:**

- Pure maths goes in `src/runtime/*` and is unit-tested in Node: easing, motions, focus, handheld, overlays timing, and audio cue planning.
- Physics bakes in Node with Rapier into `physics.json`. The render page reads the baked tracks through `EvaluateContext`.
- The bakery page (`render-page/bake.ts`) builds characters, imports FBX and retargets clips.
- The render page draws motion blur (accumulation), grain and vignette, and overlays.
- ffmpeg mixes the SFX bus.

**Tech Stack:** TypeScript on Node 26, zod 4, three 0.187, @dimforge/rapier3d-compat 0.21, Playwright Chromium, ffmpeg-static, vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-shortsmith-craft-addendum.md`, plus the base design `docs/superpowers/specs/2026-12-08-shortsmith-design.md`.

## Global Constraints

- No paid API calls. No downloads beyond Poly Haven and Hugging Face models.
- Deterministic: no `Math.random`/`Date.now` in anything that shapes frames or audio; seeds come from the scene.
- Every new scene field is optional. With no `style.json`, scenes render exactly as before: the existing render and validate tests stay green.
- Commits are local on `feat/craft`, and each one ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Tests run with `npx vitest run <file>`. The full suite (`npx vitest run`) is green at the end of every task.
- Showcase clips (1080×1920, under 15 s) go to `C:\Users\JZJ\shortsmith\showcase\` as each feature lands, and `README.md` is updated each time.

## Review Focus

1. A scene with `physics` whose object has no asset stats and an `auto` collider must give a validation error, not a NaN-sized collider.
2. A body that never collides (it falls forever) must be reported in `fellOut`, and its track stays finite (clamped at killY).
3. Motion blur over a camera cut: sub-samples must never straddle two shots. Samples are clamped to the shot that is active at the frame time.
4. Style inheritance must not overwrite values the author set explicitly, including falsy ones (`bloom: 0`, `shutter: 0`).
5. An `asset_import` path whose glTF side files use `../` or absolute URIs is refused. The tool reads nothing outside the model's folder.

---

### Task 1: Easing and animation principles

**Files:** Modify `src/scene/schema.ts`, `src/runtime/ease.ts`, `src/runtime/evaluate.ts`. Test: `test/runtime/principles.test.ts`.

**Interfaces (produced):**

- `Ease` adds `backIn | backOut | backInOut | elasticOut | bounceOut | spring`.
- `ease(kind, x)` returns the curve; back and spring may exceed [0,1].
- `shaped(kind, x, { anticipation?, overshoot? })` returns u, which may be < 0 or > 1.
- `MotionSchema`:
  - `path` adds `anticipation?`, `overshoot?`, `orient?: boolean`, `followThrough?: number`.
  - `scale` adds `anticipation?` and `overshoot?`.
  - New `wobble { amplitude, frequency, axis: 'x'|'y'|'z'|'all', start = 0, end?, decay = 0, seed = 1 }`.
  - New `squash { at, amount, duration = 0.35 }`.
- `ObjectFrame` is unchanged in shape.

**Steps:**

- [ ] Write the tests:
  - `ease('backOut', 0.5) > 1`
  - `ease('spring', 1)` is ≈ 1 (±0.01)
  - every ease returns 0 at 0 and 1 at 1
  - `shaped('inOut', 0.1, { anticipation: 0.2 }) < 0`
  - `shaped('inOut', 0.85, { overshoot: 0.2 }) > 1`, and it is ≈ 1 at x = 1
  - `path` with `orient` faces along +X when moving +X (the quaternion maps -Z to +X)
  - `followThrough` makes the rotation non-identity 0.2 s after `to` and ≈ identity 2 s after
  - `wobble` is deterministic (same seed, same frame) and decays to 0
  - `squash` at its peak has scale.y < 1 and scale.x > 1, with x·y·z ≈ 1
- [ ] Run them; they fail.
- [ ] Implement:
  - Spring: `1 − e^(−ζωx)·(cos(ω_d x) + (ζω/ω_d)·sin(ω_d x))` with ω = 2π·2.2 and ζ = 0.35, rescaled so x = 1 maps to 1.
  - Path extrapolation beyond [0,1] runs along the end tangents.
- [ ] Run the tests and the full suite. Commit.
- [ ] Showcase `03-animation-principles.mp4`: the same ball-moves-and-lands scene, top half plain `inOut`, bottom half with anticipation, overshoot, squash and follow-through. The two 1080×960 renders are vstacked and labelled with drawtext.

### Task 2: Physics bake (Rapier)

**Files:**

- Create `src/physics/schema.ts` (part of the scene schema), `src/physics/bake.ts` and `src/physics/store.ts`.
- Modify `src/scene/schema.ts`, `src/scene/validate.ts`, `src/runtime/evaluate.ts`, `src/render/browser.ts` and `render-page/main.ts`.
- Modify `src/tools/scene.ts` to return the summary.
- Test: `test/physics/bake.test.ts`.

**Interfaces:**

- `PhysicsSchema`, as in addendum §1.
- `bakePhysics(scene: Scene, sizes: Record<string, Vec3>): Promise<PhysicsBake>`, where `PhysicsBake = { version: 1, fps, frames, tracks: Record<id, { p: number[]; q: number[] }>, contacts: { t, a, b, force }[], fellOut: { object, t }[] }` (flat arrays of 3 and 4 floats per frame).
- `ensurePhysics(projectId, scene): Promise<PhysicsBake | null>` writes and reads `physics.json` with `sceneHash`.
- `EvaluateContext.physics?: PhysicsBake`.
- `validateScene` returns `{ ok, errors, warnings, physics?: { bodies, contacts, fellOut } }`.

**Steps:**

- [ ] Write the tests:
  - A box dropped from 2 m lands and rests at y ≈ 0 (±0.02) by 2 s.
  - The bake is deterministic: two bakes are byte-identical.
  - With `restitution: 0.8` the box bounces (its y rises again after the first contact).
  - A contact is recorded near t ≈ 0.64 s (free fall from 2 m) with force > 0.
  - A kinematic box with a path pushes a dynamic box (the dynamic box's x increases).
  - `ground: null` gives fellOut for a body that drops below killY.
  - Validation error: a path plus a dynamic body on the same object.
  - Validation error: an `auto` collider on an object without stats.
  - `evaluateScene` uses the track's position.
- [ ] Run them; they fail. Implement, run, then run the full suite. Commit.
- [ ] Showcase `02-physics-drop.mp4`: blocks and a ball dropped onto the ground, bouncing and tumbling, about 6 s.

### Task 3: Style presets, grain and vignette, caption style

**Files:**

- Create `src/style/schema.ts`, `src/style/store.ts` and `styles/*.json` (5 built-ins).
- Create `src/tools/style.ts`.
- Modify `src/scene/schema.ts`: add `post.grain`, `vignette`, `shutter` and `motionBlurSamples`; `captions` gains `color`, `highlight`, `stroke`, `placement` and `size`; camera shots gain `handheld`.
- Modify `src/scene/validate.ts` (merge and warnings), `src/project/inputs.ts` (scene inputs plus `style.json`), `render-page/main.ts`, `render-page/captions.ts` and `src/server.ts`.
- Test: `test/style/style.test.ts`.

**Interfaces:**

- `StyleSchema`
- `listStyles()`
- `readStyle(name)`
- `saveStyle(name, style)`
- `ensureBuiltinStyles()`
- `applyStyle(rawScene, style): { scene: unknown; warnings: ValidationError[] }`
- Tools: `style_list`, `style_save`, `project_set_style`.

**Steps:**

- [ ] Write the tests:
  - The `natural` style leaves a scene's parsed output deep-equal to today's.
  - `warm-film` fills exposure, toneMapping and grain where the scene leaves them out, but keeps an explicit `bloom: 0`.
  - fov 90 under a style with max 60 gives a warning and stays ok.
  - `project_set_style` writes `style.json`, and the scene step's inputs include it, so changing the style marks an approved scene stale.
  - A user-edited `natural.json` is not overwritten by `ensureBuiltinStyles`.
- [ ] Implement, run, run the full suite. Commit.
- [ ] Showcase `04-style-presets.mp4`: one duck scene in `natural` and `neon-night`, one after the other, each 6 s, labelled.

### Task 4: Motion blur, handheld, focus pulls

**Files:**

- Create `src/runtime/camera-feel.ts`: `handheldOffset(seedKey, t, intensity)` and `focusDistanceAt(scene, state, t, ctx)`.
- Modify `src/scene/schema.ts` (`dof.focus` union), `src/runtime/evaluate.ts` (apply handheld) and `render-page/main.ts`: accumulation, with samples clamped to the active shot.
- Test: `test/runtime/camera-feel.test.ts`, plus a browser test in `test/render/video.test.ts`.

**Steps:**

- [ ] Write the tests:
  - `handheldOffset` is deterministic, bounded (|pos| ≤ 0.015·i, angle ≤ 0.6°·i) and 0 at intensity 0.
  - A focus key pull interpolates from duck to rock between at and at + pull.
  - Sample times for motion blur stay inside the active shot.
  - Browser: a fast-moving object rendered with shutter 180 has more distinct colours along its motion streak than with shutter 0 (a blur exists). With shutter 0 the frame equals the old single-sample frame.
- [ ] Implement, run, run the full suite. Commit.
- [ ] Showcase `08-motion-blur-focus.mp4`: top without blur or pull, bottom with blur, a focus pull from the near object to the far one, and handheld.

### Task 5: On-screen graphics

**Files:** Create `src/runtime/overlays.ts` (pure) and `render-page/overlays.ts` (drawing). Modify `src/scene/schema.ts`, `src/scene/validate.ts` and `render-page/main.ts`. Test: `test/runtime/overlays.test.ts`.

**Interfaces:** `overlayState(o, t): { visible, enter: number, exit: number, scale, alpha, drawn: number (0-1), text: string }`.

**Steps:**

- [ ] Write the tests:
  - A pop enter overshoots (scale > 1 during the enter).
  - The counter shows `from` at start and `to` at end, honours its decimals, prefix and suffix, and is eased.
  - `type` enter reveals characters progressively.
  - Arrow and circle `drawn` go 0 → 1.
  - Validation: an unknown anchor object and an end before start are errors.
- [ ] Implement, run, run the full suite. Commit.
- [ ] Showcase `09-onscreen-graphics.mp4`: a callout label on the duck, an arrow, a counter 0→1992 and a highlight circle.

### Task 6: Procedural rigged characters, matchSpeed

**Files:**

- Create `render-page/character.ts`: the bone table, the puppet build and the clip generators, imported by `bake.ts`.
- Modify `render-page/bake.ts` (`character()` and `measureClips()`), `src/assets/bakery.ts`, `src/assets/importer.ts` (`importCharacter`), `src/library/read.ts` (`meta.character`), `src/tools/assets.ts` (`asset_create_character`), `src/runtime/evaluate.ts` (matchSpeed) and `src/scene/schema.ts`.
- Test: `test/assets/character.test.ts`.

**Steps:**

- [ ] Write the tests:
  - The created asset has the clips Idle, Walk, Run, Jump and Wave.
  - Its GLB has a skin, and its joint names include `mixamorig:Hips` and `mixamorig:LeftUpLeg`.
  - `meta.character.clips.Walk.strideM` and `.Run.strideM` are > 0, with run > walk.
  - The height is ≈ heightM.
  - `matchSpeed`: clipTime = distance / strideM × duration, and it loops.
  - The build is deterministic for the same seed (the same GLB hash).
- [ ] Implement, run, run the full suite. Commit.
- [ ] Showcase `06-procedural-runner.mp4`: the character runs along a path with orient and matchSpeed, then waves; the camera follows.

### Task 7: Import (glb, gltf, fbx) and retargeting

**Files:**

- Create `test/fixtures/fbx/cube.fbx` (ASCII FBX 7.4, hand-written) and `src/assets/import-file.ts` (path safety, side files).
- Modify `render-page/bake.ts` (FBX parse, `retarget()`), `src/assets/bakery.ts` and `src/tools/assets.ts` (`asset_import`, `asset_retarget`).
- Test: `test/assets/import.test.ts`.

**Steps:**

- [ ] Write the tests:
  - Importing the box GLB fixture gives a library asset.
  - The FBX cube imports to a GLB with height ≈ its size.
  - A `.gltf` whose buffer URI is `../x.bin` is refused.
  - An unsupported extension is refused.
  - Retargeting Walk from a procedural character onto a second procedural character (another build) gives a new asset with a Walk clip.
- [ ] Implement, run, run the full suite. Commit.
- [ ] No showcase `05` unless a free model is available. The README says so.

### Task 8: Sound design

**Files:**

- Create `src/sfx/synth.ts` (deterministic DSP, WAV writer), `src/sfx/library.ts` (seed, search, import), `src/sfx/cues.ts` (`planCues(scene, physics, style)`) and `src/tools/sfx.ts`.
- Modify `src/scene/schema.ts`, `src/scene/validate.ts`, `src/render/encode.ts` (the effects bus) and `src/render/video.ts`.
- Test: `test/sfx/sfx.test.ts`, plus encode tests.

**Interfaces:**

- `synthesize(kind, seed): Float32Array` (48 kHz)
- `ensureSeedSfx()`
- `searchSfx(q)`
- `importSfx(input)`
- `planCues(scene, physics, style): { file, at, gainDb }[]`
- `audioFilterGraph(plan)` gains `effects: { gainDb, delaySec, loop?: boolean }[]`

**Steps:**

- [ ] Write the tests:
  - Synthesis is deterministic and peaks below 0 dBFS.
  - The seed library installs and is found by `searchSfx('impact')`.
  - `planCues` maps contacts to gains, merges near contacts and caps them at maxCues.
  - `atShot` resolves to the shot start.
  - A role resolves through the style.
  - The filter graph contains the adelay values and a sidechain for the effects bus.
  - The encode test: the rendered audio has energy at a cue time and none in silence.
- [ ] Implement, run, run the full suite. Commit.
- [ ] Showcase `07-sound-design.mp4`: a physics drop with automatic impact sounds, a whoosh on a cut and a wind ambience.

### Task 9: Draft renders

**Files:** Modify `src/render/video.ts` (`renderVideo(id, onProgress, { draft })`), `src/render/browser.ts` (`openRenderer(..., { scale, fps, shutter0 })`) and `src/tools/render.ts`. Test: `test/render/video.test.ts`.

**Steps:**

- [ ] Write the test: a draft render produces `out/draft.mp4` at 540×960 and 15 fps, `final.mp4` does not exist, and the render step state is untouched.
- [ ] Implement, run, run the full suite. Commit.
- [ ] Showcase `10-draft-vs-final.mp4`: the draft (upscaled) and the final side by side.

### Task 10: Skills

**Files:** Modify `plugin/skills/*/SKILL.md` and `test/plugin/package.test.ts`.

The content: craft rules (storyboard, scene-author, review), the style step, physics, motions, overlays, sfx, the character builder and import, the draft render offer.

**Steps:**

- [ ] Write the test: the skill files mention every new tool name, and every tool the server registers is mentioned in some skill.
- [ ] Update the skills, run the test, commit.

### Task 11: Craft e2e, review, docs

**Steps:**

- [ ] Write `scripts/e2e-craft.ts`. It drives the real server through every step with the Kokoro voice, and produces:
  - a physics drop with automatic impact SFX
  - the procedural running character with matchSpeed
  - a text callout
  - motion blur
  - a focus pull
  - a draft render
- [ ] Copy the MP4 to the scratchpad as `shortsmith-e2e-craft.mp4` and to the showcase as `11-full-craft-short.mp4`, with the previews and the contact sheet.
- [ ] Run the final whole-branch review, fix the important findings and update TESTING-TOMORROW. Report.
