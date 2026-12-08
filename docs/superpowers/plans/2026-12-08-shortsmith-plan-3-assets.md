# Shortsmith Plan 3: Asset Library and Providers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Step 4 of the pipeline. The model searches the shared library, downloads free CC0 assets from Poly Haven, generates specific objects with text-to-3D (Meshy, paid, quoted first), and bakes simple procedural objects. Every import is normalized. The step has a two-part checkpoint: the user approves the asset plan with its cost, then the contact sheet.

**Architecture:** One isolated "bakery" Chromium page (offline context, every request blocked, script injected, time-limited) does all three.js work on the Node side's behalf: normalize imported glTF/GLB (pivot at base, metres, textures ≤ 2K) and re-export with GLTFExporter, bake procedural code, render thumbnails, compose the contact sheet, and inspect GLBs for tests. Library writes are atomic (temp folder + rename). Providers (Poly Haven, Meshy) take an injectable `fetch`. The asset plan lives in `assets.json` next to the list of assets the video uses; its approval is recorded in `state.json.assetPlan`.

**Tech Stack:** Plan 1-2 stack (Playwright Chromium, three 0.187, vite, zod, MCP SDK). No new runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-12-08-shortsmith-design.md` (§5 step 4, §6.2 Assets, §6.3, §8). Research notes (2026-12-08) are copied into the tasks below.

**Builds on Plan 2** (branch `feat/narration`): `prepareStep`, `draftFromFiles`, `stepInputs('assets') = ['assets.json']`, `confirmSpend`, `record`, `askUserYesNo`, `supportsFormElicitation`, `writeProjectFile`, `chromiumArgs`, `readAsset`, `AssetMetaSchema`, `assetDir`.

## Global Constraints

- Library layout `library/<asset-id>/{model.glb | scene.hdr, meta.json, thumb.png, source.js?}`; ids are slugs `<name>-NN` (`assertSafeId`).
- Normalized models: metres, Y-up, -Z forward (recorded; not auto-detected), pivot at the base centre (bbox min y = 0, x/z centred), textures capped at **2048** px.
- `meta.json` gains `thumb: 'thumb.png'` and `stats: { height_m, width_m, depth_m, triangles }`. `license` is always set: Poly Haven `CC0-1.0`; Meshy `Meshy output: owned by you on a paid plan (CC BY 4.0 on the free plan)`; procedural `CC0-1.0`.
- Poly Haven: keyless; every request sends `User-Agent: shortsmith/0.1 (+https://github.com/shortsmith)`. Use `/search?q=<lowercased, ≤100 chars>&t=<type>&limit=`, `/info/{id}` (type 0 = HDRI, 1 = texture, 2 = model), `/files/{id}`. Models: `gltf.<res>.gltf = {url, md5, size, include: {relPath: {url, md5, size}}}`; HDRIs: `hdri.<res>.hdr = {url, md5, size}`. Verify md5 of every download. Default resolution `2k`. Textures (type 1) are refused in v1.
- Meshy (docs.meshy.ai, checked 2026-12-08): `POST https://api.meshy.ai/openapi/v2/text-to-3d` with `Authorization: Bearer <MESHY_API_KEY>`, one-call body `{ prompt (≤800), ai_model, should_texture: true, texture_model, enable_pbr, target_formats: ['glb'], origin_at: 'bottom' }` → 202 `{ id }`; poll `GET /openapi/v2/tasks/{id}` honouring `Retry-After` (default 5 s) until `SUCCEEDED | FAILED | CANCELED`; result `output.model_urls.glb`; `consumed_credits`. Qualities: `draft` = `meshy-6-lite` + texture `meshy-6-lite` (15 credits), `standard` = `meshy-7.5` + texture `meshy-7` (30), `high` = `standard` + `geometry_resolution: '2k'` + `enable_pbr` (35). USD per credit **0.02** (Pro plan $20 / 1,000 credits; Meshy publishes no per-credit price), override `MESHY_USD_PER_CREDIT`. Never retry a create on 5xx (it may have been created); retry once on 429.
- No paid call in tests: Meshy is mocked; one `@live` test needs `MESHY_API_KEY` **and** `SHORTSMITH_LIVE=1`.
- Paid generation needs: the asset plan approved by the user, the prompt listed as a `generate` item in that plan, `confirmSpend` → ok, and the budget. Cost is recorded only after the GLB is installed.
- Model-written procedural code never runs in Node and never with network: bakery context `offline: true`, `page.route('**/*')` aborts, `--host-resolver-rules=MAP * ~NOTFOUND`, 20 s limit, browser closed afterwards.

## Review Focus

1. **A Poly Haven download is interrupted or its md5 does not match.** No library folder appears (no half asset), and the error names the file (Task 5).
2. **The same Poly Haven asset is fetched twice.** The second call reuses the existing library entry (matched by `sourceUrl`) and downloads nothing (Task 5).
3. **Meshy fails after the user approved the cost** (task FAILED, 402 no credits, timeout). Nothing is recorded in the ledger, no library entry, and the error says why (Task 6).
4. **The asset plan changes after approval.** Plan approval resets to draft; generation refuses until it is approved again (Task 4).
5. **Procedural code that loops forever, fetches, or returns no object.** Each fails with a clear message within the time limit, and no library entry is written (Task 3).

---

### Task 1: Library writes and search

**Files:**
- Create: `src/library/write.ts`, `src/library/search.ts`, `src/tools/assets.ts`
- Modify: `src/library/read.ts` (meta `thumb?`, `stats?`), `src/server.ts`
- Test: `test/library/library.test.ts`

**Interfaces:**
- Produces:
  - `nextAssetId(base: string): Promise<string>`: slugifies `base` and returns the first free `<slug>-NN` (01..99).
  - `installAsset(id: string, meta: AssetMeta, files: Record<string, Buffer>): Promise<string>`: writes into `library/.tmp-<id>-<pid>` then renames to `library/<id>`; refuses an existing id; returns the folder.
  - `listAssets(): Promise<AssetMeta[]>` (skips folders starting with `.` and invalid metas).
  - `searchLibrary({ query, tags?, kind? }): Promise<SearchHit[]>` with `SearchHit = { id, name, kind, source, tags, score, thumb?: string, stats? }`. Score per query token: exact tag 3, exact name word 2, substring of name/tag 1; hits need score > 0 (or an empty query), every `tags` filter entry, and `kind` if given. Top 20, by score then id.
  - MCP `asset_search({ query, tags?, kind? }) → { hits }`.

- [ ] **Step 1: Write failing tests:** `nextAssetId('Rubber Duck!')` → `rubber-duck-01`, then `-02` once `-01` exists; `installAsset` leaves no `.tmp-*` folder and refuses a duplicate; search `duck` ranks a `duck`-tagged asset above one with `duck` only in the name, `tags:['fixture']` filters, `kind:'hdri'` filters, unknown query → `[]`; `asset_search` via MCP returns hits with absolute `thumb` paths when present.
- [ ] **Step 2: Run** `npx vitest run test/library/library.test.ts` → FAIL
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: asset library writes and search`

### Task 2: Bakery page (isolated three.js worker)

**Files:**
- Create: `render-page/bake.ts`, `vite.bake.config.ts`, `src/assets/bakery.ts`
- Modify: `package.json` (`build:page` builds both), `test/global-setup.ts`
- Test: `test/assets/bakery.test.ts`

**Interfaces:**
- Produces (Node):
  - `openBakery(opts?: { gpu?: boolean }): Promise<Bakery>`; `withBakery<T>(fn: (b: Bakery) => Promise<T>): Promise<T>` (always closes).
  - `Bakery.normalize({ main: string; files: Record<string, Buffer>; targetHeight?: number; rotateY?: number }): Promise<{ glb: Buffer; stats: ModelStats; animations: string[] }>`.
  - `Bakery.procedural(code: string, params: Record<string, unknown>, seed: number): Promise<{ glb: Buffer; stats: ModelStats }>`: `code` is the body of `function create(THREE, params, rng)` returning an `Object3D` (or a Promise of one); the result is normalized like an import.
  - `Bakery.inspect(glb: Buffer): Promise<ModelStats & { min: Vec3; max: Vec3; maxTexture: number }>`.
  - `Bakery.thumbnail(input: { glb: Buffer } | { hdr: Buffer }, size = 512): Promise<Buffer>` (PNG): models get a 3/4 view with studio light on a soft grey backdrop; HDRIs show the sky plus a chrome and a matte sphere lit by it.
  - `Bakery.contactSheet(cards: { png: Buffer; title: string; badge: string; note: string }[]): Promise<Buffer>` (PNG grid, 3 columns, 360 px cards).
  - `ModelStats = { height_m: number; width_m: number; depth_m: number; triangles: number }`.
- The page script is an IIFE bundle (`dist/bake/bake.js`) injected into `about:blank` in an **offline** context; inputs arrive as base64 and leave as base64; glTF side files resolve through a `LoadingManager` URL modifier to blob URLs. Export uses `GLTFExporter` `{ binary: true, maxTextureSize: 2048, animations }`.

- [ ] **Step 1: Write failing tests:** normalize the fixture `box-01` (1 m) with `targetHeight: 2` → inspect gives height 2 ± 0.01, min y 0 ± 0.001, x/z centred; normalize a procedural-made model with an off-centre, floating mesh → base at 0, centred; a 4096² texture comes back ≤ 2048; thumbnail of `box-01` and of the fixture HDRI → 512×512 PNGs; a contact sheet of 4 cards → PNG 1080 wide.
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement** (vite lib build `formats: ['iife']`, `name: 'shortsmithBake'`)
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: isolated bakery page for normalize, thumbnails and contact sheets`

### Task 3: Import pipeline, procedural assets, thumbnails

**Files:**
- Create: `src/assets/importer.ts`
- Modify: `src/tools/assets.ts`
- Test: `test/assets/procedural.test.ts`

**Interfaces:**
- Consumes: Task 1 `installAsset`, `nextAssetId`; Task 2 `withBakery`.
- Produces:
  - `importModel(input: { name; tags; source; license; kind?: 'object' | 'procedural'; main; files; targetHeight?; rotateY?; sourceUrl?; generationPrompt?; extraFiles?: Record<string, Buffer> }): Promise<AssetMeta>`: normalize → thumbnail → `installAsset` (`model.glb`, `meta.json`, `thumb.png`, extras).
  - `importHdri(input: { name; tags; source; license; hdr: Buffer; sourceUrl? }): Promise<AssetMeta>`.
  - MCP `asset_create_procedural({ id, code, name, tags, heightM?, params?, seed? }) → { assetId, ref, stats, thumb }`: needs the storyboard approved (`prepareStep(id,'assets')`); keeps the code as `source.js`; adds the asset to the project's `assets.json` used list with origin `procedural` (Task 4's `addUsed`).
  - MCP `asset_thumbnail({ assetId }) → { thumb }` (re-renders).

- [ ] **Step 1: Write failing tests:** a procedural crate (`BoxGeometry` + `MeshStandardMaterial`) with `heightM: 0.5` → library entry with `kind: 'procedural'`, `source.js`, `thumb.png`, stats height 0.5; code calling `fetch('https://example.com')` → error mentioning the network, no library entry; `while(true){}` → times out (limit lowered to 3 s via env `SHORTSMITH_BAKE_TIMEOUT_MS`), no entry; `return 42` → "must return a THREE.Object3D"; storyboard not approved → refused.
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: import pipeline and baked procedural assets`

### Task 4: Asset plan, used list, contact sheet checkpoint

**Files:**
- Create: `src/assets/project-assets.ts`
- Modify: `src/project/state.ts` (`assetPlan?: { status: 'draft' | 'approved'; hash: string; approvedHash?: string }`), `src/tools/assets.ts`
- Test: `test/assets/plan.test.ts`

**Interfaces:**
- Produces:
  - `assets.json` = `{ version: 1, plan: { items: PlanItem[]; totalUsd: number } | null, used: UsedAsset[] }`; `PlanItem = { name; action: 'reuse' | 'polyhaven' | 'generate' | 'procedural'; assetId?; polyhavenId?; prompt?; quality?: 'draft' | 'standard' | 'high'; note?; estUsd }`; `UsedAsset = { assetId; origin: 'reused' | 'downloaded' | 'generated' | 'procedural'; usd }`.
  - `readProjectAssets(id)`, `addUsed(id, used: UsedAsset)` (dedupes by assetId), `assertPlanApproved(id)`.
  - MCP `save_asset_plan({ id, items })` → computes each `estUsd` (generate: text-to-3D quote; others 0), writes the plan, sets `assetPlan` draft. Needs storyboard approved.
  - MCP `approve_asset_plan({ id })`: asks the user (same modes as `approve_step`) with "Approve the asset plan for <id>? <n> reused, <n> downloaded, <n> generated (about $X), <n> procedural."; checks the plan still hashes the same.
  - MCP `use_asset({ id, assetId })`: adds a library asset as `reused`.
  - MCP `asset_contact_sheet({ id })`: needs the plan approved; renders `assets/contact-sheet.png` from the used list (badge = origin, note = cost/licence), then `draftFromFiles(id, 'assets')`. Returns `{ file, assets }`.

- [ ] **Step 1: Write failing tests:** save → plan draft with `estUsd` 0.6 for a `standard` generate item and `totalUsd` summed; approve (elicitation yes) → approved; saving a different plan → draft again; contact sheet before approval → refused; after approval with two used assets → PNG written, `assets` step draft, `approve_step('assets')` works; `use_asset` of an unknown id → error.
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: asset plan approval and contact sheet checkpoint`

### Task 5: Poly Haven

**Files:**
- Create: `src/assets/polyhaven.ts`
- Modify: `src/tools/assets.ts`
- Test: `test/assets/polyhaven.test.ts` (mocked fetch serving fixture JSON and files; one `@live` test gated by `SHORTSMITH_LIVE=1`, free)

**Interfaces:**
- Produces:
  - `createPolyHaven(deps?: { fetch? }): { search(query, type: 'models' | 'hdris', limit?): Promise<PolyHit[]>; fetchAsset(phId, res?: '1k' | '2k'): Promise<{ meta: AssetMeta; reused: boolean }> }`, `PolyHit = { polyhavenId; name; type; tags; thumbnailUrl }`. Search falls back to a keyword filter over `/assets?type=` on 503.
  - MCP `asset_fetch_polyhaven({ id, polyhavenId?, query?, type?, resolution? })`: with `query` → `{ candidates }` (no download); with `polyhavenId` → downloads, imports (HDRI or model), adds to `used` as `downloaded`, returns `{ assetId, ref, reused, thumb, stats? }`.

- [ ] **Step 1: Write failing tests:** search sends the User-Agent and lowercased query, maps results; fetching a model downloads the gltf + include files into the right relative paths and imports it; an HDRI becomes `scene.hdr` with kind `hdri`; md5 mismatch → error naming the file, no library entry; second fetch → `reused: true`, no downloads; a texture id → refused.
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: Poly Haven search and import`

### Task 6: Text-to-3D (Meshy)

**Files:**
- Create: `src/assets/text-to-3d.ts` (interface + quality table + quote), `src/assets/meshy.ts`
- Modify: `src/tools/assets.ts`
- Test: `test/assets/meshy.test.ts`

**Interfaces:**
- Produces:
  - `interface TextTo3dProvider { name; quote(prompt, quality): { credits: number; usd: number }; generate(prompt, quality, onProgress?): Promise<{ glb: Buffer; credits: number; taskId: string }> }`
  - `createMeshyProvider(deps?: { fetch?; sleep?; now? }): TextTo3dProvider`; `getTextTo3dProvider()` (env `SHORTSMITH_TEXT_TO_3D=fake` → an offline fake that returns a small box GLB for free).
  - MCP `asset_generate_3d({ id, prompt, quality?, name, tags, heightM?, dryRun? })`: `dryRun` → `{ quote }` with no spending; otherwise `assertPlanApproved` + prompt must be a plan `generate` item → `confirmSpend` → generate (progress notifications) → `importModel` → `record` (consumed credits × USD/credit) → `addUsed(generated, usd)`.

- [ ] **Step 1: Write failing tests:** request URL, bearer header, body for each quality; poll honours `Retry-After`; SUCCEEDED → GLB downloaded; FAILED → error with `task_error.message`; 401 / 402 / 403 moderation map to clear errors and 402 says "credits"; 429 on create retried once; 5xx on create not retried; timeout after the deadline; the tool: dry run spends nothing, a prompt not in the approved plan is refused, declined cost → nothing recorded, success → ledger entry and library entry with `source: 'meshy'`, failure after approval → no ledger entry.
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: Meshy text-to-3D with quote, plan gating and budget`

### Task 7: Live Poly Haven check + docs

- [ ] **Step 1:** `SHORTSMITH_LIVE=1 npx vitest run test/assets/polyhaven.test.ts` → the live test fetches `rubber_duck_toy` (1k) and `kloofendal_48d_partly_cloudy_puresky` (1k) into a temp library and thumbnails them.
- [ ] **Step 2:** `npx vitest run` → all pass, live tests skipped.
- [ ] **Step 3: Commit** `chore: asset docs and live Poly Haven check`
