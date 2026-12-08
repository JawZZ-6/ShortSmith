# Shortsmith Plan 1: Render Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local MCP server that takes a hand-written `scene.json` plus library assets and produces preview PNGs and a 1080×1920 30 fps MP4, with per-video project state and user-only step approval.

**Architecture:** This is a Node + TypeScript MCP server (stdio). Pure TypeScript modules handle project state, the scene schema and validation, and the motion/camera math. A static render page runs three.js and the scene runtime. Playwright drives it in headless Chromium on the GPU, one frame per call at `t = i / fps`, and PNG frames are piped to ffmpeg.

**Tech Stack:** Node 22 LTS, TypeScript (ESM), `@modelcontextprotocol/sdk`, `zod`, `three` (pin the latest release at build time, exact version), `playwright` (Chromium), `ffmpeg-static` + `ffprobe-static`, `vite` (to bundle the render page), `vitest`.

**Spec:** `docs/superpowers/specs/2026-12-08-shortsmith-design.md` (approved 2026-12-08, English-only MVP).

**This plan is 1 of 4.** The spec covers four subsystems that can each be tested on their own:
1. **Render core** (this plan): state, scene schema, runtime, renderer, encoder, captions, MCP tools.
2. Narration: TTS provider interface, ElevenLabs, Whisper alignment, `narrate`, cost gating.
3. Asset library and providers: `asset_*` tools, Poly Haven, Meshy, baked procedural assets, contact sheet.
4. Skills and packaging: the six skills, `plugin.json`/`mcp.json`, Codex install, end-to-end checkpoints.

**Where it runs:** This must run on the owner's Windows PC (AMD RX 9070), not in a cloud container, because GPU rendering is the point. Repo: a new git repo `shortsmith` (location chosen at execution).

## Global Constraints

- Output: 1080×1920, 30 fps, H.264 (`libx264`, `yuv420p`, CRF 18) + AAC, MP4, 30-60 s.
- Deterministic: frame `i` is rendered at `t = i / fps`. Nothing reads `Date.now`, `performance.now` or unseeded `Math.random` during render.
- Workspace root defaults to `~/shortsmith/` and is configurable via env `SHORTSMITH_HOME`. It holds `library/` and `videos/<slug>/`.
- Steps, in order: `script, narration, storyboard, assets, scene, render`. Status per step: `pending | draft | approved | stale`.
- A tool for step N refuses unless step N-1 is `approved`. Re-approving a changed step sets every later non-pending step to `stale`.
- Approval must come from the user, never from the model alone (see Task 8).
- Units: metres, Y-up, -Z forward. Asset refs in scenes are `lib:<asset-id>`.
- Language is a per-video setting; the MVP accepts only `en`.
- No API keys in the repo; read them from env.
- All file paths go through `node:path`. The code must work with Windows paths containing spaces.

## Review Focus

1. **The GPU silently falls back to software rendering.** Headless Chromium can quietly use SwiftShader. The renderer must detect the WebGL renderer string and report it in tool results. `render_video` warns when it isn't the GPU (Task 5).
2. **The scene references a missing or corrupt `.glb`.** This must fail in `validate_scene` with the asset id and path, not as a blank frame or a hang (Tasks 2, 5).
3. **Scene times are outside the video duration, or a shot has zero length.** Validation rejects these with the shot id (Task 2).
4. **A render is interrupted or fails halfway.** No partial `final.mp4` is left behind. The temp output is written to `final.partial.mp4` and renamed only on success (Task 6).
5. **The workspace path contains spaces or non-ASCII characters** (e.g. `C:\Users\JZJ Name\`). This is tested in state and encoder tests (Tasks 1, 6).

---

### Task 1: Scaffold + project state

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `src/config.ts`, `src/project/state.ts`
- Test: `test/project/state.test.ts`

**Interfaces:**
- Produces:
  - `type Step = 'script'|'narration'|'storyboard'|'assets'|'scene'|'render'`; `const STEPS: Step[]` in that order
  - `type StepStatus = 'pending'|'draft'|'approved'|'stale'`
  - `interface ProjectState { id: string; language: 'en'; createdAt: string; steps: Record<Step, { status: StepStatus; inputHash?: string; updatedAt?: string }> }`
  - `workspaceRoot(): string` (env `SHORTSMITH_HOME` or `~/shortsmith`), `projectDir(id): string`
  - `createProject(name: string): Promise<ProjectState>` (slugifies the name, unique, writes `videos/<slug>/state.json`)
  - `loadProject(id): Promise<ProjectState>`, `markDraft(id, step, inputHash): Promise<ProjectState>`, `approveStep(id, step): Promise<ProjectState>`, `assertCanRun(state, step): void` (throws `StepOrderError`)

- [ ] **Step 1: Write the failing tests**
  - `createProject('Duck Pond!')` → id `duck-pond`; the second call → `duck-pond-2`; all steps are `pending`.
  - `assertCanRun(state, 'scene')` throws `StepOrderError` naming `assets` while `assets` isn't `approved`. `assertCanRun(state,'script')` never throws.
  - Approve `script..scene`. Then `markDraft(id,'narration',h2)` with a new hash, then `approveStep(id,'narration')` → `storyboard,assets,scene` become `stale`, and `render` stays `pending`.
  - `approveStep` on a `pending` step throws (only `draft`/`stale` can be approved).
  - With `SHORTSMITH_HOME` set to a temp dir containing a space and `é`, the full round trip works.
- [ ] **Step 2: Run** `npx vitest run test/project` → Expected: FAIL (module not found)
- [ ] **Step 3: Implement** `src/config.ts` and `src/project/state.ts`. Write via temp file + rename so `state.json` is never half-written.
- [ ] **Step 4: Run** `npx vitest run test/project` → Expected: PASS
- [ ] **Step 5: Commit** `feat: project state and step gating`

### Task 2: Scene schema + validation

**Files:**
- Create: `src/scene/schema.ts`, `src/scene/validate.ts`, `src/library/read.ts`
- Test: `test/scene/validate.test.ts`, fixtures in `test/fixtures/` (`library/box-01/{model.glb,meta.json}`, generated once by a script `scripts/make-fixture-glb.ts` using `GLTFExporter` on a 1 m box)

**Interfaces:**
- Consumes: `projectDir`, `workspaceRoot` (Task 1)
- Produces:
  - `SceneSchema` (zod) and `type Scene`. The fields are exactly those in spec §6.5: `version: 1`, `format {width,height,fps,duration}`, `environment {hdri?, exposure, fog?}`, `objects[] {id, asset? | custom?, transform {position, rotation?, scale?}, motion?[], animation? {clip, loop}, params?}`, `camera[] {shot, from, to, type, ...}`, `post?`, `captions? {style, source}`, `audio? {narration?, music? {file, gain}}`
  - Motion types: `path {points[][3], from, to, ease: 'linear'|'in'|'out'|'inOut'}`, `bob {amplitude, period}`, `rotate {axis:'x'|'y'|'z', speed}`, `scale {from, to, start, end}`, `fade {from, to, start, end}`, `lookAt {target}`. Camera types: `static {position, lookAt}`, `orbit {target, distance, fov, speed?, height?}`, `dolly {fromPos, toPos, lookAt, fov}`, `follow {target, offset, fov}`, `crane {target, fromHeight, toHeight, distance, fov}`.
  - `AssetMeta` type per spec §6.3; `readAsset(id): Promise<{meta: AssetMeta; modelPath: string}>`
  - `validateScene(projectId): Promise<{ ok: boolean; errors: { path: string; message: string }[] }>`
- [ ] **Step 1: Write failing tests**, one per rule, each asserting the `errors[].path` and that the message contains the stated text:
  - valid fixture scene → `ok: true`
  - `asset: 'lib:nope'` → path `objects[0].asset`, message contains `nope`
  - an asset with an unreadable/truncated `model.glb` → message contains `corrupt`. Check: the file starts with `glTF` magic and its declared length equals the file size.
  - camera shot `to > format.duration` → message contains the shot id
  - shot `from === to` → message contains `zero length`
  - camera shots overlapping or leaving a gap → message contains both shot ids
  - `path` motion with fewer than 2 points → error
  - `custom` object in the MVP → message `custom objects arrive in phase 2`
  - `lookAt`/`target` naming an unknown object id → error
- [ ] **Step 2: Run** `npx vitest run test/scene` → FAIL
- [ ] **Step 3: Implement** the schema, `readAsset` and `validateScene`. Zod handles shape. Cross-field checks are run as a separate pass.
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: scene schema and validation`

### Task 3: Motion and camera math (pure)

**Files:**
- Create: `src/runtime/evaluate.ts`, `src/runtime/ease.ts`
- Test: `test/runtime/evaluate.test.ts`

**Interfaces:**
- Consumes: `Scene` (Task 2)
- Produces: `evaluateScene(scene: Scene, t: number): FrameState`, where `FrameState = { objects: Record<string, { position: [n,n,n]; quaternion: [n,n,n,n]; scale: [n,n,n]; opacity: number; clipTime?: number }>; camera: { position: [n,n,n]; target: [n,n,n]; fov: number; shot: string } }`. Uses three's math classes only (`Vector3`, `Quaternion`, `CatmullRomCurve3`), with no renderer.

- [ ] **Step 1: Write failing tests** (tolerance 1e-6):
  - `path` from (0,0,0) to (2,0,0), `linear`, from 0 to 2: t=1 → x=1. t=-1 → clamps to start. t=5 → clamps to end.
  - `bob` amplitude 0.1, period 2: t=0.5 → y = base + 0.1
  - `fade` 1→0 over 0..1: t=0.25 → opacity 0.75
  - motions stack: `path` + `bob` both apply
  - `orbit` distance 2 around the origin, speed 0: camera is 2 m from the target, `fov` passes through
  - shot selection: at t = boundary, the later shot wins
  - `evaluateScene(scene, t)` called twice with the same input gives deep-equal output (determinism)
  - `animation.loop` clip of 1.5 s at t=2 → `clipTime` 0.5
- [ ] **Step 2: Run** `npx vitest run test/runtime` → FAIL
- [ ] **Step 3: Implement** `evaluateScene`. Paths with >2 points use centripetal `CatmullRomCurve3`, parameterized by arc length. `lookAt` motion sets the quaternion toward the target's evaluated position.
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: deterministic motion and camera evaluation`

### Task 4: Render page (browser runtime)

**Files:**
- Create: `render-page/index.html`, `render-page/main.ts`, `render-page/captions.ts`, `vite.config.ts` (builds to `dist/render-page/`)
- Test: covered by Task 5's browser tests

**Interfaces:**
- Consumes: `evaluateScene` (Task 3), `Scene`
- Produces: on `window`: `shortsmith.load(scene: Scene, assetUrls: Record<string,string>, words?: Word[]): Promise<{ webglRenderer: string }>` and `shortsmith.renderFrame(i: number): Promise<void>` (draws frame `i` at `t=i/fps`, with captions composited in the same canvas). `Word = { text: string; start: number; end: number }`.

- [ ] **Step 1: Implement** the page. Set `WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })`, size from `format`, `ACESFilmicToneMapping`, sRGB output. Load HDRI via `RGBELoader` and use it as the PMREM environment. Load assets with `GLTFLoader`; animation clips are set by `mixer.setTime(clipTime)`, never by `update(dt)`. Post-processing uses `EffectComposer` with `UnrealBloomPass` when `post.bloom` is set. `load` returns `gl.getParameter(UNMASKED_RENDERER_WEBGL)`.
- [ ] **Step 2: Implement captions** in `captions.ts`. Words are grouped into lines of at most 3 words or 18 characters, broken with `Intl.Segmenter('en', {granularity:'word'})`. The active word is highlighted. Text is bold Noto Sans (bundled woff2), centered at 70% of the frame height, with a black stroke. The style is `bold-center` only for the MVP.
- [ ] **Step 3: Build** `npx vite build` → Expected: `dist/render-page/index.html` exists
- [ ] **Step 4: Commit** `feat: three.js render page with captions`

### Task 5: Playwright renderer + previews

**Files:**
- Create: `src/render/browser.ts`, `src/render/preview.ts`
- Test: `test/render/browser.test.ts` (tagged `@gpu`, run with `npx vitest run test/render`)

**Interfaces:**
- Consumes: the render page (Task 4), `readAsset`, `validateScene` (Task 2)
- Produces:
  - `openRenderer(projectId): Promise<Renderer>`, `Renderer = { webglRenderer: string; isSoftware: boolean; frame(i: number): Promise<Buffer /*PNG*/>; close(): Promise<void> }`
  - `previewFrames(projectId, times: number[]): Promise<{ files: string[]; webglRenderer: string; warning?: string }>` → writes `previews/t<seconds>.png`

- [ ] **Step 1: Write failing tests:**
  - `previewFrames(fixture, [0, 1.5])` writes 2 PNGs, each 1080×1920 (read the PNG header)
  - rendering frame 45 twice gives byte-identical PNGs (same machine)
  - the box fixture is visible: the center pixel differs from the corner pixel
  - `isSoftware` is true when `webglRenderer` matches `/SwiftShader|llvmpipe|Software/i`, and the `warning` then reads `Rendering on CPU (SwiftShader); expect slow renders. Check GPU drivers.`
  - a corrupt asset → rejects with the asset id in the message within 30 s (no hang)
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement.** Serve `dist/render-page` and the asset files from a local `http.createServer` on port 0. Asset URLs map `lib:<id>` to `/assets/<id>/model.glb`. Launch Chromium with `headless: true` and args `['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist']` on Windows (`--use-angle=default` elsewhere). Set the viewport to the scene size with `deviceScaleFactor` 1. `frame(i)` calls `renderFrame(i)`, then `canvas.toDataURL('image/png')`.
- [ ] **Step 4: Run** `npx vitest run test/render` on the owner's PC → PASS, and the logged `webglRenderer` contains `AMD` or `Radeon`.
- [ ] **Step 5: Commit** `feat: headless GPU renderer and preview frames`

### Task 6: Encoder + `renderVideo`

**Files:**
- Create: `src/render/encode.ts`, `src/render/video.ts`
- Test: `test/render/video.test.ts`

**Interfaces:**
- Consumes: `openRenderer` (Task 5), `Scene`
- Produces: `renderVideo(projectId, onProgress?: (done: number, total: number) => void): Promise<{ file: string; durationSec: number; webglRenderer: string; warning?: string }>`

- [ ] **Step 1: Write failing tests** (use a 2 s fixture scene for speed):
  - output `out/final.mp4`; `ffprobe` gives width 1080, height 1920, `r_frame_rate` 30/1, codec h264, pix_fmt yuv420p, duration 2.0 ± 0.05
  - with `audio.narration` (fixture 2 s sine wav) → there is an AAC stream. With `music` gain -18, the music volume sits under the narration (sidechain ducking applied: assert the filter graph string contains `sidechaincompress`)
  - no audio in the scene → a silent AAC track is still present (YouTube-friendly)
  - an error thrown at frame 30 → no `final.mp4`, no `final.partial.mp4`, and the error propagates
  - `onProgress` is called with `total` = 60
  - workspace path with a space → works
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement.** Spawn ffmpeg with `-f image2pipe -framerate 30 -i -` (frames written to stdin, respecting backpressure) plus the audio inputs, `-c:v libx264 -crf 18 -pix_fmt yuv420p -c:a aac -b:a 192k -shortest -movflags +faststart`, writing `final.partial.mp4`. Rename on success.
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: MP4 encoding with audio mix`

### Task 7: MCP server + tools

**Files:**
- Create: `src/server.ts`, `src/tools/project.ts`, `src/tools/scene.ts`, `src/tools/render.ts`
- Test: `test/tools/server.test.ts` (an in-memory client from the MCP SDK)

**Interfaces:**
- Consumes: everything above
- Produces MCP tools (names exact):
  - `project_create({ name }) → { id, dir }`
  - `project_status({ id }) → ProjectState`
  - `approve_step({ id, step })` (Task 8 behavior)
  - `validate_scene({ id }) → { ok, errors }` (marks `scene` as `draft` with the hash of `scene.json` when ok)
  - `preview_frames({ id, times }) → { files, webglRenderer, warning? }` (needs `assets` approved)
  - `render_video({ id }) → { file, durationSec, webglRenderer, warning? }` (needs `scene` approved; marks `render` as `draft`; sends progress notifications)

- [ ] **Step 1: Write failing tests:** list the tools → exactly the six names above. `render_video` on a new project → error result whose text contains `scene` and `approved`. `validate_scene` on the fixture → ok, and the `scene` status becomes `draft`.
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement** with `McpServer` + `StdioServerTransport` and zod input schemas. Tool errors are returned as `isError` results, never thrown to the transport. Entry point: `bin/shortsmith-mcp.js`.
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: MCP server with render-core tools`

### Task 8: User-only approval

**Files:**
- Modify: `src/tools/project.ts`
- Create: `docs/codex-setup.md`
- Test: `test/tools/approve.test.ts`

**Interfaces:**
- Consumes: `approveStep` (Task 1); the MCP SDK `server.server.elicitInput`
- Produces: `approve_step` behavior:
  - If the client supports elicitation: ask the user `Approve <step> for <id>?` with a boolean `approve` field. Approve only on `action: 'accept'` and `approve: true`; otherwise return `Not approved by user`.
  - If not: return an error explaining the fallback, unless the server was started with `--approval=client` (meaning Codex is configured to require user approval for this tool, documented in `docs/codex-setup.md`). In that mode the call itself counts as the approval.

- [ ] **Step 1: Write failing tests** with a test client: elicitation accept+true → `approved`. Accept+false → still `draft`. Decline → still `draft`. No elicitation capability and no flag → error containing `--approval=client`. With the flag → `approved`.
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**, and write `docs/codex-setup.md`: register the stdio server in Codex `config.toml`, set `SHORTSMITH_HOME`, and configure per-tool approval. **First check Codex's current docs** for elicitation and per-tool approval support, and record what you found at the top of the doc.
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: user-only step approval`

### Task 9: End-to-end smoke on the owner's PC

**Files:**
- Create: `examples/duck-pond/scene.json` (box + sphere fixture assets, an HDRI fetched once from Poly Haven into `test/fixtures/library/` with its CC0 license recorded in `meta.json`, 8 s, two shots: `orbit` then `dolly`, captions from a fixture `words.json`)
- Create: `scripts/smoke.ts`

- [ ] **Step 1: Write** `scripts/smoke.ts`. It creates a project, marks steps 1-4 approved directly via `state.ts` (for smoke only), copies the example, then runs validate → approve scene (direct) → preview at [0, 4] → render.
- [ ] **Step 2: Run** `npx tsx scripts/smoke.ts` → Expected: it prints the `webglRenderer` (Radeon), no warning, the MP4 path, and a render time under 60 s for 8 s of video.
- [ ] **Step 3: Check by eye:** open the previews and the MP4. Lighting comes from the HDRI, captions are readable, and nothing is clipped. Record the render time in `docs/perf.md`.
- [ ] **Step 4: Commit** `chore: end-to-end smoke example`
