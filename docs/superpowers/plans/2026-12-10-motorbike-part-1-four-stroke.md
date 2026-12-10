# Motorbike explainers, part 1: the four-stroke engine (drafts) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Codex user can make a "how a four-stroke engine works" Short: a parametric single-cylinder engine built from real measurements, its parts moving by real mechanics, cut open or see-through on cue, lit with real shadows, in a new `workshop` look.

**Architecture:** Part definitions and the mechanism solver are pure TypeScript in `src/kit/` and `src/runtime/mechanism.ts`, shared by the Node server (validation, events, sound cue times) and the render page. three.js generators in `src/kit/build/` run in the existing sandboxed bakery and export a GLB with named nodes. Scenes refer to an engine by type and parameters (`objects[].kit`), resolved at render time to the build on this PC (built on demand). The render page poses kit nodes from the solver each frame, then applies reveals, lights and overlays.

**Tech Stack:** TypeScript (Node 22, type stripping), zod 4, three.js 0.187, Playwright Chromium, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-motorbike-explainers-design.md` (sections 1, 2, 3, 7, 9, 10 and the part-1 line of the build order). Lights follow section 1 of `docs/superpowers/specs/2026-12-09-blender-quality-design.md`.

## Global Constraints

- Free only: no network calls, no paid services.
- Every motion is a pure function of time `t` (frame-by-frame deterministic renders; the same frame renders byte-identically twice).
- Units: metres and seconds in scenes; part parameters in millimetres and degrees (converted once in the part definition).
- Kit assemblies keep their own frame: origin on the crankshaft's main axis, crank axis = +Z, cylinder axis = +Y. They skip the importer's normalization (no pivot move, no rescale).
- Crank angle 0° = piston at top dead centre at the start of the intake stroke. A four-stroke cycle is 720° of crank; the camshaft turns at exactly half crank speed.
- Default engine = a typical 150 cc air-cooled single, SOHC, two valves with rockers: bore 57.3 mm, stroke 57.8 mm, rod 103 mm (centre to centre), compression ratio 9.5, intake opens 10° BTDC and closes 40° ABDC, exhaust opens 40° BBDC and closes 10° ATDC, valve lift 7.5 mm, intake valve head 28 mm, exhaust 24 mm, spark 10° BTDC on compression, cam chain sprockets 17 and 34 teeth, 8 cylinder fins.
- Generic and unbranded: no logos or brand names in geometry, names or tags.
- Approvals stay as they are (script, storyboard and final render forms). Nothing in this plan adds a checkpoint.
- Triangle budget: an assembly must stay under the PC's model triangle budget (`modelTriangleBudget()`; 50,000 on onboard graphics).
- Scene schema changes are additive: every existing scene and test must still pass unchanged.
- Explain in skills and messages in plain words (the person is not a 3D professional).

## Review Focus

1. **A scene written before this change** (no `kit`, `mechanisms`, `lights`, `reveal`): renders byte-identically to before, apart from the default lights a style adds. Test: Task 8 pins that a scene with no `lights` and no style renders as it did (no directional light, no shadow catcher).
2. **RPM keys that go down to 0 or start above 0, or a single key**: the crank must never jump or run backwards. Test: Task 2 `crankAngleAt` cases for one key, a ramp to 0, and a negative rpm refused by the schema (Task 3).
3. **A kit object whose engine was never built on this PC** (video started on the other PC): the render builds it on demand instead of failing. Test: Task 6 renders a project whose library is empty.
4. **Parameters that make the valves hit the piston** (high lift, high compression): `validate_scene` fails naming the time and the parts instead of rendering a crash-through. Test: Task 10.
5. **A reveal or a label naming a part that does not exist** (`"parts": ["pistn"]`): a validation error listing the real part names. Test: Task 9 and Task 11.

---

## File map

| File | Responsibility |
|------|----------------|
| `src/kit/types.ts` | `MechanismDef`, `Joint`, `NodeRest`, `KitEvent`, `Interference` types |
| `src/kit/engine-4t.ts` | `Engine4tParams` (zod, defaults above), `engine4tMechanism(params): MechanismDef` (node layout, joints, events, labels, interference pairs, shells) |
| `src/kit/registry.ts` | `KIT_TYPES`, `kitParamsSchema(type)`, `kitMechanism(type, params)`, `kitHash(type, params)` |
| `src/kit/build/*.ts` | three.js generators per part and `buildEngine4t(params, detail)`; materials in `src/kit/build/materials.ts` |
| `src/runtime/mechanism.ts` | `crankAngleAt`, `pistonTravel`, `rodAngle`, `valveLift`, `strokeAt`, `solveMechanism`, `mechanismEvents` |
| `src/runtime/reveal.ts` | `revealAmount(reveal, t)` |
| `src/kit/library.ts` | `findKitAsset`, `buildKitAsset` (bakery + install), `ensureKitAsset` |
| `src/tools/kit.ts` | MCP tools `kit_list`, `asset_build_kit`, `mechanism_events` |
| `render-page/kit.ts` | apply node poses, reveals (cutaway caps, ghost, isolate, highlight) |
| `render-page/lights.ts` | key/rim lights, shadow fitting, shadow catcher |
| `styles/workshop.json` | the house look |

---

### Task 1: Kit types and the four-stroke engine definition

**Files:**
- Create: `src/kit/types.ts`, `src/kit/engine-4t.ts`, `src/kit/registry.ts`
- Test: `test/kit/engine-4t.test.ts`

**Interfaces:**
- Produces:
  - `type V3 = [number, number, number]; type Q4 = [number, number, number, number]`
  - `interface NodeRest { position: V3; quaternion: Q4; scale?: V3 }` (local to the node's parent)
  - `type Joint =`
    `| { kind: 'rotate'; node: string; axis: V3; ratio: number; phaseDeg: number }`
    `| { kind: 'piston'; node: string; axis: V3; strokeM: number; rodM: number }`
    `| { kind: 'conrod'; node: string; crankAxis: V3; strokeM: number; rodM: number }` (rod origin at the small end, follows the piston and swings by `rodAngle`)
    `| { kind: 'valve'; node: string; axis: V3; openDeg: number; closeDeg: number; liftM: number }` (axis points into the cylinder)
    `| { kind: 'rocker'; node: string; axis: V3; valve: string; armM: number }` (angle = atan(lift / armM) of the named valve node)
    `| { kind: 'spring'; node: string; axis: V3; lengthM: number; valve: string }` (scale along axis = (lengthM − lift) / lengthM)
    `| { kind: 'chain'; nodes: string[]; drive: { center: V3; radiusM: number }; driven: { center: V3; radiusM: number }; pitchM: number; plane: 'xy' }` (links travel the open-belt loop at crank surface speed)
  - `interface KitEvent { name: string; crankDeg: number; periodDeg: number }` (names: `tdc`, `bdc`, `intake-open`, `intake-close`, `exhaust-open`, `exhaust-close`, `spark`, `intake-stroke`, `compression-stroke`, `power-stroke`, `exhaust-stroke`)
  - `interface Interference { a: string; b: string; minGapM: number; check: 'valve-piston' }`
  - `interface MechanismDef { type: string; params: Record<string, unknown>; cycleDeg: number; rest: Record<string, NodeRest>; joints: Joint[]; events: KitEvent[]; labels: Record<string, string>; shells: string[]; solids: string[]; interference: Interference[]; deck: { valveAngleDeg: Record<string, number>; clearanceAtTdcM: number } }`
  - `Engine4tParams` zod object (mm/deg fields: `boreMm, strokeMm, rodMm, compression, intakeOpenBtdc, intakeCloseAbdc, exhaustOpenBbdc, exhaustCloseAtdc, liftMm, intakeValveMm, exhaustValveMm, sparkBtdc, camSprocketTeeth, crankSprocketTeeth, fins`), defaults from Global Constraints
  - `engine4tMechanism(params: Engine4tParamsInput): MechanismDef`
  - `KIT_TYPES = ['engine-4t-single'] as const; type KitType`
  - `kitParamsSchema(type: KitType): z.ZodType`, `kitMechanism(type: KitType, params: unknown): MechanismDef` (throws a zod error naming the bad field), `kitHash(type, params): string` (12 hex chars of sha256 over the type and the params with defaults applied, keys sorted)

Node names (the contract every builder must produce): `crankcase`, `crankshaft`, `crankpin`, `conrod`, `piston`, `piston-pin`, `ring-top`, `ring-second`, `ring-oil`, `cylinder`, `head`, `valve-cover`, `intake-valve`, `exhaust-valve`, `intake-spring`, `exhaust-spring`, `intake-rocker`, `exhaust-rocker`, `camshaft`, `cam-sprocket`, `crank-sprocket`, `chain-link-000`…`chain-link-NNN`, `spark-plug`. Labels are plain English ("Piston", "Connecting rod", "Crankshaft", "Intake valve", "Camshaft", "Cam chain", …). Shells: `crankcase`, `cylinder`, `head`, `valve-cover`. Solids: everything else.

- [ ] **Step 1: Write the failing tests**

```ts
describe('engine4tMechanism', () => {
  it('defaults to a 150 cc single', () => {
    const d = kitMechanism('engine-4t-single', {});
    const p = d.params as { boreMm: number; strokeMm: number };
    expect(Math.PI / 4 * (p.boreMm / 10) ** 2 * (p.strokeMm / 10)).toBeCloseTo(149, 0);
  });
  it('turns the camshaft at half crank speed', () => {
    const cam = kitMechanism('engine-4t-single', {}).joints.find((j) => j.kind === 'rotate' && j.node === 'camshaft');
    expect(cam).toMatchObject({ ratio: 0.5 }); // chain-driven: same direction as the crank, half speed
  });
  it('places spark 10° before the compression TDC (350° of the 720° cycle)', () => {
    expect(kitMechanism('engine-4t-single', {}).events.find((e) => e.name === 'spark')).toEqual({ name: 'spark', crankDeg: 350, periodDeg: 720 });
  });
  it('has a rest pose and a label for every named node', () => {
    const d = kitMechanism('engine-4t-single', {});
    for (const n of ['crankshaft', 'piston', 'conrod', 'intake-valve', 'camshaft', 'cylinder', 'head']) {
      expect(d.rest[n]).toBeDefined();
      expect(d.labels[n]).toMatch(/\w/);
    }
  });
  it('refuses a stroke longer than twice the rod', () => {
    expect(() => kitMechanism('engine-4t-single', { strokeMm: 220, rodMm: 100 })).toThrow(/rod/);
  });
  it('hashes params with defaults applied, so {} and the explicit defaults match', () => {
    expect(kitHash('engine-4t-single', {})).toBe(kitHash('engine-4t-single', { boreMm: 57.3 }));
    expect(kitHash('engine-4t-single', { boreMm: 60 })).not.toBe(kitHash('engine-4t-single', {}));
  });
});
```

- [ ] **Step 2:** Run `npx vitest run test/kit/engine-4t.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3:** Implement the three files. The layout (rest positions) is computed from the params: piston pin at `y = rodM + strokeM/2` at TDC, deck clearance from the compression ratio (clearance volume = swept / (CR − 1), as a height over the bore area), valves inclined ±20° from the cylinder axis in the XY plane, camshaft above the head, crank sprocket on the crankshaft at z = −(bore/2 + 15 mm), chain loop in the plane of the two sprockets with `ceil(loop length / 6.35 mm)` links (pitch 6.35 mm, a 25H cam chain).
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5:** Commit `feat(kit): four-stroke single engine definition`.

### Task 2: The mechanism solver and events

**Files:**
- Create: `src/runtime/mechanism.ts`
- Test: `test/runtime/mechanism.test.ts`

**Interfaces:**
- Consumes: `MechanismDef`, `Joint`, `NodeRest` (Task 1)
- Produces:
  - `interface RpmKey { at: number; rpm: number }`
  - `crankAngleAt(keys: RpmKey[], t: number, phaseDeg = 0): number` (degrees, unbounded; rpm linear between keys, constant outside them; exact trapezoid integral from t = 0)
  - `pistonTravel(thetaDeg: number, strokeM: number, rodM: number): number` (distance the piston has dropped from TDC; 0 at 0°, strokeM at 180°)
  - `rodAngle(thetaDeg, strokeM, rodM): number` (degrees)
  - `valveLift(crankDeg: number, openDeg: number, closeDeg: number, liftM: number): number` (smooth: 0 with zero slope at open and close, peak `liftM` midway; handles a window that wraps past 720)
  - `strokeAt(crankDeg: number): 'intake' | 'compression' | 'power' | 'exhaust'`
  - `type NodePose = { position: V3; quaternion: Q4; scale: V3 }`
  - `solveMechanism(def: MechanismDef, crankDeg: number): Record<string, NodePose>` (local transforms for every jointed node, built on `def.rest`)
  - `mechanismEvents(def: MechanismDef, keys: RpmKey[], duration: number, phaseDeg = 0): { name: string; time: number; index: number }[]` (every event crossing in [0, duration], in time order; `index` counts from 1 per name; found by bisection on the monotonic crank angle)

- [ ] **Step 1: Write the failing tests**

```ts
it('integrates rpm keys: 60 rpm for 2 s is 720°', () => expect(crankAngleAt([{ at: 0, rpm: 60 }], 2)).toBeCloseTo(720));
it('ramps smoothly: 0→60 rpm over 2 s covers 360°', () => expect(crankAngleAt([{ at: 0, rpm: 0 }, { at: 2, rpm: 60 }], 2)).toBeCloseTo(360));
it('holds the last rpm after the last key and stops at 0', () => {
  const k = [{ at: 0, rpm: 60 }, { at: 1, rpm: 0 }];
  expect(crankAngleAt(k, 5)).toBeCloseTo(crankAngleAt(k, 1));
});
it('matches the closed-form crank-slider', () => {
  const r = 0.0289, l = 0.103, th = 73;
  const y = (d: number) => r * Math.cos((d * Math.PI) / 180) + Math.sqrt(l * l - (r * Math.sin((d * Math.PI) / 180)) ** 2);
  expect(pistonTravel(th, 2 * r, l)).toBeCloseTo(y(0) - y(th), 9);
  expect(pistonTravel(180, 2 * r, l)).toBeCloseTo(2 * r, 9);
});
it('opens the intake valve only in its window', () => {
  expect(valveLift(200, -10, 220, 0.0075)).toBeGreaterThan(0);
  expect(valveLift(300, -10, 220, 0.0075)).toBe(0);
  expect(valveLift(715, -10, 220, 0.0075)).toBeGreaterThan(0); // wraps
  expect(valveLift(105, -10, 220, 0.0075)).toBeCloseTo(0.0075, 6);
});
it('names the strokes', () => expect([10, 200, 400, 600].map(strokeAt)).toEqual(['intake', 'compression', 'power', 'exhaust']));
it('moves the piston down and keeps the rod on the piston pin', () => {
  const d = kitMechanism('engine-4t-single', {});
  const p = solveMechanism(d, 90);
  expect(d.rest.piston.position[1] - p.piston.position[1]).toBeCloseTo(pistonTravel(90, 0.0578, 0.103), 6);
  expect(p.conrod.position).toEqual(p['piston'].position.map((v, i) => v + (d.rest.conrod.position[i] - d.rest.piston.position[i])));
});
it('lists spark times: 120 rpm for 3 s fires 3 times', () => {
  const ev = mechanismEvents(kitMechanism('engine-4t-single', {}), [{ at: 0, rpm: 120 }], 3).filter((e) => e.name === 'spark');
  expect(ev.map((e) => e.time)).toEqual([expect.closeTo(350 / 720, 4), expect.closeTo(1 + 350 / 720, 4), expect.closeTo(2 + 350 / 720, 4)]);
});
```

- [ ] **Step 2:** Run `npx vitest run test/runtime/mechanism.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. `valveLift` uses `liftM * sin²(π·u)` with `u` the position inside the window (0..1), crank degrees taken mod 720 and the window unwrapped. Chain links: arc length along the loop `s = crankRad · drive.radiusM + i · pitchM`, position and tangent from the two arcs and two straight runs.
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5:** Commit `feat(runtime): mechanism solver and events`.

### Task 3: Scene schema: kit objects and mechanisms

**Files:**
- Modify: `src/scene/schema.ts` (ObjectSchema, SceneSchema)
- Modify: `src/scene/validate.ts` (`crossCheck`)
- Test: `test/scene/kit-schema.test.ts`

**Interfaces:**
- Consumes: `KIT_TYPES`, `kitMechanism` (Task 1), `RpmKey` (Task 2)
- Produces:
  - `ObjectSchema.kit?: { type: KitType; params?: Record<string, unknown> }` (exactly one of `asset`, `custom`, `kit`)
  - `SceneSchema.mechanisms?: { id: string; object: string; crank: { rpm: RpmKey[] (min 1, rpm ≥ 0, `at` ascending); realRpm?: number }; phaseDeg?: number }[]`
  - `Scene['mechanisms']` type exported as `MechanismCue`

- [ ] **Step 1: Write the failing tests**: a scene with a kit object and a mechanism parses; `rpm: -5` fails with a message containing `rpm`; a mechanism naming a missing object or a non-kit object fails in `validateScene` with path `mechanisms[0].object`; `kit.params.boreMm: "big"` fails with path `objects[0].kit.params.boreMm`; an object with both `asset` and `kit` fails; two mechanisms on one object fail.
- [ ] **Step 2:** Run `npx vitest run test/scene/kit-schema.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement the schema and the cross-checks (params validated with `kitParamsSchema`).
- [ ] **Step 4:** Run the new test and `npx vitest run test/scene`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(scene): kit objects and mechanisms`.

### Task 4: three.js part generators and the engine build

**Files:**
- Create: `src/kit/build/materials.ts`, `src/kit/build/engine-4t.ts` (one function per part inside, or `src/kit/build/parts/*.ts` if the file passes ~400 lines)
- Modify: `render-page/bake.ts` (new bakery method `kit`), `src/assets/bakery.ts` (`Bakery.kit`)
- Test: `test/kit/build.test.ts` (@gpu, uses the bakery)

**Interfaces:**
- Consumes: `MechanismDef` (Task 1)
- Produces:
  - `MATERIALS: Record<'cast-aluminium' | 'machined-aluminium' | 'forged-steel' | 'chrome' | 'black-oxide' | 'brass' | 'ceramic' | 'gasket', { color: string; metalness: number; roughness: number; wear: number }>`
  - `buildEngine4t(THREE, def: MechanismDef, detail: 'low' | 'high'): THREE.Group` (every node of the contract, named exactly, placed at `def.rest`; meshes cast and receive shadows; material names `kit:<slot>`)
  - `Bakery.kit(input: { type: KitType; params: unknown; detail: 'low' | 'high' }): Promise<{ glb: Buffer; stats: ModelStats; nodes: string[] }>`

Shapes: piston by lathe (crown, ring grooves, skirt, pin bore), rings as thin tori in their grooves, rod as an extruded I-beam profile with round big and small ends, crankshaft as two bevelled flywheel webs (extruded discs with counterweight lobes) with the crankpin between, cylinder as a bored tube with `fins` fins, head as a finned block with two ports, valves by lathe (tulip head, stem), springs as helical tubes, rockers as extruded arms, camshaft with two lobes (lobe profile matching the valve window), sprockets with real tooth counts, chain links as instanced plate pairs, spark plug by lathe with a ceramic body, crankcase as a split rounded shell. Edges bevelled (ExtrudeGeometry bevel, lathe profiles with rounded corners). Materials: physical metal finishes with a generated 256 px roughness-noise canvas texture per slot (wear), exported in the GLB.

- [ ] **Step 1: Write the failing tests**: the bakery builds `engine-4t-single` with `{}` and returns every contract node name (from `def.rest` keys plus chain links); stats are within 0.15–0.6 m tall; triangles under 50,000 at `low` and under 200,000 at `high`; two builds with the same params give byte-identical GLBs; a build with `boreMm: 70` gives a wider piston (inspect the `piston` node's bounding box via `Bakery.inspect`-style stats returned per node — add `nodeBounds` to the `kit` result if needed).
- [ ] **Step 2:** Run `SHORTSMITH_ALLOW_SOFTWARE=1 npx vitest run test/kit/build.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement the generators, the materials and the bakery method (export with `GLTFExporter`, no normalization).
- [ ] **Step 4:** Run the test. Expected: PASS. Also run `npm run build:page`.
- [ ] **Step 5:** Commit `feat(kit): three.js builds of the engine parts`.

### Task 5: Kit assets in the library, the engineered look and the tools

**Files:**
- Create: `src/kit/library.ts`, `src/tools/kit.ts`
- Modify: `src/library/read.ts` (`AssetMetaSchema`: `look` gains `'engineered'`; new optional `kit: { type, hash, params, quality: 'draft' | 'detailed' }`), `src/style/art.ts` (`Look` gains `engineered`, label "engineered (real parts from the kit)"; `lookOf` returns it for kit assets; `lookProblem`: fine in `photoreal` and `any`, a problem in `stylized`), `src/assets/project-assets.ts` (`PlanItemSchema.action` gains `'kit'` with `kitType` and `kitParams`), `src/tools/asset-plan.ts` (a `kit` item needs `kitType`; cost 0), `src/server.ts` (register `registerKitTools`)
- Test: `test/kit/library.test.ts`, additions to `test/style/art.test.ts` and `test/assets/plan.test.ts`

**Interfaces:**
- Consumes: `kitHash`, `kitMechanism` (Task 1), `Bakery.kit` (Task 4)
- Produces:
  - `findKitAsset(type: KitType, hash: string): Promise<AssetMeta | null>` (prefers `quality: 'detailed'`)
  - `buildKitAsset(type: KitType, params: unknown, opts?: { bakery?: Bakery }): Promise<AssetMeta>` (installs `model.glb`, `mechanism.json`, `thumb.png`; `source: 'procedural'`, `license: 'CC0-1.0'`, `look: 'engineered'`, tags `['kit', type, 'engine', 'motorbike']`, name like "Four-stroke single 149 cc")
  - `ensureKitAsset(type, params): Promise<AssetMeta>` (find, else build)
  - Tools: `kit_list` (types, their parameters with defaults and units, part names and labels), `asset_build_kit({ projectId, type, params })` (needs the approved asset plan to contain a matching `kit` item; returns `{ assetId, ref, nodes, labels, stats, thumb }`), `mechanism_events({ type, params, rpm, duration, phaseDeg? })` (no project needed: returns the event list from Task 2 so the storyboard can time beats)

- [ ] **Step 1: Write the failing tests**: `ensureKitAsset` twice builds once (second call returns the same id); a kit asset's `lookOf` is `engineered`; a photoreal style accepts a `kit` plan item and a stylized style refuses it with a message naming the kit; `mechanism_events` through the MCP test helper returns three `spark` events for 120 rpm over 3 s; `asset_build_kit` refuses a type not in the approved plan.
- [ ] **Step 2:** Run `SHORTSMITH_ALLOW_SOFTWARE=1 npx vitest run test/kit/library.test.ts test/style/art.test.ts test/assets/plan.test.ts`. Expected: new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(kit): kit assets, engineered look and kit tools`.

### Task 6: Render kit objects with live mechanics

**Files:**
- Create: `render-page/kit.ts`
- Modify: `src/render/browser.ts` (resolve `kit` objects with `ensureKitAsset`; pass `mechanisms: Record<objectId, MechanismDef>` and the kit asset URL to `load`), `render-page/main.ts` (`load` registers kit objects and their rest poses; `applyState` calls `applyKit(t)` after posing roots and before `applyHolds`)
- Test: `test/render/kit.test.ts` (@gpu)

**Interfaces:**
- Consumes: `solveMechanism`, `crankAngleAt` (Task 2), `ensureKitAsset` (Task 5)
- Produces: `applyKit(t: number): void` in `render-page/kit.ts`; the existing `inspect(t, [{ object, node }])` returns kit node world positions.

- [ ] **Step 1: Write the failing tests**: with an empty library, a scene with a kit engine at the origin and `rpm: [{ at: 0, rpm: 60 }]` renders (the asset is built on demand); `inspect` at t = 0 and t = 0.5 s (180°) shows the `piston` node lower by the stroke (57.8 mm ± 0.5 mm); at t = 0.25 s the `intake-valve` node has moved along its axis by `valveLift(90, …)`; the `camshaft` has turned 90° when the crank turned 180°; frame 15 renders byte-identically twice.
- [ ] **Step 2:** Run `SHORTSMITH_ALLOW_SOFTWARE=1 npx vitest run test/render/kit.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the test and `npx vitest run test/render`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(render): kit objects move by their mechanism`.

### Task 7: Sound and overlay cues on mechanism events

**Files:**
- Modify: `src/scene/schema.ts` (`SfxCueSchema`: third option `atEvent: "<mechanismId>.<event>#<n>"`; overlays: optional `atEvent` that sets `start`, with `hold` seconds default 1.5 setting `end` when `end` is absent), `src/sfx/cues.ts` (resolve event times), new `src/scene/events.ts` (`resolveEventTimes(scene): Scene`, used by validation, sound mixing and the render)
- Test: `test/scene/events.test.ts`

**Interfaces:**
- Consumes: `mechanismEvents` (Task 2), `kitMechanism` (Task 1)
- Produces: `resolveEventTimes(scene: Scene): Scene` (returns a copy with numeric `at`/`start`/`end`; throws a validation error naming the cue for an unknown mechanism, event or an index past the last occurrence, listing the occurrences that exist)

- [ ] **Step 1: Write the failing tests**: an sfx cue `"atEvent": "engine.spark#2"` at 120 rpm resolves to `1 + 350/720` s; an overlay with `atEvent` and no `end` gets `end = start + 1.5`; `"engine.spark#9"` in a 3 s scene fails with a message containing `3 spark events`; giving both `at` and `atEvent` fails.
- [ ] **Step 2:** Run `npx vitest run test/scene/events.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement; call `resolveEventTimes` in `validateScene` (after cross-checks), in the sfx mix and before `load` in `src/render/browser.ts`.
- [ ] **Step 4:** Run it plus `npx vitest run test/scene test/sfx`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(scene): cues timed on mechanism events`.

### Task 8: Lights and shadows

**Files:**
- Create: `render-page/lights.ts`
- Modify: `src/scene/schema.ts` (`lights`), `src/style/schema.ts` (`lights` default, same shape), `src/style/apply.ts` (fills `scene.lights` from the style when the scene has none), `src/scene/validate.ts` (reports the ground rule used), `render-page/main.ts`
- Test: `test/render/lights.test.ts` (@gpu), `test/scene/lights.test.ts`

**Interfaces:**
- Produces: `SceneSchema.lights?: { key?: { direction: V3; color: string; intensity: number; softness: number (0-1) }; rim?: { direction: V3; color: string; intensity: number }; ground?: { y: number; shadow: number (0-1) } | null }`, exactly as section 1 of the Blender design; `isGroundObject(obj, meta): boolean` in `src/scene/world-lint.ts` (tagged `ground`/`floor`/`terrain`, or ≥ 3 m across, < 0.3 m tall, top within 0.1 m of `ground.y`; the built-in `ground` and `sweep` effects count).

- [ ] **Step 1: Write the failing tests**: with a key light, the pixels under a box on an invisible catcher are darker than the same frame with `ground.shadow: 0`; a scene with no `lights` and no style has no directional light and renders byte-identically to the same scene rendered on `main` (fixture PNG checksum captured in the test from a scene with `lights` omitted, compared against a render with `lights: undefined` explicitly); with a `ground` effect object, no catcher is added and `validate_scene` reports `"ground: the built-in ground effect"`.
- [ ] **Step 2:** Run `SHORTSMITH_ALLOW_SOFTWARE=1 npx vitest run test/render/lights.test.ts test/scene/lights.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement: `DirectionalLight` with a PCF soft shadow map (2048, or 1024 on onboard graphics), frustum fitted to the scene's object bounds at load, `softness` mapped to the shadow radius; rim light without shadows; catcher a large plane with `ShadowMaterial` opacity `shadow`. Every loaded mesh casts and receives.
- [ ] **Step 4:** Run the tests and `npx vitest run test/render test/scene`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(render): key and rim lights with soft shadows`.

### Task 9: Reveals: cutaway, ghost, isolate, highlight

**Files:**
- Create: `src/runtime/reveal.ts`
- Modify: `src/scene/schema.ts` (`ObjectSchema.reveal`), `src/scene/validate.ts` (part names exist), `render-page/kit.ts` (apply)
- Test: `test/runtime/reveal.test.ts`, `test/render/reveal.test.ts` (@gpu)

**Interfaces:**
- Produces:
  - `RevealSchema` (discriminated by `type`), each with `start`, `end` (the reveal eases in over this span), optional `out: { start, end }` (eases back), `ease` (default `inOut`):
    - `cutaway`: `parts?: string[]` (default: the assembly's `shells`), `normal: V3` (object space, default `[0, 0, 1]`: removes the half facing +Z), `depth: number` (metres from the origin along the normal, default 0), `capColor?: string` (default the style's `palette.cut`, else `#c9452e`)
    - `ghost`: `parts?: string[]` (default shells), `opacity: number` (default 0.12), `edgeColor?: string`
    - `isolate`: `parts: string[]`, `dim: number` (0-1, default 0.75)
    - `highlight`: `parts: string[]`, `color?: string` (default the style's accent), `pulse: boolean` (default false)
  - `revealAmount(r: Reveal, t: number): number` (0..1)
  - Part names resolve against the kit's node names; for a non-kit model, against its GLB node names (validation reads them with `glbInfo`).

- [ ] **Step 1: Write the failing tests**: `revealAmount` is 0 before `start`, 1 between `end` and `out.start`, 0 after `out.end`, eased between; the cutaway frame at full amount shows the cap colour where the cylinder wall was cut (sample pixels at the projected `cylinder` node position) and the piston is still visible behind it; the ghost frame shows the piston through the cylinder; a `parts: ["pistn"]` reveal fails validation with a message listing the real part names.
- [ ] **Step 2:** Run `npx vitest run test/runtime/reveal.test.ts` and `SHORTSMITH_ALLOW_SOFTWARE=1 npx vitest run test/render/reveal.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement: cutaway with a local clipping plane per listed mesh material (`renderer.localClippingEnabled`), its offset swept from outside the object's bounds to `depth` by the amount, and stencil caps (back faces increment, front faces decrement, cap plane drawn where the stencil is non-zero) in the cap colour; ghost by fading the original materials to `opacity` with `depthWrite` off and adding a fresnel edge material; isolate by lerping other materials' colour toward dark grey and lowering their saturation; highlight by emissive colour (pulse at 1.5 Hz when set).
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(render): cutaway, ghost, isolate and highlight reveals`.

### Task 10: Mechanism checks in validate_scene

**Files:**
- Create: `src/scene/mechanism-lint.ts`
- Modify: `src/scene/validate.ts`
- Test: `test/scene/mechanism-lint.test.ts`

**Interfaces:**
- Consumes: `kitMechanism`, `valveLift`, `pistonTravel`, `crankAngleAt`
- Produces: `mechanismErrors(scene: Scene): ValidationError[]` and `mechanismWarnings(scene: Scene): ValidationError[]`

Checks:
- **Interference (error):** for each `valve-piston` pair, sample the cycle every 1°: gap = `deck.clearanceAtTdcM + pistonTravel(θ) − valveLift(θ) · cos(valveAngle)`; below `minGapM` (1 mm) fails with the crank angle, the first scene time it happens and both part labels ("The intake valve hits the piston at 12° after TDC (first at 0.53 s): lower the lift or the compression").
- **Valve timing sanity (error):** intake must close after BDC, exhaust must open before BDC, and the two windows overlap by less than 90°.
- **Readable speed (warning):** a shot that shows labels or arrows anchored on a moving kit part while the on-screen crank turns faster than 120 rpm (two turns a second).
- **Missing slow-motion context (warning):** `realRpm` set while the on-screen rpm is lower by more than 10× and no overlay mentions speed (until the `speed` overlay arrives in part 3, the message suggests a `text` overlay such as "1/100 speed").

- [ ] **Step 1: Write the failing tests**: defaults pass; `liftMm: 12, compression: 13` fails with `hits the piston`; labels on `piston` at 600 rpm warn `too fast to follow`; `intakeCloseAbdc: -30` fails.
- [ ] **Step 2:** Run `npx vitest run test/scene/mechanism-lint.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement and wire into `validateScene` (errors join `errors`, warnings join `warnings`).
- [ ] **Step 4:** Run it plus `npx vitest run test/scene`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(scene): mechanism checks`.

### Task 11: Labels that follow a part

**Files:**
- Modify: `src/scene/schema.ts` (`AnchorSchema` object variant: optional `node`), `render-page/overlays.ts` (`project` uses the node's world position, given by `main.ts` each frame), `src/scene/validate.ts` (node exists, same lookup as Task 9)
- Test: additions to `test/runtime/overlays.test.ts`, `test/render/kit.test.ts`

- [ ] **Step 1: Write the failing tests**: an anchor `{ "object": "engine", "node": "piston" }` parses; in a render, a label on `piston` is drawn lower at 180° than at 0° (compare the label box's y in two frames by its pixels); `"node": "pistn"` fails validation listing the part names.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement (`offset`, when given with `node`, is in metres from the node).
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(overlays): anchors on parts inside a model`.

### Task 12: The workshop look

**Files:**
- Create: `styles/workshop.json`
- Modify: `test/style/style.test.ts`
- Test: `test/style/style.test.ts`

Content (from the spec): `fidelity: photoreal` with `engineered` kit parts allowed; dark graphite studio `sweep` world with a ground; `lights` default: soft overhead key `{ direction: [-0.3, -1, -0.4], color: "#fff1e0", intensity: 2.2, softness: 0.35 }`, cool rim `{ direction: [0.6, -0.2, 0.8], color: "#9cc8ff", intensity: 1.2 }`; `toneMapping: AgX`; shallow depth of field and slow deliberate moves in `scenery.framing`; graphics accent amber `#F2A33A`; palette with the colour code: `air: #4DA3FF`, `mix: #F2A33A`, `exhaust: #7A6A5C`, `oil: #D4A017`, `coolant: #2BB3A3`, `heat: #E2412B`, `cut: #c9452e`, plus `graphite: #23262B` and `steel: #A9B0B7`; rules: every machine part comes from the kit; one reveal per idea; label at most three parts at a time; the camera never moves while a cutaway sweeps in.

- [ ] **Step 1: Write the failing test**: `style_list` includes `workshop`; it parses; its fidelity is `photoreal`; its palette has the seven colour-code entries; a kit plan item passes `planItemProblem` under it.
- [ ] **Step 2:** Run `npx vitest run test/style`. Expected: FAIL.
- [ ] **Step 3:** Write the style.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit `feat(style): workshop look`.

### Task 13: Skills

**Files:**
- Modify: `plugin/skills/assets/SKILL.md` (kit first for every machine part: `kit_list`, a `kit` plan item, `asset_build_kit`; no brands), `plugin/skills/scene-author/SKILL.md` (new section "Machines from the kit": a `kit` object, its frame and origin, `mechanisms` with rpm keys and `realRpm`, `mechanism_events` and `atEvent`, reveals with one example each, labels on parts with `node`, lights; the four-stroke recipe: outside view → cutaway sweeps in → slow cycle at 20-40 rpm with the stroke named on screen → spark flash cue → speed up to real speed with a "1/100 speed" text before it), `plugin/skills/storyboard/SKILL.md` (mechanism beats: pick the rpm keys so the narration's words land on events, call `mechanism_events`), `plugin/skills/review/SKILL.md` (mechanism checks: the valves open in the right stroke, nothing passes through anything, labels sit on the right part, readable speed), `plugin/skills/make-short/SKILL.md` (mention `workshop` for how-it-works videos)
- Test: `test/plugin/package.test.ts` (skills still parse; every tool named in a skill exists on the server)

- [ ] **Step 1:** Extend `package.test.ts` so it fails if any `kit_list`, `asset_build_kit` or `mechanism_events` mention lacks a registered tool. Run it: PASS only once the tools exist (they do after Task 5), so first assert the new section headings exist: FAIL.
- [ ] **Step 2:** Write the skill sections.
- [ ] **Step 3:** Run `npx vitest run test/plugin`. Expected: PASS.
- [ ] **Step 4:** Commit `docs(skills): machines from the kit`.

### Task 14: End-to-end four-stroke Short, README

**Files:**
- Create: `examples/four-stroke/scene.json` (about 30 s: outside view on the workshop sweep, cutaway of the crankcase, cylinder and head, a slow cycle with the four strokes labelled and the spark cue, a ghost of the head over the valves, then speed-up), `scripts/e2e-mechanism.ts`
- Modify: `package.json` (`"e2e:mechanism": "node scripts/e2e-mechanism.ts"`), `README.md` (a "Machines from the kit" section and the `workshop` row in the styles table)

- [ ] **Step 1:** Write `scripts/e2e-mechanism.ts` on the model of `scripts/e2e-craft.ts`: create a project, placeholder voice, style `workshop`, a `kit` plan item, `asset_build_kit`, save the example scene, `validate_scene` (must be ok), three preview frames, a draft render. It prints the MP4 path.
- [ ] **Step 2:** Run `SHORTSMITH_ALLOW_SOFTWARE=1 npm run e2e:mechanism`. Expected: exits 0 with `out/draft.mp4` written. Look at the preview frames: engine visible, shadows on the sweep, the cutaway cap visible, labels on the right parts.
- [ ] **Step 3:** Run the whole suite once: `SHORTSMITH_ALLOW_SOFTWARE=1 npx vitest run` and `npm run typecheck`. Expected: all pass.
- [ ] **Step 4:** Commit `feat: four-stroke example and e2e`, push the branch.
