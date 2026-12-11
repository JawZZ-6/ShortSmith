# J's world part 2: J on the bike — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Install J (a Microsoft Rocketbox man in a dark riding suit, the Alpinestars helmet repainted, riding boots) as a canon character whose riding poses are fitted by IK to every installed bike, and let a scene put him on a bike with the existing `attach` + `animation` fields.

**Architecture:** A new slot kind `rider` (`j`) pins Rocketbox files at a GitHub commit by SHA-256; the plugin downloads them itself into `<workspace>/world-cache/rocketbox/`. Gear slots (`gear-helmet`, `gear-boots`) come from the inbox like other downloads but install only as part of J. A Blender recipe `rider.py` builds J: height, suit tint, gear on bones, on-foot clips from Rocketbox, and per-bike riding clips solved by IK onto each bike's `rig.json` points, baked so J's origin sits at the bike's origin. A scene rides J by attaching him to the bike object (no node, no offset) and playing `ride-<bike slot>-<pose>`; validation and lint guard the combination.

**Tech Stack:** TypeScript (Node 22 type stripping), zod 4, three.js 0.187, Vitest, headless Blender (`bpy` 5.3.1 in tests; FBX import/export), MCP SDK.

**Spec:** `docs/superpowers/specs/2026-12-11-j-world-design.md` §4 (updated 2026-12-11: no guards, Alpinestars helmet, fitted riding poses), §1, §9; build order step 3.

## Global Constraints

- Branch `claude/project-thread-knzm7g` only; never merged into main.
- Licences: `CC-BY-4.0`, `CC0-1.0`, and `MIT` (Rocketbox only, kind `rider`).
- Recipes never add geometry. They may delete faces hidden under gear (head under the helmet, feet inside the boots), mirror a duplicate of the boot for the other foot (a copy, not new modelling), edit images and materials.
- Rocketbox pin: repo `microsoft/Microsoft-Rocketbox`, commit `0943055db6ec570bcef9f2c8b41c9e5467c808f9`, avatar `Male_Adult_07` (dark jacket, jeans). Files and SHA-256:
  - `Assets/Avatars/Adults/Male_Adult_07/Export/Male_Adult_07.fbx` acad3095ae886a583ec5f30878123b933f2cd5f24030c4bcddc000113a75c0cb
  - `.../Textures/m013_body_color.tga` 60aa05b5c4bca75696619faba64e9601eb8ad13911b0ae5c541ef420a830f268
  - `.../Textures/m013_body_normal.tga` 546063ddc69ae30707f241df15986220d03458508266df41c87df30e1831b8a5
  - `.../Textures/m013_head_color.tga` a3db4a4013f39b2e38f307588b5353398e08b6fa017f5e2554287be19f454789
  - `.../Textures/m013_head_normal.tga` 6ad892bd8b044b53a0ab94cdb11a0afcfdacacba08003e7425c185347ea7dd2a
  - `Assets/Animations/all_animations_max_motextr_static/m_idle_neutral_01.max.fbx` 818cc185af21390575f7fbfdeb3012ba2ce5969fbcb220ea725a2617b339a6e2
  - `Assets/Animations/all_animations_max_motextr_xy/m_walk_neutral_01.max.fbx` e6805ae6b6b49fe10f06c1b17b14ddde90d09b9fea689ac34793df252f44dcd0
  - `Assets/Animations/all_animations_max_motextr_static/m_crouch_idle.max.fbx` d3704294853eda39d566cb31b0e6a6c50bd3cc3c1bda9102c1156c1537c12eeb
  - Download URL: `https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/<commit>/<path>`.
- J: height 1.78 m (top of head, before the helmet). Suit: body texture desaturated and darkened (hands become gloves). Helmet: base colour replaced by J's solid colour `#1f3a5f`; visor glass dark (`#0b0d10`, roughness 0.05).
- Helmet slot: `alpinestars_supertech_r10.glb`, Gratisphile, CC-BY-4.0, source `https://sketchfab.com/3d-models/alpinestars-supertech-r10-127805164dc54cf0bccd8cbf234951e3`, SHA-256 889c801f65b81d2886dc8948ac2506b259e1f614757fabb9569b130809708909.
- Rider offsets (single source: `src/world/rider.ts`, passed to the recipe in its input JSON): wrist = grip + (0, 0.03, 0.06); ankle = peg + (0, 0.08, 0.06); pelvis = seat + (0, 0.10, 0.06). Axes glTF (bike forward −Z, so +Z is towards the rider's back).
- Token budget: no video renders; 2 stills of the real J at the end.

## Review Focus

1. A bike installed after J: `world_status` shows `j` out of date (its riding clips miss that bike) and `world_install` rebuilds it; J never silently lacks a bike's clip.
2. A scene that rides J on a bike with another bike's clip (`ride-bike-racing-*` on the naked bike), or with an offset/node on the hold: refused with a message naming the right clip.
3. A Rocketbox download that fails half-way or differs from the pin: refused with the file named, never cached as good; a good cached file is not downloaded again.
4. Helmet or boots missing from the inbox: `world_install j` says which download is missing and installs nothing.
5. Hands off the grips when the bars turn (low-speed tight turn): the lint warns past 8° of steer instead of letting J's hands float.

---

### Task 1: Manifest kinds and the Rocketbox fetch

**Files:**
- Modify: `src/world/manifest.ts`, `world/world.json`
- Create: `src/world/rocketbox.ts`
- Test: `test/world/manifest.test.ts`, `test/world/rocketbox.test.ts`

**Interfaces:**
- Produces: slot kinds `rider` (recipe `rider`) and `gear` (recipe `gear`); rider slot fields `commit`, `files: {path, sha256}[]`, `heightM`, `gear: {helmet, boots}` (slot ids), `paint: {helmet, glass}`; licence `MIT` allowed only for kind `rider`.
- Produces: `fetchRocketbox(slot: WorldSlot, cacheDir: string, deps?: {fetch?: typeof fetch}): Promise<Record<string, string>>` (repo path → local file), throws `WorldFetchError` naming the file.
- [ ] **Step 1: Tests:** `manifest parses the j and gear slots`; `MIT only for the rider` (a `set` with MIT fails); `rocketbox: downloads each pinned file once` (fake fetch counts calls; second call 0 downloads); `rocketbox: a file that differs from the pin is refused and not kept` (message contains the path and "differs from the pinned"); `rocketbox: a failed download is refused` (fetch 404 → message names the path).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement; download to `<file>.part`, hash, rename only when it matches.
- [ ] **Step 4:** Run → PASS. **Step 5:** Commit `feat(world): rider and gear slots; pinned Rocketbox download`.

### Task 2: The rider recipe

**Files:**
- Create: `blender/recipes/rider.py` (GPL header), `src/world/rider.ts` (offsets, `RiderInput` type, `riderClipNames(bikeSlots)`), `scripts/make-toy-rider.py`, fixtures `test/fixtures/world/toy-rider.fbx`, `toy-anim-idle.fbx`, `toy-anim-walk.fbx` (root moves 1.4 m in +Y over the clip), `toy-helmet.glb`, `toy-boot.glb`
- Modify: `src/world/recipe.ts` (`RECIPE_VERSION.rider = '1'`; `runRecipe('rider', input, mapJson, outDir)`)
- Test: `test/world/rider-recipe.test.ts` (skipped without `SHORTSMITH_TEST_BLENDER`)

**Interfaces:**
- Recipe input JSON: `{ body, textures: {bodyColor?, bodyNormal?, headColor?, headNormal?}, anims: {idle, walk, crouch?}, helmet, boots, bikes: Record<slot, BikeRig>, heightM, paint, offsets }`.
- Outputs `model.glb` and `report.json { triangles, heightM, clips: Record<name, {durationSec, strideM?}>, bones: string[] }`; prints `SHORTSMITH_EXPORTED`; fails with `RECIPE_ERROR: ...` (missing Bip01 bones, IK cannot reach a grip by > 3 cm).
- Clip names: `idle`, `walk`, `crouch` (when given), and per bike `ride-<slot>-neutral`, `ride-<slot>-tuck`, `ride-<slot>-footdown`.
- [ ] **Step 1: Tests** (three.js loads the GLB in Node, AnimationMixer samples t = 0):
  - `height is 1.78 m` (report.heightM within 0.01).
  - `helmet rides the head bone` (a mesh named `helmet*` is a descendant of `Bip01_Head`; no remaining head-material vertex lies inside the helmet's box).
  - `two boots on the feet` (descendants of `Bip01_L_Foot` and `Bip01_R_Foot`; idle pose lowest boot point within 0.02 m of y = 0).
  - `helmet paint is one solid colour` (no `map` on the helmet material; colour ≈ `#1f3a5f`).
  - `walk is in place and has a stride` (pelvis horizontal travel over the clip < 0.05 m; `strideM` ≈ 1.4 within 0.1).
  - `riding pose fits the toy bike` (for `ride-toy-neutral`: each wrist within 0.03 m of grip + offset, each ankle within 0.03 m of peg + offset, pelvis within 0.03 m of seat + offset, all in the GLB's space = bike space).
  - `tuck leans further forward than neutral` (head bone lower and more forward).
  - `footdown puts the left foot on the ground` (left ankle y < 0.12, right ankle on the peg).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Facing from the eye bones; scale from body mesh top; tint with numpy and cap 2048; repaint helmet; fit helmet (width = head width × 1.45, centred on head box, +0.02 up) and parent to `Bip01 Head`; delete head faces inside the helmet box; boot fitted to the foot (length = ankle-to-toe × 1.3, sole at the T-pose sole), duplicated and mirrored, parented to the feet, foot faces inside the boot boxes deleted; actions moved from the animation armatures onto J's (same bone names), walk root motion removed and stride measured; riding poses: pelvis placed, spine bent in 2° steps until both grips are within 0.95 × arm length (tuck adds 25°), IK constraints (chain 2) with pole targets out/forward for knees and out/down for elbows, visual-baked into one-frame actions; export GLB with all actions.
- [ ] **Step 4:** Run → PASS. **Step 5:** Commit `feat(world): rider recipe (J with helmet, boots, fitted riding poses)`.

### Task 3: Installing J

**Files:**
- Modify: `src/world/install.ts`, `src/library/read.ts` (`canon.bikes?: string[]`, `canon.recipe` adds `rider`; `character.rig` adds `rocketbox`), `src/tools/world.ts`
- Test: `test/world/install.test.ts`

**Interfaces:**
- `installWorld` for `j`: needs `gear-helmet` and `gear-boots` scan state `ready` (else problem `"j needs "<title>" in the inbox first"`), fetches Rocketbox (deps injectable), reads `rig.json` of every installed canon bike, runs the rider recipe, installs `model.glb` with `meta.character = {rig: 'rocketbox', bones, clips}` and `meta.animations` = clip names, `canon.bikes` = bike slots.
- `worldStatus`: `j` is `out-of-date` when the installed bike set differs from `canon.bikes`; gear slots report `ready (installs with J)` and are never installed alone.
- [ ] **Step 1: Tests:** `j installs with the clips for each installed bike`; `j is out of date after a new bike is installed`; `j without the helmet download names it and installs nothing`; `gear slots are not installed on their own`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement (fake runner writes a GLB and report). **Step 4:** PASS. **Step 5:** Commit `feat(world): install J; out of date when bikes change`.

### Task 4: Riding in a scene

**Files:**
- Modify: `src/scene/validate.ts`, `src/scene/motion-lint.ts`
- Test: `test/world/ride-validate.test.ts`

**Interfaces:**
- Validation (errors): an object whose asset is canon `j` held by (`attach.to`) a bike object must have no `node`, `childNode`, `offset` or `rotation`, and every animation clip active during the hold must be `ride-<that bike's slot>-<neutral|tuck|footdown>`; message: `J rides <bike id> with ride-<slot>-neutral, ride-<slot>-tuck or ride-<slot>-footdown`. Any other asset held by a bike: `only J rides J's bikes`.
- Lint (warnings): ridden and |steer| > 8°: `J's hands leave the grips when <bike> turns its bars past 8° at <t>s: widen the turn or slow down less`; `footdown` while the bike moves faster than 3 km/h: `J has a foot down on <bike> at <t>s while it moves: use neutral until it stops`.
- [ ] **Step 1: Tests** for each message, plus a valid ride passing with no error.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit `feat(world): ride J on a bike (validation and lint)`.

### Task 5: Skills, credits, real check

**Files:**
- Modify: `src/world/credits.ts` (MIT line for Rocketbox: `Microsoft Rocketbox avatar (MIT licence)` + repo link), `plugin/skills/scene-author/SKILL.md` (J section with a JSON example), `plugin/skills/assets/SKILL.md`
- Test: `test/world/credits.test.ts`
- [ ] **Step 1:** Test `credits name the Rocketbox avatar under MIT` → FAIL → implement → PASS.
- [ ] **Step 2: Real check:** stage the helmet and boots from the office PC inbox, download Rocketbox, install J against the real naked bike's rig, render two stills (J standing; J on the naked bike in a corner at 50 km/h). Measure wrist-to-grip distance in the corner.
- [ ] **Step 3:** Full suite once; commit `feat(world): J in the skills and credits`; push.
