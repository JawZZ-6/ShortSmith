# Quality gate, part B (real materials in drafts, darker workshop look) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Kit machines render with real CC0 metal textures (colour, normal, roughness) mapped without UVs, lit by a dark studio HDRI, with ambient occlusion in crevices and edge wear, in a darker workshop look; vehicle topics are steered into that look; the gate is recalibrated so the textured engine passes the surface check and the failed carb draft still fails.

**Architecture:** `asset_build_kit` downloads, once per PC, six ambientCG texture sets (1K JPG zips, unzipped by a small built-in reader) into `<workspace>/materials/` and the Poly Haven HDRI `studio_small_03` into the library. The renderer serves those files to the page; the page's kit material hook assigns them and patches the standard shader to sample them triplanar in the part's own space (so textures move with pistons), adds a screen-space curvature term for edge wear, and uses the studio HDRI for reflections when the scene names no HDRI. A GTAO pass (scene `post.ao`, filled from the style) darkens crevices. Blender detailed builds and reference stills are part C (a separate plan).

**Tech Stack:** TypeScript (Node 22 type stripping), zod 4, three.js 0.187 (GTAOPass, onBeforeCompile) in headless Chromium, Vitest, MCP SDK, node:zlib.

**Spec:** `docs/superpowers/specs/2026-12-10-quality-gate-and-real-parts-design.md` (sections 4 draft half, 6; build step 3).

## Global Constraints

- Free only: ambientCG and Poly Haven, both CC0. Downloads happen at the asset step (`asset_build_kit`) only, never during preview or render.
- A render of a kit machine with its textures missing stops with a message naming the step to run; it never falls back to flat materials.
- Frames stay deterministic for the same inputs and the same downloaded files.
- Textures are not committed to the repo; tests use small generated textures and a fake fetch.
- Main is never touched: this branch is the vehicle plugin and is never merged into main (the person's rule).
- Commits end with the two attribution lines.

Texture sets (1K-JPG, checked by eye 2026-12-11): cast-aluminium `Metal050C`, machined-aluminium `Metal050B`, forged-steel `Metal009`, chrome `Metal049A`, black-oxide `Metal046B`, brass `Metal048A`. Ceramic and gasket keep the procedural wear map. Zip entries are `<id>_1K-JPG_Color.jpg`, `_NormalGL.jpg`, `_Roughness.jpg`. Download URL `https://ambientcg.com/get?file=<id>_1K-JPG.zip` (redirects to acg-download.struffelproductions.com).

## Review Focus

1. **No internet on first build** (or ambientCG down): `asset_build_kit` fails with a plain message saying it needs to download free textures once; a second call after the network returns completes. Test in Task 1.
2. **A half-finished download** (crash mid-way): a set counts as present only when all three maps exist; a partial set is fetched again. Test in Task 1.
3. **A scene with a kit machine and its own HDRI**: the scene's HDRI wins; the studio HDRI is only the default. Test in Task 2.
4. **Machines that animate** (piston, crank): textures stay fixed on the part, not swimming through it (object-space triplanar). Test in Task 2 (two frames, same part pixels).
5. **Draft renders on a slow PC**: GTAO is skipped in draft renders so drafts stay quick. Test in Task 3.

---

## File map

| File | Responsibility |
|---|---|
| `src/util/zip.ts` (new) | `readZip(buf): Map<string, Buffer>` (stored and deflate entries) |
| `src/kit/textures.ts` (new) | texture set table, `materialsDir()`, `kitMaterialsStatus()`, `ensureKitMaterials(deps)` |
| `src/tools/kit.ts` | `asset_build_kit` calls `ensureKitMaterials` and fetches the studio HDRI |
| `src/render/browser.ts` | serves `mat:<slot>:<map>` and `studio-hdri` URLs for kit scenes; refuses when missing |
| `render-page/kit-materials.ts` (new) | `applyKitMaterial(material, maps)`: triplanar + edge wear shader patch |
| `render-page/main.ts` | uses it; studio HDRI default; GTAO pass |
| `src/scene/schema.ts`, `src/style/schema.ts`, `src/style/apply.ts` | `post.ao` |
| `styles/workshop.json` | darker look, `post.ao` |
| `src/gate/scope.ts`, `src/tools/asset-plan.ts`, `plugin/skills/*` | vehicle words and the workshop steer |
| `src/gate/checks.ts`, `test/gate/calibration.test.ts` | recalibrated surface threshold |

---

### Task 1: Download the kit materials once per PC

**Files:** Create `src/util/zip.ts`, `src/kit/textures.ts`, `test/helpers/zip.ts`, `test/kit/textures.test.ts`. Modify `src/tools/kit.ts`.

**Interfaces:**
- Produces: `readZip(buf: Buffer): Map<string, Buffer>`; `KIT_TEXTURE_SETS: Partial<Record<MaterialSlot, string>>`; `STUDIO_HDRI = 'studio_small_03'`; `materialsDir(): string` (= `<workspaceRoot()>/materials`); `type MapName = 'color' | 'normal' | 'roughness'`; `kitMaterialFiles(): { slots: Partial<Record<MaterialSlot, Record<MapName, string>>>; missing: string[] }`; `ensureKitMaterials(deps?: { fetch?: typeof fetch }): Promise<{ downloaded: string[] }>`.
- `asset_build_kit` result gains `materials: { downloaded: string[] }` and `studioHdri: <asset id>`.

- [ ] Tests (`test/kit/textures.test.ts`, fake fetch serving zips built by `test/helpers/zip.ts` with `deflateRawSync`):
  - `readZip` returns stored and deflated entries by name.
  - `ensureKitMaterials` downloads all six sets into `materials/<id>/{color,normal,roughness}.jpg` plus `source.json` (`{ id, url, license: 'CC0-1.0' }`); a second call fetches nothing.
  - A set with only `color.jpg` on disk is fetched again.
  - A zip missing `_NormalGL.jpg` fails naming the set and the map.
  - A network error fails with a message containing "needs the internet once" and "ambientCG".
  - `kitMaterialFiles().missing` lists the absent sets.
- [ ] Run, watch fail; implement; run, pass.
- [ ] `asset_build_kit`: call `ensureKitMaterials()` and `createPolyHaven().fetchAsset(STUDIO_HDRI, '1k')`; return both. Server test with fake fetch via env? No: inject through `ServerOptions.fetch` if present, else test `ensureKitMaterials` directly and keep the tool test to "result includes materials" using pre-seeded files.
- [ ] Commit `feat(kit): download CC0 metal textures and the studio HDRI at the asset step`.

### Task 2: Textured kit parts in the render page

**Files:** Create `render-page/kit-materials.ts`, `test/render/kit-materials.test.ts` (@gpu). Modify `src/render/browser.ts`, `render-page/main.ts`, `src/kit/build/materials.ts` (export `TEXTURE_TILE_M`).

**Interfaces:**
- Consumes: `kitMaterialFiles()`, `STUDIO_HDRI` (Task 1).
- Produces: `applyKitMaterial(m: THREE.Material, maps: Record<string, Record<MapName, THREE.Texture>>): void`; `load(..., { kitMaps?: Record<slot, Record<MapName, url>>, studioHdri?: url })`.
- Tile sizes (metres per texture repeat): cast 0.12, machined-aluminium 0.08, forged-steel 0.1, chrome 0.2, black-oxide 0.1, brass 0.1.

- [ ] Tests (@gpu): a kit scene with seeded test textures (generated noise JPGs) measures `textured: true` and engine detail higher than without textures; two frames 1/4 crank turn apart give the same pixels on the (still) crankcase and the piston texture moves with the piston; a kit scene with `environment.hdri` set keeps its own HDRI; `openRenderer` on a kit scene with textures missing throws /run asset_build_kit/.
- [ ] Implement: renderer adds `mat:<slot>:<map>` files and the studio HDRI URL when the scene has kit objects (refuse if `missing`); page loads textures once (colour sRGB, others linear, RepeatWrapping), assigns `map`, `normalMap`, `roughnessMap` (colour white, roughness 1), and patches the shader: object-space position and normal varyings, triplanar blend (weights `pow(abs(n), 4)` normalised), whiteout-blended normals, edge wear = `clamp(length(fwidth(normal)) / length(fwidth(viewPos)) * k)` brightening albedo and lowering roughness. Ceramic and gasket keep `applyKitWear`. No `environment.hdri` + kit present: the studio HDRI lights reflections, background unchanged.
- [ ] `npm run build:page`; tests pass; commit `feat(render): triplanar CC0 materials and edge wear on kit parts`.

### Task 3: Ambient occlusion

**Files:** Modify `src/scene/schema.ts` (`post.ao: number 0-1`), `src/style/schema.ts` (`post.ao` default 0), `src/style/apply.ts` (fill when > 0), `render-page/main.ts` (GTAOPass after RenderPass when `ao > 0` and not draft), tests in `test/style/apply.test.ts` and `test/render/ao.test.ts` (@gpu).

- [ ] Tests: style fill sets `post.ao`; an author's `ao: 0` stays; with ao 1 a crevice pixel is darker than with ao 0; a draft render ignores ao.
- [ ] Implement, build page, pass, commit `feat(render): GTAO ambient occlusion from post.ao`.

### Task 4: Darker workshop look and the vehicle steer

**Files:** Modify `styles/workshop.json`, `src/gate/scope.ts`, `src/tools/asset-plan.ts`, `plugin/skills/make-short/SKILL.md`, `plugin/skills/assets/SKILL.md`, tests in `test/gate/scope.test.ts`, `test/gate/plan-stop.test.ts`, `test/plugin/package.test.ts`.

- Workshop: sweep and ground `#1e2125`, background `#16181b`, exposure 0.9, key intensity 2.8 softness 0.3, rim 1.5, `post.ao` 0.8.
- Machine words gain: battery, battery pack, battery cell, busbar, inverter, electrode, bms, cell module.
- Steer: a plan item whose name has a machine word, in a style that is not photoreal, gets a warning: "Machine and vehicle explainers use the workshop look (project_set_style workshop) so they are judged as real". make-short: always pick workshop for vehicle and machine topics on this plugin.

- [ ] Tests: "BYD blade battery pack" has machine word battery; a clean-studio plan with a battery pack gets the steer warning; a hand-built battery pack in workshop is stopped; skill words present.
- [ ] Implement, pass, commit `feat: darker workshop look; vehicle topics steered into it`.

### Task 5: Recalibrate and run the engine example

**Files:** Modify `src/gate/checks.ts` (comment and `surfaceDetail` if needed), `test/gate/calibration.test.ts`, `scripts/e2e-mechanism.ts`.

- [ ] Download the real sets in the cloud (hosts allowed), run `e2e:mechanism`, read the measured engine detail per frame, look at the frames.
- [ ] Set `surfaceDetail` so the textured engine passes at 1080x1920 and the carb fixture still fails (record values in the comment); calibration test asserts both (textured case @gpu with test textures standing in).
- [ ] Full suite, typecheck, commit `test(gate): recalibrate surface detail on the textured engine`.

Rulings already made: `KIT_BUILD_VERSION` stays 1 (textures are applied at load, the GLB does not change); shallow depth of field by default on close-ups is left to part C; Blender detailed builds and reference stills are part C.
