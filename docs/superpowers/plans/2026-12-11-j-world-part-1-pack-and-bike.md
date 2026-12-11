# J's world part 1: the pack installer and a bike that moves — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Install the person's Sketchfab downloads as named canon assets through tested Blender prep recipes, and make the naked bike roll, steer, lean and dive in a scene.

**Architecture:** A manifest (`world/world.json`) pins each slot to a downloaded file by its Sketchfab source link and SHA-256. `world_install` finds the files in an inbox folder, checks hash and licence, runs a per-kind Blender recipe (prep only) driven by a per-model map file, and installs a GLB plus a `rig.json` into the library as a canon asset. A new scene object field `bike` turns a path plus a speed curve into wheel spin, steering, lean, fork dive and squat, computed by a pure function shared by the server (lint) and the render page.

**Tech Stack:** TypeScript (Node 22 type stripping), zod 4, three.js 0.187, Vitest, headless Blender (`bpy` in tests), MCP SDK.

**Spec:** `docs/superpowers/specs/2026-12-11-j-world-design.md` (sections 1, 2, 3, 9; build order steps 1 and 2).

## Global Constraints

- Branch `claude/project-thread-knzm7g` only; never merged into main.
- Licences: only `CC-BY-4.0` and `CC0-1.0` install; anything else is refused with the licence named.
- Recipes never add geometry: they import, select, separate (by loose parts only), move origins, scale, rotate, delete logo meshes, edit materials/textures, export.
- Bike axes after prep: forward −Z (matches the scene's `orient` convention), up +Y, ground at y = 0, origin under the midpoint of the two tyre contact patches.
- Real sizes: naked bike wheelbase 1.43 m (MT-09 class). The Suzuki and Stark Varg values are looked up from the makers' spec sheets when their maps are written (part 2); the map file holds the value and its source link.
- Texture cap 2048 px on the long side; GLB triangle count reported, never decimated in this part.
- Office PC inbox: `C:\Users\JZJ\shortsmith\library\ASSET-MAIN` (the person's folder); `world_install` takes the inbox path as a parameter, default `<workspace>/world-inbox`.
- Token budget: no video renders; GPU tests render single frames; one or two stills of the real bike at the end.

## Review Focus

1. A downloaded file renamed by the browser (`garage (1).glb`) must still be found: match by the `asset.extras.source` link inside the GLB, not the file name.
2. A Sketchfab "Original format" download (folder with `source/*.glb` and `textures/`, no credit data) must be refused with a plain message to download the glTF version, not crash.
3. A model updated by its author after we pinned it (hash differs) is refused with "this file differs from the one the recipe was tested on", never installed silently.
4. A bike path with a corner tighter than the bike can take at its speed: lean is clamped to the map's `maxLeanDeg` and the motion lint warns, the renderer never flips the bike.
5. Speed 0 (bike parked or stopped at a light): no NaN from curvature or lean; the bike stands upright on its tyres (kickstand pose is part 2).

---

### Task 1: Manifest and map schemas

**Files:**
- Create: `src/world/manifest.ts`, `world/world.json`
- Test: `test/world/manifest.test.ts`

**Interfaces:**
- Produces: `WorldManifestSchema`, `WorldSlotSchema`, `BikeMapSchema`, `type WorldSlot`, `type BikeMap`, `loadManifest(): WorldManifest` (reads `world/world.json` next to the package root), `loadMap(slot: WorldSlot): BikeMap`.
- Slot fields: `id` (e.g. `bike-naked`), `kind` (`bike | engine | set | prop | gear | place`), `source` (Sketchfab URL, the match key), `title`, `author`, `license` (`CC-BY-4.0 | CC0-1.0`), `sha256`, `map` (relative path, required for `bike`), `recipe` (`bike | static`).
- BikeMap fields: `wheelbaseM`, `maxLeanDeg` (default 50), `forward` (the model's forward axis before prep, e.g. `+X`), `up`, `parts` (record of group name → array of node-name regex strings) with required groups `wheelFront`, `wheelRear`, `steer`, `forkSlider`, `swingarm`; optional `leverBrake`, `leverClutch`, `kickstand`, `chain`; `logos` (node regexes to delete); `points` (seat, gripLeft, gripRight, pegLeft, pegRight as node regexes whose bounding-box centre is used).

- [ ] **Step 1: Write the failing tests**
  - `manifest parses world.json` — every slot validates; ids unique.
  - `refuses a NonCommercial licence` — `WorldSlotSchema.safeParse({...slot, license: 'CC-BY-NC-SA-4.0'})` fails with a message containing `NonCommercial` (custom zod message: `only CC-BY-4.0 or CC0-1.0 can go on a monetised channel`).
  - `bike slot needs a map` — a `kind: 'bike'` slot without `map` fails.
  - `map requires the five moving groups` — dropping `swingarm` fails, message names it.
- [ ] **Step 2: Run** `npx vitest run test/world/manifest.test.ts` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the schemas and `world/world.json` with the slots the person downloaded: `bike-naked`, `engine-triple`, `bike-supermoto`, `bike-racing` (Suzuki GSX-R 750 for now), `garage`, `prop-paddock-stand`, `prop-tool-cart`, `gear-boots`, `place-mountain-road`, `place-dirt-trail`. Fill `sha256` from the person's files: run `sha256sum` on the office PC inbox (read-only) and paste. `sports_bike.glb` and the Alpinestars helmet are not slots.
- [ ] **Step 4: Run** the test — Expected: PASS.
- [ ] **Step 5: Commit** `feat(world): manifest and bike map schemas`.

### Task 2: Inbox scan (find, hash, licence)

**Files:**
- Create: `src/world/inbox.ts`, `test/helpers/glb.ts` (writes a minimal GLB with given `asset.extras` and named box nodes)
- Test: `test/world/inbox.test.ts`

**Interfaces:**
- Consumes: `loadManifest`, `WorldSlot`.
- Produces: `readGlbJson(file: string): Promise<GltfJson>` (header + JSON chunk only, never the whole binary into a string), `scanInbox(dir: string, manifest: WorldManifest): Promise<SlotStatus[]>` where `SlotStatus = { slot: string; state: 'ready' | 'missing' | 'changed' | 'no-credit' | 'wrong-licence'; file?: string; message: string }`.

- [ ] **Step 1: Failing tests** (each builds files with `test/helpers/glb.ts` in a temp dir and a two-slot manifest):
  - `finds a renamed file by its Sketchfab link` — file `garage (1).glb` with extras.source = slot.source → `ready`.
  - `reports changed when the hash differs` → `changed`, message contains `differs from the one the recipe was tested on`.
  - `refuses an original-format folder` — `x/source/model.glb` with no extras → that slot is `missing` and a separate entry for the file has state `no-credit`, message contains `download the glTF version`.
  - `reports wrong-licence` when extras.license is `CC-BY-NC-4.0` even if the source matches.
  - `missing when absent`.
- [ ] **Step 2: Run** `npx vitest run test/world/inbox.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** Walk the inbox two levels deep for `*.glb`; hash with a streamed `createHash('sha256')`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(world): find downloads by Sketchfab link, check hash and licence`.

### Task 3: The bike prep recipe (Blender)

**Files:**
- Create: `blender/recipes/bike.py`, `src/world/recipe.ts`, `world/maps/bike-naked.json`, `test/fixtures/world/toy-bike.glb` (built once by a script in `scripts/make-toy-bike.py` run under bpy: two torus wheels, a box frame, a fork cylinder pair, a swingarm box, a "logo" plane, all named, forward +X, 2× scale)
- Test: `test/world/recipe.test.ts` (skips unless `SHORTSMITH_TEST_BLENDER` is set, like `test/assets/blender.test.ts`)

**Interfaces:**
- Consumes: `BikeMap`, `findBlender()` from `src/assets/blender.ts`.
- Produces: `runRecipe(kind: 'bike' | 'static', input: string, map: BikeMap | null, outDir: string, deps?: { exe?: string; timeoutMs?: number }): Promise<{ glb: string; rig: BikeRig | null; triangles: number }>`; `BikeRigSchema` in `src/world/rig.ts`: `{ wheelbaseM, wheelRadiusFront, wheelRadiusRear, axleFront: Vec3, axleRear: Vec3, steerAxis: { origin: Vec3, dir: Vec3 }, swingarmPivot: Vec3, forkTravelM: 0.12, points: { seat, gripLeft, gripRight, pegLeft, pegRight }, groups: string[], maxLeanDeg }`.
- Exported GLB contains one empty per group named `grp_<group>` whose origin is its pivot (wheel: axle centre; steer: on the steering axis at the top clamp; forkSlider: lower fork; swingarm: pivot), with the mapped meshes parented under it.

- [ ] **Step 1: Failing tests** on the toy bike: wheelbase after prep = 1.43 ± 0.005 m; forward is −Z (front axle z < rear axle z); lowest vertex y = 0 ± 0.002; `grp_wheelFront` origin equals the front torus centre ± 1 mm; the logo node is gone; triangle count before = after minus the logo's triangles (no geometry added); `rig.json` validates with `BikeRigSchema`.
- [ ] **Step 2: Run** with `SHORTSMITH_TEST_BLENDER` pointing at the `bpy` shim (`pip install bpy` into a venv; shim script calls `python -c "import bpy..."` the same way the existing Blender test does) — Expected: FAIL.
- [ ] **Step 3: Implement** `bike.py` (args after `--`: input, map json, out dir): import glTF; apply all transforms; for each group select nodes whose names match any regex; when a match is a mesh shared with unmatched geometry, `separate(type='LOOSE')` and keep pieces whose bounds sit inside the group's matched bounds; set pivots (wheel: centre of the wheel group's bounding box; steer axis: line through the top-clamp and bottom-clamp centres from `parts.steer`); delete `logos`; rotate so `map.forward` becomes −Z; scale so the axle distance equals `wheelbaseM`; translate so the contact midpoint is at the origin and the tyres touch y = 0; cap textures with `image.scale`; export GLB (`export_yup=True`) and write `rig.json`.
- [ ] **Step 4: Write `world/maps/bike-naked.json`** from the real model's node names (read on the office PC with `readGlbJson`; names such as `front rim`, `front tire surface`, `front axle`, `fork_tube*`, `lower clamps`, `handlebars`, `front calipers`, `kickstand`, `outer link surface|*` / `inner link surface|*` for the chain). Rear wheel, swingarm and shock names are read the same way.
- [ ] **Step 5: Run** — Expected: PASS.
- [ ] **Step 6: Commit** `feat(world): Blender bike prep recipe with pivots and rig file`.

### Task 4: `world_install` and `world_status` tools

**Files:**
- Create: `src/world/install.ts`, `src/tools/world.ts`; Modify: `src/server.ts` (register), `src/library/read.ts` (meta field `canon`)
- Test: `test/world/install.test.ts`, `test/tools/world.test.ts`

**Interfaces:**
- Consumes: `scanInbox`, `runRecipe`, `installAsset`, `listAssets`.
- Produces: meta field `canon: { slot: string; sourceSha: string; recipe: string; recipeVersion: string; credit: { title, author, source, license } }`; `RECIPE_VERSION: Record<'bike'|'static', string>`; `installWorld(inbox: string, opts: { only?: string[]; runner?: typeof runRecipe }): Promise<InstallReport>`; `worldStatus(inbox?: string): Promise<{ slot, state: 'installed' | 'out-of-date' | 'ready' | 'missing' | 'changed' | ..., assetId? }[]>`; `findCanon(slot: string): Promise<AssetMeta | null>`.
- Asset id is the slot id (`bike-naked`); reinstall replaces it only when `recipeVersion` or `sourceSha` changed.

- [ ] **Step 1: Failing tests** (recipe runner injected as a fake that copies the input and writes a fixed rig): installs a ready slot as asset id `bike-naked` with `canon.slot`; second run is a no-op; bumping `RECIPE_VERSION.bike` makes `worldStatus` say `out-of-date` and reinstall; a `changed` slot is not installed and the report says why; `source` on meta is `'user'`, `look` is `'photoreal'`, `license` is the slot licence.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement**; the tools return the report as text for Codex: per slot one line, plus "Next: put these files in <inbox>" for missing ones with their Sketchfab links.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(world): world_install and world_status tools`.

### Task 5: Bike motion (pure function)

**Files:**
- Create: `src/world/bike-motion.ts`; Modify: `src/scene/schema.ts` (object field `bike`)
- Test: `test/world/bike-motion.test.ts`

**Interfaces:**
- Consumes: `BikeRig`.
- Produces: schema `bike: { path: Vec3[] (≥2, on the ground), speed: { t: number; kmh: number }[] (≥1, t ascending), maxLeanDeg?: number }`; `bikeState(rig: BikeRig, bike: SceneObject['bike'], t: number): BikeState` with `{ position: Vec3; heading: number (rad); lean: number (rad, + = right); steer: number (rad); wheelFront: number; wheelRear: number (rad, accumulated); forkCompression: number (m, 0..forkTravelM); pitch: number (rad) }`.
- Rules: distance = ∫ speed dt (speed linear between keys, constant after the last); position and heading from a Catmull-Rom path by arc length; curvature κ from the path; lean = atan(v²κ/g) clamped to maxLeanDeg, eased over 0.3 s; steer = atan(wheelbase·κ) (sign follows the turn); wheel angle = distance / radius; decel a < 0 → fork compression = clamp(−a/g · 0.09 m, 0, forkTravelM) and pitch nose-down by atan(compression / wheelbase); accel → rear squat pitch nose-up by half that rule.

- [ ] **Step 1: Failing tests:** wheel turns distance/radius (1 m at r 0.3 → 3.333 rad ± 1e-6); straight path → lean 0, steer 0; circle radius 20 m at 36 km/h → lean = atan(100/(20·9.81)) ± 0.5°; at 150 km/h on that circle lean clamps to maxLeanDeg; braking 36→0 km/h in 2 s → forkCompression > 0 and ≤ forkTravelM; speed 0 → no NaN anywhere, lean 0; Review Focus 4 and 5 covered here.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(world): bike motion from path and speed`.

### Task 6: The bike in the render page and the lint

**Files:**
- Create: `render-page/bike.ts`; Modify: `render-page/main.ts` (apply per frame), `src/render/browser.ts` (pass `rig.json` of canon bikes), `src/scene/motion-lint.ts` (warnings)
- Test: `test/render/bike.test.ts` (@gpu, single frames), `test/scene/motion-lint.test.ts` (add cases)

**Interfaces:**
- Consumes: `bikeState`, `BikeRig`, `grp_*` nodes from Task 3.
- Produces: per frame the object root gets position, heading and lean (rotation about the contact line: roll applied around the ground point, not the origin), `grp_steer` rotates about `steerAxis`, `grp_wheel*` about their axles, `grp_forkSlider` slides along the steer axis by compression, the whole bike pitches by `pitch`.
- Lint warnings: `lean clamped at <n>° on <object> at <t>s: slow down or widen the corner`; `speed change on <object> at <t>s is faster than a motorbike can brake (> 1.1 g)` or accelerate (> 0.8 g).

- [ ] **Step 1: Failing tests:** render frame at t = 1 of the toy bike (installed through Task 4 with the real recipe when Blender is available, else from the committed toy fixture plus a fixed rig) on a straight path: the `grp_wheelFront` world rotation differs from t = 0 by distance/radius; on a curve the root's roll is non-zero and the tyre contact stays at y = 0 ± 0.01 (measure the lowest world-space vertex); lint cases for both warnings.
- [ ] **Step 2: Run** with `SHORTSMITH_ALLOW_SOFTWARE=1` — Expected: FAIL.
- [ ] **Step 3: Implement;** `npm run build:page`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(world): bikes roll, steer, lean and dive in the renderer`.

### Task 7: Credits, skill note, real-bike check

**Files:**
- Modify: `src/tools/render.ts` (final render writes `credits.txt`), `plugin/skills/scene-author/SKILL.md` and `plugin/skills/assets/SKILL.md` (canon assets by slot; `bike` field; never another bike or rider in a J episode — the refusal itself is part 3)
- Test: `test/tools/credits.test.ts`

- [ ] **Step 1: Failing test:** a scene using `bike-naked` and `garage` → final render folder has `credits.txt` listing both titles, authors, links and `CC BY 4.0`, one block each, nothing for non-canon assets.
- [ ] **Step 2: Run** — Expected: FAIL. **Step 3: Implement. Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Real check (person's say-so):** stage `three_cylinder_naked_street_bike.glb` from the office PC, run the real recipe under `bpy`, render two stills (side view parked; three-quarter view leaned in a corner at 50 km/h), measure wheelbase and contact, show the person.
- [ ] **Step 6: Full suite once**, commit `feat(world): credits for canon assets; skills`, push.
