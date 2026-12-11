# Quality gate, part A (the gate, honest stop, framing helper) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The server measures every gated preview frame, demands a per-frame scorecard from Codex, and locks scene approval and the final render until both pass (three self-fix rounds, then an honest report; the person can override in chat). Hand-built machines are refused at the plan in real videos, and a `frame` camera shot fills the tall frame by itself.

**Architecture:** The render page gains a `measure(t, subjects)` call that renders a flat ID pass beside the frame and returns per-object pixel statistics plus geometry for the floating test. Pure Node functions (`src/gate/checks.ts`) turn those statistics into pass/fail checks with plain messages. `preview_frames` always renders the server-chosen gated frames and writes `previews/quality.json`; `review_frames` writes `previews/scorecard.json`; `src/gate/lock.ts` decides whether the scene may be approved or finally rendered, counting failed rounds in `state.json`. Part B (materials, darker look, Blender builds, references) is a separate plan.

**Tech Stack:** TypeScript (Node 22 type stripping, `erasableSyntaxOnly`), zod 4, three.js 0.187 in headless Chromium (Playwright), Vitest, MCP SDK.

**Spec:** `docs/superpowers/specs/2026-12-10-quality-gate-and-real-parts-design.md` (sections 0, 1, 2, 3, 7, 8; build steps 1 and 2).

## Global Constraints

- Free and local only; no new downloads in this plan.
- The gate adds no approval form: it works between Codex and the server.
- Frames stay byte-identical for the same inputs; the ID pass must not change the colour frame.
- Override only on the person's words in chat: `gate_override` takes their words verbatim; skills say Codex never overrides on its own.
- Retry budget 3 failing `review_frames` rounds per scene; resets when the assets or storyboard step becomes a draft again.
- Craft checks (Fill, Contrast, Floating, Captions clear, Void; scorecard Q3, Q4, Q6) for every video. Realism checks (Surface detail, Detail for distance; Q1, Q2, Q5) only for real videos: style `fidelity: photoreal`, or the asset plan has a `kit` item or a machine subject/name.
- Gated frames are chosen by the server: the middle of every camera shot, the end of every reveal's ease-in, the middle of every label/arrow overlay; deduplicated within 0.2 s, at most 16; Codex may add up to 12 of its own.
- Hand-built (procedural, author, blender) machine items are refused at the plan in real videos; `offStyle` does not pass them; supporting props (stand, spanner, wrench, gauge, tool, bench, jack, ramp) stay allowed.
- Never alter a video Codex made. Calibration copies files into `test/fixtures/gate/`; the originals stay untouched.
- Commits end with the two attribution lines.

## Review Focus

1. **A video with no 3D subject at all** (only a backdrop and overlays, e.g. a title card): checks must not divide by zero or fail Fill forever; a frame with no subjects passes Fill and is reported as "no subject".
2. **Codex re-renders previews with different times after scoring**: the scorecard must be tied to the frame hashes, so a scorecard for old frames never unlocks new ones. Test in Task 6.
3. **The scene changes after the gate passed** (one more tweak): the pass is keyed by the scene hash, so approval refuses until the gate runs again. Test in Task 6.
4. **An override, then the scene changes**: an override covers only the scene hash it was given for. Test in Task 6.
5. **Objects held, simulated or flying** (attach, physics, path motion above the ground, `floats`): never reported as floating. Test in Task 3.

---

## File map

| File | Responsibility |
|---|---|
| `render-page/measure.ts` (new) | ID pass and per-object statistics for one frame |
| `render-page/main.ts` | `window.shortsmith.measure`, `frame` camera shots resolved at load |
| `src/render/browser.ts` | `Renderer.measure(i, subjects)` |
| `src/gate/types.ts` (new) | `FrameStats`, `Check`, `FrameReport`, `QualityReport`, `Scorecard` |
| `src/gate/checks.ts` (new) | Thresholds and `frameChecks(stats, ctx)` |
| `src/gate/scope.ts` (new) | `isRealVideo`, `machineWord`, `subjectIds`, `gateTimes` |
| `src/gate/store.ts` (new) | Read/write `previews/quality.json`, `previews/scorecard.json`, gate state in `state.json` |
| `src/gate/lock.ts` (new) | `assertGatePassed(id, step)` and the round counter |
| `src/render/preview.ts` | Renders gated frames, measures them, writes the report |
| `src/tools/gate.ts` (new) | `review_frames`, `gate_status`, `gate_override` |
| `src/tools/project.ts`, `src/tools/render.ts` | Call the lock before scene approval and the final render |
| `src/project/state.ts` | `gate` field; reset on assets/storyboard draft |
| `src/tools/asset-plan.ts`, `src/style/art.ts` | Honest stop and style steer |
| `src/scene/schema.ts` | `floats` on objects; `frame` camera shot |
| `plugin/skills/*` | Gate, scorecard, honest stop, `frame`, `floats` |
| `test/fixtures/gate/carb-efi/` (new) | Calibration copy of the failed draft (scene + its three models) |

---

### Task 1: Measure a frame (ID pass and statistics)

**Files:**
- Create: `render-page/measure.ts`, `src/gate/types.ts`
- Modify: `render-page/main.ts`, `src/render/browser.ts`
- Test: `test/render/measure.test.ts` (@gpu)

**Interfaces:**
- Produces in `src/gate/types.ts`:
  - `ObjectStats { id: string; share: number /* of frame pixels */; box: [x0, y0, x1, y1] /* fractions */; lumMean: number; lumP05: number; lumP95: number; detail: number /* mean |Laplacian| of luma inside the mask, 0-1 */; triangles: number; textured: boolean; bottomGapM: number | null /* lowest point above the ground or the object below; null when exempt */ }`
  - `FrameStats { time: number; width: number; height: number; subjects: ObjectStats[]; subjectShare: number /* union of subject masks */; background: { lumMean: number }; captionBox: [x0, y0, x1, y1] | null; captionOverlap: number /* share of caption box over subject pixels */ }`
- Produces `Renderer.measure(i: number, subjects: string[]): Promise<FrameStats>`.

- [ ] **Step 1: Write the failing test.** Using `engineScene()`: `measure(30, ['engine'])` returns one subject `engine` with `share` between 0.15 and 0.6, `box` inside [0,1], `triangles > 10000`, `textured === false`, `detail > 0`, `lumP95 > lumP05`; `subjectShare` equals the engine's share within 0.001; measuring twice gives deep-equal results; `frame(30)` is byte-identical before and after a `measure` call; a scene with the engine moved 2 m behind the camera returns `subjects: []` and `subjectShare: 0`.
- [ ] **Step 2:** Run `SHORTSMITH_ALLOW_SOFTWARE=1 npx vitest run test/render/measure.test.ts`. Expected: FAIL (`measure` is not a function).
- [ ] **Step 3: Implement.** In the page: render the colour frame as `renderFrame` does into the out canvas; then, with every material swapped for a `MeshBasicMaterial` of a unique ID colour (8-bit RGB index, no tone mapping, no post, background black, non-subject objects hidden), render the scene once to a non-MSAA `WebGLRenderTarget` with `readRenderTargetPixels`; restore materials and visibility. Luma from the out canvas (`getImageData`, Rec. 709 on sRGB values / 255). `detail` = mean absolute 4-neighbour Laplacian of luma over mask pixels whose 4 neighbours are also in the mask. `textured` = any material of the object has a `map`, `normalMap` or `roughnessMap`. `triangles` from the geometry index counts. `bottomGapM`: world bounding box min y minus the highest of (lights.ground.y or 0) and the top of any other subject whose xz box overlaps; `null` when the object has an active `attach`, a physics body, `floats`, or a `path` motion whose current y is above its first point's y. Caption box from the caption layout (`render-page/captions.ts`) at this time, else null. Expose `window.shortsmith.measure(t, subjects)`; `Renderer.measure` calls it at `i / fps`.
- [ ] **Step 4:** Run the test. Expected: PASS. Then `SHORTSMITH_ALLOW_SOFTWARE=1 npx vitest run test/render`. Expected: PASS (no frame changed).
- [ ] **Step 5: Commit** `feat(render): measure a frame for the quality gate`.

### Task 2: Scope and gated frames

**Files:**
- Create: `src/gate/scope.ts`
- Test: `test/gate/scope.test.ts`

**Interfaces:**
- Produces:
  - `MACHINE_WORDS: string[]` (carburettor/carburetor/carb, injector, throttle body, intake, manifold, ecu, engine, cylinder, piston, crankshaft, camshaft, valve, gearbox, transmission, clutch, sprocket, chain, brake, caliper, disc, fork, shock, suspension, radiator, exhaust, muffler, turbo, pump, alternator, starter, motor, wheel hub) and `PROP_WORDS: string[]` (stand, spanner, wrench, socket, torque wrench, gauge, tool, screwdriver, bench, jack, ramp, rag, bucket).
  - `machineWord(name: string, tags?: string[]): string | null` (word match, plural-tolerant; a PROP word wins)
  - `isRealVideo(style: Style | null, plan: AssetsFile | null): boolean`
  - `subjectIds(scene: Scene): Promise<string[]>`: objects with `asset` or `kit`, minus ground-tagged or wide-flat ground models (same rules as `groundRule`) and HDRI assets.
  - `gateTimes(scene: Scene): number[]`

- [ ] **Step 1: Write the failing tests:** `machineWord('Motorcycle float-bowl carburetor cutaway')` is `'carburetor'`; `machineWord('Paddock stand for the engine')` is null; `machineWord('EFI control unit', ['ecu'])` is `'ecu'`; `isRealVideo` is true for `workshop`, true for `clean-studio` with a kit item in the plan, false for `storybook` with a duck; `gateTimes` for a scene with shots [0-4], [4-10], a cutaway reveal start 3 end 4.2 and a label 5-7 gives `[2, 4.2, 6, 7]` sorted, deduplicated within 0.2 s, capped at 16; `subjectIds` leaves out a `custom` sweep and a ground-tagged asset.
- [ ] **Step 2:** Run `npx vitest run test/gate/scope.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as above; reuse `GROUND_TAGS` and the wide-flat rule from `src/scene/lights.ts` (export a shared `isGroundAsset(meta, transform, groundY)`).
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit** `feat(gate): which videos and frames the gate covers`.

### Task 3: The checks

**Files:**
- Create: `src/gate/checks.ts`
- Test: `test/gate/checks.test.ts`

**Interfaces:**
- Consumes `FrameStats` (Task 1).
- Produces:
  - `Check { name: 'fill' | 'floating' | 'contrast' | 'captions' | 'void' | 'surface' | 'detail'; pass: boolean; value: number; limit: number; object?: string; message?: string }`
  - `FrameReport { time: number; file: string; sha256: string; checks: Check[]; pass: boolean }`
  - `THRESHOLDS = { fillShare: 0.25, fillHeight: 0.4, floatGapM: 0.02, contrast: 0.12, tonalRange: 0.25, captionOverlap: 0.15, surfaceDetail: <calibrated in Task 8>, trianglesPerShare: <calibrated in Task 8> }`
  - `frameChecks(stats: FrameStats, opts: { real: boolean; blackShare: number; heroId?: string }): Check[]`

- [ ] **Step 1: Write the failing tests** with synthetic `FrameStats`: a subject with share 0.05 fails `fill` naming the object and the share ("covers 5% of the frame"); a frame with no subjects passes `fill` with message "no subject"; `bottomGapM: 0.3` fails `floating` ("hangs 30 cm above what is under it: rest it on something, attach it, or give it floats with a reason"); `bottomGapM: null` passes; subject lum 0.85 vs background 0.88 fails `contrast` ("white on white"); `captionOverlap: 0.4` fails `captions`; `blackShare: 0.5` fails `void`; with `real: false`, `surface` and `detail` are absent; with `real: true`, `textured: false` and the hero over 30% of the frame fails `detail` ("untextured close-up"); every failing check has a message that says what to change.
- [ ] **Step 2:** Run `npx vitest run test/gate/checks.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `frameChecks`; the hero is the subject with the largest share unless `heroId` is given. Surface detail and triangles-per-share limits start at placeholder values; Task 8 sets them.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit** `feat(gate): measured checks with plain fixes`.

### Task 4: `floats` on objects

**Files:**
- Modify: `src/scene/schema.ts` (`ObjectSchema.floats: z.string().min(3).optional()`, documented: a reason the object hangs in the air, e.g. "exploded view")
- Test: `test/scene/floats.test.ts`

- [ ] **Step 1: Failing test:** an object with `floats: "exploded view"` parses; `floats: ""` fails with "say why".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Add the field (Task 1's page code already reads it once present; if Task 1 used a placeholder, wire it here).
- [ ] **Step 4:** Run, plus `npx vitest run test/scene`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(scene): floats, a reason for an object in mid-air`.

### Task 5: Quality report in `preview_frames`

**Files:**
- Create: `src/gate/store.ts`
- Modify: `src/render/preview.ts`, `src/tools/render.ts`
- Test: `test/gate/preview-gate.test.ts` (@gpu)

**Interfaces:**
- Produces:
  - `QualityReport { sceneHash: string; real: boolean; frames: FrameReport[]; pass: boolean; createdAt: string }`
  - `readQuality(id): Promise<QualityReport | null>`, `writeQuality(id, r)`
  - `previewFrames(id, times)` now renders `gateTimes(scene) ∪ times` and returns `{ files, gated: number[], quality: { pass, failing: { time, file, checks: Check[] }[] }, ... }`.

- [ ] **Step 1: Failing test:** a project with `engineScene()` (no style) and `preview_frames` at `[1]`: files include the gated shot middle; `previews/quality.json` exists with the current `scene.json` hash and one `FrameReport` per file with `sha256` of the PNG; the same project with the engine scaled to 0.2 fails `fill` and `quality.pass` is false.
- [ ] **Step 2:** Run `SHORTSMITH_ALLOW_SOFTWARE=1 npx vitest run test/gate/preview-gate.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep the existing framing and void outputs. The tool description says: the gated frames are always included; fix failing checks before showing anything to the user; then score the frames with `review_frames`.
- [ ] **Step 4:** Run, plus `npx vitest run test/tools`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(gate): preview_frames measures the gated frames`.

### Task 6: Scorecard, lock, rounds and override

**Files:**
- Create: `src/gate/lock.ts`, `src/tools/gate.ts`
- Modify: `src/project/state.ts` (`gate?: { failedRounds: number; roundsFor?: string; overrides: { at: string; sceneHash: string; what: string; words: string }[] }`; reset `failedRounds` when `markDraft` runs for `assets` or `storyboard`), `src/tools/project.ts` (scene approval calls `assertGatePassed(id, 'scene')`), `src/tools/render.ts` (final render calls it), `src/server.ts`, `test/tools/server.test.ts` (tool lists)
- Test: `test/gate/lock.test.ts`

**Interfaces:**
- Produces:
  - `QUESTIONS = { real: string; reference: string; attached: string; framing: string; materials: string; story: string }` (the six spec questions, verbatim; `real`, `reference`, `materials` only in real videos)
  - `Scorecard { sceneHash: string; frames: { file: string; sha256: string; answers: Record<keyof QUESTIONS, { yes: boolean; evidence: string; fix?: string }> }[]; pass: boolean }`
  - Tool `review_frames { id, frames: [{ file, answers }] }`: refuses unless every gated frame of the latest report is scored, each answer has evidence of at least 12 characters, and every "no" has a `fix`; stores the scorecard; a scorecard with any "no", or a quality report that fails, counts one failed round. Returns `{ pass, roundsLeft, references: string[] (files in references/<style>/, may be empty) }`. After the third failed round it returns `stop: true` and a message telling Codex to report to the person plainly with the frames and what blocks it.
  - Tool `gate_status { id }` (read-only): report, scorecard, rounds, overrides.
  - Tool `gate_override { id, what: 'scene' | 'plan', userWords }`: records the override for the current scene hash (or plan hash). Description: only when the person told you in chat to use it anyway, with their words verbatim; never on your own.
  - `assertGatePassed(id, step: 'scene' | 'render')`: passes when, for the current `scene.json` hash, there is an override, or the quality report passes and the scorecard passes with frame hashes equal to the report's.

- [ ] **Step 1: Failing tests (unit, with report and scorecard files written directly):** approval refuses with no report ("run preview_frames and review_frames first"); refuses with a passing report and no scorecard; refuses when the scorecard's frame hashes differ from the report's; passes when both pass for the current hash; refuses again after `scene.json` changes; an override for hash A does not unlock hash B; three failing `review_frames` calls give `stop: true` and `roundsLeft: 0`; `markDraft(id, 'assets', …)` resets the rounds; `review_frames` refuses a "no" without `fix` and evidence shorter than 12 characters; in a non-real video the `real`, `reference` and `materials` answers are not required.
- [ ] **Step 2:** Run `npx vitest run test/gate/lock.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Draft renders are not locked.
- [ ] **Step 4:** Run, plus `npx vitest run test/tools test/project`. Expected: PASS (update existing tests that approve the scene without previews: give them a passing gate through a test helper `passGate(id)` in `test/helpers/gate.ts`).
- [ ] **Step 5: Commit** `feat(gate): scorecard, lock, three rounds and the person's override`.

### Task 7: Honest stop and style steer at the plan

**Files:**
- Modify: `src/tools/asset-plan.ts` (in `save_asset_plan`), `src/style/art.ts` (export the message)
- Test: `test/gate/plan-stop.test.ts`

- [ ] **Step 1: Failing tests:** in `workshop`, an `author` item "Motorcycle float-bowl carburetor cutaway" with subject `machine` is refused, and with `offStyle` still refused; the message names the kit's types (from `KIT_TYPES`) and says to tell the person the subject cannot be made real yet; in `clean-studio` a plan with a kit item plus a procedural item named "EFI throttle body" labelled subject `prop` is refused; a procedural "paddock stand" passes; in `storybook` a procedural "toy engine" passes; a plan with a kit item under `clean-studio` returns a warning suggesting `workshop`; a `gate_override` with what `plan` lets the refused plan save, noted in the result.
- [ ] **Step 2:** Run `npx vitest run test/gate/plan-stop.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** with `isRealVideo` and `machineWord` (Task 2); the plan hash for overrides is the hash of the items as submitted.
- [ ] **Step 4:** Run, plus `npx vitest run test/style test/kit test/tools`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(gate): honest stop for hand-built machines in real videos`.

### Task 8: Calibration on the failed draft

**Files:**
- Create: `test/fixtures/gate/carb-efi/` (copies of the failed draft's `scene.json`, `style.json`, and the three hand-built model folders from the office PC library; the HDRI replaced by the room environment to keep the fixture small), `test/gate/calibration.test.ts` (@gpu)
- Modify: `src/gate/checks.ts` (`surfaceDetail`, `trianglesPerShare` values)

- [ ] **Step 1:** Copy the files (read-only access to the office PC: `C:\Users\JZJ\shortsmith\videos\motorcycle-carburetor-vs-efi\` and `C:\Users\JZJ\shortsmith\library\<the three ids>\`). Nothing on the PC is changed.
- [ ] **Step 2: Failing test:** the fixture's gated frames at the draft's preview times 12.8 (ECU + throttle body), 16.98 and 28.83: each fails at least one of `fill`, `floating`, `contrast`; the part-1 example (`examples/four-stroke`) under `workshop` at 6.2 s passes `fill`, `floating`, `contrast` and fails `detail` (untextured close-up) as a real video.
- [ ] **Step 3:** Run. Set `surfaceDetail` and `trianglesPerShare` from the measured numbers so the above holds with margin; record the measured values in a comment.
- [ ] **Step 4:** Run `SHORTSMITH_ALLOW_SOFTWARE=1 npx vitest run test/gate`. Expected: PASS.
- [ ] **Step 5: Commit** `test(gate): calibrate on the failed carb-vs-EFI draft`.

### Task 9: `frame` camera shot

**Files:**
- Modify: `src/scene/schema.ts` (`CameraShotSchema` adds `{ type: 'frame', object: string, fill: 0.3-0.95 default 0.7, angle: number default 25 (degrees about Y, 0 = from +Z), elevation: number default 12, clearCaptions: boolean default true, push?: number }`), `src/scene/validate.ts` (unknown object), `render-page/main.ts` (resolve `frame` shots at load into static shots), `src/runtime/evaluate.ts` (treat a resolved `frame` like `static`)
- Test: `test/render/frame-shot.test.ts` (@gpu)

- [ ] **Step 1: Failing test:** the engine scene with a `frame` shot `{ object: 'engine', fill: 0.7 }`: the measured engine box height is 0.7 ± 0.05 of the frame; with captions (`placement: lower`) the box bottom is above the caption line (0.7) minus 0.02; an unknown object fails validation.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** At load: the object's world box at `shot.from`; distance so the box's height and width fit `fill` of the 9:16 frame at the shot's fov; aim point raised so the box centre sits at `(SAFE.top + captionTop) / 2` when `clearCaptions`, else the frame centre.
- [ ] **Step 4:** Run, plus `npx vitest run test/scene test/runtime`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(camera): frame shots that fill the tall frame`.

### Task 10: Skills, end to end, push

**Files:**
- Modify: `plugin/skills/make-short/SKILL.md` (the gate in plain words: never show a draft that has not passed `review_frames`; three rounds, then report; `gate_override` only on the person's words), `plugin/skills/review/SKILL.md` (the scorecard questions, evidence, comparing with references, a "no" must say the fix), `plugin/skills/assets/SKILL.md` (the honest stop and what to say), `plugin/skills/scene-author/SKILL.md` (`frame` shots, `floats`), `scripts/e2e-mechanism.ts` (calls `review_frames` before approving the scene), `test/plugin/package.test.ts`
- Test: `test/plugin/package.test.ts`

- [ ] **Step 1: Failing test:** the skills mention `review_frames`, `gate_status`, `gate_override`, "three rounds", "the person's words", `"frame"`, `floats`.
- [ ] **Step 2:** Run `npx vitest run test/plugin`. Expected: FAIL.
- [ ] **Step 3:** Write the sections; update the e2e to use a `frame` shot for the outside view and to score the frames.
- [ ] **Step 4:** Run `npx vitest run test/plugin`, `SHORTSMITH_ALLOW_SOFTWARE=1 npm run e2e:mechanism` (expected: exit 0; the gate reports the untextured close-ups as a real video, which the e2e overrides with recorded words "e2e test", proving the override path), then the full suite and `npm run typecheck`.
- [ ] **Step 5: Commit** `docs(skills): the quality gate`, push the branch.
