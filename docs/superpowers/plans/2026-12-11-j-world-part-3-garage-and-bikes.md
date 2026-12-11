# J's world part 3: the garage, the other two bikes, getting on and off — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Install the Suzuki GSX-R 750 ("Gixxer", badges stripped) and the Stark Varg SM (logos stripped) as moving canon bikes J can ride, install the garage with named spots and camera views, park bikes on their kickstands, and let J get on and off a bike (plus a crouch, if Rocketbox's crouch now works).

**Architecture:** Both bikes reuse `bike.py` with two map extensions: `split` (break one mesh into loose pieces and hand each to a part by a box) and `logoPaint` (paint a texture rectangle over with its surrounding colour), plus per-map `forkTravelM` and `steerLockDeg`. The garage stays a `static` install but gains a map (`world/maps/garage.json`) whose poster and light nodes are repainted/removed and whose `spots` (bays, workbench, tool wall, door, each with `wide`/`close`/`low` cameras) are copied to `spots.json` next to the model. A parked bike leans onto its kickstand from a measured rig point. J's recipe solves two more per-bike sequences by IK (mount, dismount) the same way it solves riding poses.

**Tech Stack:** TypeScript (Node 22 type stripping), zod 4, three.js 0.187, Vitest, headless Blender (`bpy` 5.3.1 in tests), MCP SDK.

**Spec:** `docs/superpowers/specs/2026-12-11-j-world-design.md` §1, §2, §3 (kickstand), §4 (on-foot clips), §5 (garage spots and cameras); build order steps 4 and 5 (bike and garage halves only).

## Global Constraints

- Vehicle code only. Work continues on `claude/project-thread-5sdwj9`, which starts at the vehicle branch head `bb8cb33` (`claude/project-thread-knzm7g`). Never merged into main.
- Licences: CC-BY-4.0 / CC0-1.0 (MIT for the Rocketbox rider only). Credits keep working for every new slot.
- Recipes never add geometry. `split` only separates existing loose pieces; `logoPaint` only edits image pixels.
- Real files: `2010_suzuki_gsx-r_750.glb` (Res1n, sha a47634ba…), the Stark Varg SM GLB (Hari Yojuta, sha f2105c30…), `garage.glb` (Connections XR, sha 29eb2de9…) in the person's `C:\Users\JZJ\shortsmith\library\ASSET-MAIN`. Read node names on their PC; stage copies to the cloud only for the real check.
- Real sizes come from maker spec sheets, cited in the map (`wheelbaseSource`, and a `forkTravelSource` for the Varg).
- Out of scope (next part): tip/adventure episode skills, series log, outdoor places, paddock stand use, detailed engines.
- Token budget: targeted tests while building, one full suite at the end, no video renders, 4 stills of the real models.

## Review Focus

1. A `split` box that catches nothing, or a loose piece that falls in two boxes: the recipe fails naming the box / the piece, never silently leaves a wheel on the frame.
2. A scene that parks a bike with no kickstand in its map: refused with "this bike has no kickstand mapped; give it a speed or park it upright" (not a bike floating at a lean).
3. J's mount clip played while the bike moves (any speed key > 0 inside the clip): refused, naming the clip and the time.
4. A spot or view name that does not exist (`bay-4`, `bay-1.top`): refused with the list of real ones.
5. A garage reinstalled with a newer recipe: `spots.json` is rewritten with it (never a stale file from the old install).

---

### Task 1: Inspect the three real downloads and write their maps

**Files:**
- Create: `world/maps/bike-racing.json`, `world/maps/bike-supermoto.json`, `world/maps/garage.json`
- Modify: `world/world.json` (map path for `garage`; drop the racing "stand-in" note), `src/world/manifest.ts` (map schemas)
- Test: `test/world/manifest.test.ts`

**Interfaces:**
- Produces `BikeMapSchema` additions: `forkTravelM?: number (0.05–0.40)`, `forkTravelSource?: string`, `steerLockDeg?: number`, `split?: { node: string; boxes: Partial<Record<PartName, [Vec3, Vec3]>> }[]` (model units, before prep), `logoPaint?: { material: string; uv: [number, number, number, number] }[]`.
- Produces `SetMapSchema`: `{ logos: string[], posters: string[], lights: string[], spots: Record<string, { at: Vec3; headingDeg: number; size?: [number, number]; views: Record<'wide'|'close'|'low', { eye: Vec3; look: Vec3; fovDeg: number }> }> }` with spot ids `bay-1`, `bay-2`, `bay-3`, `workbench`, `tool-wall`, `door`; coordinates in the installed garage's space (metres, floor y = 0).
- [ ] **Step 1:** Read node names, materials, textures and bounds of the three GLBs on the person's PC (`readGlbJson`, read-only). Note for each bike which parts are separate nodes and which need `split`; find badge nodes and logo texture areas; measure the garage floor and check three bikes fit (2.2 m × 1.1 m each). If three don't fit, record a ruling (bikes angled, or two bays) before going on.
- [ ] **Step 2: Tests:** `parses the racing, supermoto and garage maps`; `a split box must name a real part` (box `wheelMiddle` fails); `logoPaint uv is inside 0–1`; `garage map needs all six spot ids`.
- [ ] **Step 3:** Run → FAIL. **Step 4:** Write the schemas and the three maps. **Step 5:** Run → PASS. Commit `feat(world): maps for the Gixxer, the Stark Varg and the garage`.

### Task 2: Bike recipe: split by loose pieces, logo paint-over, per-bike travel and lock

**Files:**
- Modify: `blender/recipes/bike.py`, `src/world/recipe.ts` (`RECIPE_VERSION.bike = '2'`), `scripts/make-toy-bike.py` (toy gets one fused "wheels+frame" mesh and a texture with a red logo square)
- Test: `test/world/recipe.test.ts` (Blender-gated)

**Interfaces:**
- Consumes: Task 1 map fields. Produces `rig.json` with `forkTravelM` and `steerLockDeg` taken from the map when given.
- [ ] **Step 1: Tests:** `split hands each loose piece to the part whose box holds its centre` (toy: `grp_wheelFront` spins about the front axle with the fused wheel's pieces inside); `a split box that catches no piece fails naming the box`; `a piece inside two boxes fails naming the piece`; `logo paint leaves no red pixel in the logo rectangle and keeps pixels outside it`; `forkTravelM and steerLockDeg come from the map`; the naked bike still prepares with an unchanged rig (existing test).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. `split`: `bpy.ops.mesh.separate(type='LOOSE')` on matched nodes, then assign by box (model units, before the orient/scale step). `logoPaint`: fill the rectangle with the median colour of a 4 px ring around it, in numpy, on the base-colour image only (normal and roughness left).
- [ ] **Step 4:** Run → PASS. Commit `feat(world): bike recipe splits fused parts and paints logos out`.

### Task 3: Parked on the kickstand

**Files:**
- Modify: `blender/recipes/bike.py` (kickstand pivot = its end nearest the frame; rig `kickstand: { pivot: Vec3, foot: Vec3, upDeg: number }` when mapped), `src/world/rig.ts`, `src/world/bike-motion.ts`, `src/scene/schema.ts` (`bike.parked?: boolean`), `src/scene/validate.ts`
- Test: `test/world/bike-motion.test.ts`, `test/world/bike-validate.test.ts`

**Interfaces:**
- Produces `parkedPose(rig: BikeRig): { leanDeg: number; kickstandDeg: number }`: kickstand down, then lean left about the tyre contact line until the kickstand foot touches y = 0.
- A `bike` with `parked: true` and no `path`/`speed` stands still at the object's position and heading; J may not ride a parked bike.
- [ ] **Step 1: Tests:** `a parked bike leans left until the kickstand foot is on the ground` (foot y within 0.005 m; lean between 5° and 15°); `a riding bike keeps the kickstand up`; `parked on a bike with no kickstand mapped is refused` (message from Review Focus 2); `J riding a parked bike is refused`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS. Commit `feat(world): parked bikes lean on their kickstand`.

### Task 4: The garage: posters, lights and spots

**Files:**
- Modify: `blender/recipes/static.py` (optional set map: delete `logos` and `lights` nodes, repaint `posters` a plain dark grey `#2a2d31`), `src/world/install.ts` (write `spots.json` from the map at install; `RECIPE_VERSION.static = '2'`), `src/scene/schema.ts` (object `at: "garage:<spot>"`; camera `spot: "<spot>.<view>"`), `src/scene/validate.ts`, `src/world/spots.ts` (new)
- Test: `test/world/spots.test.ts`, `test/world/install.test.ts`

**Interfaces:**
- Produces `loadSpots(garageDir: string): Spots` and `resolveSpot(spots, "bay-1") → { at, headingDeg }`, `resolveView(spots, "bay-1.close") → { eye, look, fovDeg }`; both throw with the list of real names.
- `at` replaces an object's position and heading; a bike placed in a bay must also be `parked: true` or ride out of it.
- [ ] **Step 1: Tests:** `install writes spots.json from the garage map`; `reinstall rewrites spots.json` (Review Focus 5); `an unknown spot or view is refused with the real names` (Review Focus 4); `a bike at garage:bay-2 stands at the bay's point and heading`; `poster nodes come out one plain colour and light nodes are gone` (static recipe, Blender-gated, toy set).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS. Commit `feat(world): garage spots and camera views`.

### Task 5: J gets on and off; crouch retried

**Files:**
- Modify: `blender/recipes/rider.py`, `src/world/rider.ts` (`RIDE_POSES` unchanged; new `MOVES = ['mount', 'dismount']`, `moveClip(bike, move) = "<move>-<bike>"`, `riderClipNames` adds them; `anims.crouch?`), `world/world.json` (pin `m_crouch_idle.max.fbx` again if Step 4 passes), `src/world/ride.ts` (lint), `RECIPE_VERSION.rider = '3'`
- Test: `test/world/rider-recipe.test.ts` (Blender-gated), `test/world/ride-validate.test.ts`

**Interfaces:**
- `mount-<bike>` (2.4 s): J stands on the bike's left beside the left peg, hands go to the grips, the right leg swings over behind the seat (right ankle clears the seat top by ≥ 0.10 m), he sits and ends exactly in `ride-<bike>-footdown`. `dismount-<bike>` is the same keys in reverse, starting from `footdown`. Keys solved by IK at 4 points and baked at 30 fps; the bike is held upright.
- The scene attaches J to the bike when `mount-*` starts and lets go when `dismount-*` ends (same `attach` field as riding).
- [ ] **Step 1: Tests:** `mount starts standing on the ground beside the left peg` (both ankles y < 0.12, pelvis x < left peg x); `mount's right ankle clears the seat`; `mount ends in the footdown pose` (every bone within 0.01 m); `dismount ends standing`; lint: `a mount clip while the bike moves is refused` (Review Focus 3); `J's walk ending more than 0.3 m from the mount start warns`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement.
- [ ] **Step 4:** Retry Rocketbox `m_crouch_idle` with the half-turn bone fix from part 2. Test `crouch faces forward with both feet on the ground` (toes in front of heels on −Z, lowest boot point within 0.02 m of y = 0). If it still fails, drop crouch again and record a ruling; nothing else waits on it.
- [ ] **Step 5:** Run → PASS. Commit `feat(world): J gets on and off each bike`.

### Task 6: Real check, skill notes, stills

**Files:**
- Modify: `plugin/skills/*` (storyboard/make-short: spot names, parked bikes, mount/dismount names, which bike suits which story), `README.md` (J's world section)
- Create: `/mnt/project-files/motorbike/j-world-part-3-rulings.md`
- [ ] **Step 1:** Stage the three GLBs, run `world_install` for `bike-racing`, `bike-supermoto`, `garage` and `j` under `bpy`. Check: wheelbase within 1% of the map, no badge or logo visible, J's hands on the grips and feet on the pegs on both new bikes.
- [ ] **Step 2:** Render 4 stills: Gixxer three-quarter with J tucked at 80 km/h in a corner; Varg side view with J neutral; garage `bay-1.wide` with all three bikes parked on kickstands; a 4-frame strip of J mounting the naked bike. Look at each carefully (head direction, helmet size, feet, hands, floating, logos) before showing them.
- [ ] **Step 3:** Full suite once (`SHORTSMITH_TEST_BLENDER` set). Expected: all pass.
- [ ] **Step 4:** Commit, push, write the rulings file.
