# Shortsmith: three.js AI video plugin for Codex (design)

Date: 2026-12-08 · Status: approved by the owner 2026-12-08 (English-only MVP) · Working name: `shortsmith` (my call; rename freely)

## 1. Intent and why

A Codex plugin (skills + an MCP server) that turns a topic or script into a finished vertical video. GPT writes the script, storyboard and scene. three.js renders realistic 3D elements in a scene driven by that script. The plugin outputs an MP4.

Why: the owner runs a faceless YouTube channel and wants 30-60s Shorts that stand out from typical AI-generated video because they are real 3D renders. If the videos do well, the plan is to stabilize the tool and sell it as a SaaS for other channel owners. The plugin is **topic-agnostic**. It must not assume any niche.

Success for v1: from a script, the owner reaches an MP4 they would upload, with no manual video editing, and approves every step along the way.

## 2. Goals, non-goals, anti-goals

**Goals**
- Script → narration → storyboard → assets → scene → preview → MP4, with a **mandatory user checkpoint after every step** (owner's requirement).
- Every visual element is a **separate, reusable asset** in a shared library. For example, a duck, a pond and trees are three assets, and later scenes reuse them (owner's requirement).
- A **hybrid scene format**: a declarative JSON scene file, plus a sandboxed "custom object" escape hatch of model-written three.js code (owner's choice; JSON first).
- Realism through assets (glTF/PBR, HDRI lighting, post-processing), not through geometry the model invents.
- Deterministic rendering: the same scene file always produces the same frames.

**Non-goals (v1)**
- Hosted/SaaS deployment, accounts, billing, ChatGPT (web) support. The architecture must not block them (see §9).
- Realistic humans or animals with complex rigged animation. Assets that ship with animation clips can play them, but the plugin does not rig or author skeletal animation.
- Music generation. Music is optional and comes from the user's own tracks.
- Automatic YouTube upload.

**Anti-goals (a failure even if it technically works)**
- A step that skips a checkpoint and spends time or money without approval.
- Videos that look like obvious programmer art (default materials, no lighting setup).
- Scenes that carry assets inline, so nothing gets reused.
- Model-written code that runs with file system or network access.

## 3. Constraints

- **Host:** Codex (CLI/IDE/desktop) on the owner's Windows machine. The models are GPT-6.2 Sol (default, cheaper) or GPT-6.2 Astra (complex scenes). The user picks the model in Codex. The plugin cannot pick it, but its skills can recommend Astra for complex scenes.
- **Plugin format** (developers.openai.com/codex/plugins/build, checked 2026-12-08): root `plugin.json` manifest, `skills/<name>/SKILL.md` (discovered automatically), and `mcp.json` declaring MCP servers. The documented examples are remote `streamable-http` servers. **Unverified:** whether a plugin's `mcp.json` can declare a local stdio server. Fallback: register the local server in Codex's own MCP config (`config.toml`), which supports stdio, and package it as a plugin once the format is confirmed.
- **Owner's hardware:** AMD Radeon RX 9070 (16 GB) on Windows. The primary render path is GPU-accelerated Chromium through ANGLE/D3D11. SwiftShader is a fallback only, for CI.
- **Rendering** needs headless Chromium with WebGL (GPU when available, SwiftShader fallback), a fixed timestep with frame-by-frame capture, and ffmpeg.
- **Output:** 1080×1920, 30 fps, H.264 + AAC MP4, 30-60 s.
- **TTS:** OpenAI's `/v1/audio/speech` models (`gpt-4o-mini-tts`, `tts-1`) are deprecated and shut down on 2027-01-06. Don't build on them.
- **Secrets:** plugin packages may not contain API keys. Keys come from environment variables or a local config file outside the package.

## 4. Approaches considered (scene format)

1. **JSON scene file only.** Safe, consistent, validates before render, and safe to run on a server. Limited to the features the runtime implements.
2. **Raw three.js code.** Most flexible, and GPT knows three.js well. But quality is inconsistent, it's hard to debug, and running model code on a SaaS server is a security risk.
3. **Hybrid (chosen by the owner).** JSON for structure (timeline, camera, objects, motion, lighting, captions, audio), plus `custom` objects written as small three.js modules that run in a sandbox. Build the JSON first, then add the escape hatch.

Asset sourcing (owner agreed to the order): **library search first**, then **free libraries** (Poly Haven: HDRIs, textures, nature models) for environments, then a **text-to-3D API** (Meshy or Tripo) for specific objects, then **model-written procedural code** for simple shapes and effects.

## 5. Workflow and checkpoints

Each video lives in its own project folder. Each step writes its output there and stops for the user. The skill shows the result and asks the user to **approve** it or **request changes**. A change re-runs that step only. Approving a step that changed marks every later step as **stale**, and stale steps must be redone and re-approved. `state.json` records each step's status (`pending | draft | approved | stale`) and a hash of its input.

| # | Step | Done by | Output | Checkpoint shows |
|---|------|---------|--------|------------------|
| 1 | Script | skill `short-script` | `script.md` | Full narration text, estimated duration |
| 2 | Narration | MCP `narrate` | `audio/narration.wav`, `audio/words.json` | Audio file path to listen to, duration |
| 3 | Storyboard | skill `storyboard` | `storyboard.json` | Shot list: time range, what's on screen, camera move, assets needed |
| 4 | Assets | MCP `asset_*` tools, guided by skill `assets` | `assets.json` (library ids used) + new library entries | Contact sheet PNG: one thumbnail per asset, marked reused / downloaded / generated / procedural, with cost of any generation **before** it is spent |
| 5 | Scene | skill `scene-author` + MCP `validate_scene` | `scene.json` (+ `custom/*.js`) | Validation result + 3-6 preview frames (`preview_frames`) at key moments |
| 6 | Render | MCP `render_video` | `out/final.mp4` | MP4 path, duration, size; user approves or sends back to any earlier step |

The asset checkpoint has two halves. First the plan: which assets get reused and which get fetched or generated, with the estimated cost. The user approves that before any paid generation happens. Then the result: the contact sheet of the actual assets.

The narration checkpoint is separate from the script checkpoint because the voice, pace and pronunciation are judged by ear.

A top-level skill `make-short` runs the pipeline. It reads `state.json` to resume at the first step that isn't approved, and it never moves on without an explicit user approval in the conversation.

## 6. Components

### 6.1 Skills (`skills/`)
- `make-short`: orchestrates the pipeline, enforces checkpoints, and resumes from state.
- `short-script`: hook in the first 2 s, 30-60 s at about 150 wpm, one idea, ends with a loop or a payoff.
- `storyboard`: splits the narration into shots of 2-6 s. Each shot sets its framing, camera move and the assets it needs. Uses word timings to place the cuts.
- `assets`: rules for the search → free library → text-to-3D → procedural order. Naming, tagging and metadata conventions.
- `scene-author`: the scene file schema with examples, lighting and realism recipes, the camera vocabulary, and when to use a `custom` object.
- `review`: what to look for in preview frames (scale errors, objects clipping into each other, empty frames, unreadable captions).

### 6.2 MCP server `shortsmith` (Node.js + TypeScript, stdio)
- Project: `project_create(name)`, `project_status(id)`, `approve_step(id, step)`. The server enforces step order: a tool for step N refuses to run unless step N-1 is approved.
- Narration: `narrate(id, voice?)`. Runs TTS through a provider interface, then word alignment. Writes `narration.wav` + `words.json`.
- Assets: `asset_search(query, tags?)`, `asset_fetch_polyhaven(query|id)`, `asset_generate_3d(prompt, quality)` (text-to-3D provider interface; returns a cost estimate in dry-run mode), `asset_create_procedural(code, meta)`, `asset_thumbnail(id)`, `asset_contact_sheet(ids)`.
- Scene: `validate_scene(id)` checks the schema, that every referenced asset exists, that times fall within the narration length, and that `custom` modules compile.
- Render: `preview_frames(id, times[])` → PNGs. `render_video(id)` → MP4. Long renders report progress, and the tool returns once the file is written.

### 6.3 Asset library (shared across all videos)
```
library/
  <asset-id>/            # e.g. duck-mallard-01
    model.glb            # or scene.hdr / textures for environment assets
    meta.json
    thumb.png
```
`meta.json`: `id, name, tags[], kind (object|environment|hdri|material|procedural), source (polyhaven|meshy|tripo|procedural|user), license, realSize {height_m}, up, forward, pivot, animations[] (clip names in the glb), createdAt, generationPrompt?`.
All models are normalized on import: metres, Y-up, -Z forward, pivot at the base, and textures capped at 2K. Search uses tags and names for v1. Semantic search is a later improvement.

### 6.4 Video project folder
```
videos/<slug>/
  state.json  script.md  storyboard.json  assets.json  scene.json
  custom/*.js  audio/narration.wav  audio/words.json  audio/music.*
  previews/*.png  out/final.mp4
```
The library and `videos/` live under one workspace root (default `~/shortsmith/`, configurable).

### 6.5 Scene file (sketch; the builder finalizes the schema)
```json
{
  "version": 1,
  "format": { "width": 1080, "height": 1920, "fps": 30, "duration": 42.3 },
  "environment": { "hdri": "lib:meadow-sunset-01", "exposure": 1.0, "fog": null },
  "objects": [
    { "id": "pond", "asset": "lib:pond-small-01", "transform": { "position": [0,0,0] } },
    { "id": "duck", "asset": "lib:duck-mallard-01",
      "transform": { "position": [0,0.02,0], "scale": 1 },
      "motion": [ { "type": "path", "points": [[0,0,0],[1,0,-1],[0,0,-2]], "from": 0, "to": 8, "ease": "inOut" },
                  { "type": "bob", "amplitude": 0.01, "period": 1.2 } ],
      "animation": { "clip": "swim", "loop": true } },
    { "id": "ripples", "custom": "custom/ripples.js", "params": { "target": "duck" } }
  ],
  "camera": [
    { "shot": "s1", "from": 0, "to": 4.2, "type": "orbit", "target": "duck", "distance": 2.5, "fov": 35 },
    { "shot": "s2", "from": 4.2, "to": 9.0, "type": "dolly", "fromPos": [...], "toPos": [...], "lookAt": "duck" }
  ],
  "post": { "bloom": 0.2, "toneMapping": "ACES", "dof": { "focus": "duck" } },
  "captions": { "style": "bold-center", "source": "audio/words.json" },
  "audio": { "narration": "audio/narration.wav", "music": { "file": "audio/music.mp3", "gain": -18 } }
}
```
Built-in motion types for v1: `path`, `bob`, `rotate`, `scale`, `fade`, `lookAt`. Camera types: `static`, `orbit`, `dolly`, `follow`, `crane`. Cuts happen at shot boundaries.

### 6.6 Custom objects (phase 2)
A custom object is an ES module that exports `create(THREE, params) → Object3D` and `update(t, dt)`. It runs in the render page with no network and no DOM access beyond the canvas, and it gets a time budget for each frame. It may not use `Math.random` without a seed (a seeded RNG is provided). Its only inputs are `THREE`, `params` and time.

### 6.7 Renderer
- A local static page loads three.js (version pinned in the package), the scene runtime, assets and custom modules.
- Playwright starts Chromium with WebGL. The runtime exposes `renderFrame(i)`. The time passed to it is `i / fps` and nothing reads the wall clock, so output is deterministic.
- Frames are captured as PNG and piped to ffmpeg (`libx264`, `yuv420p`, CRF ~18). Narration and music are mixed in, with music ducked under the voice.
- Captions are drawn as an HTML/canvas overlay in the same page from `words.json`, so the burned-in captions match the preview frames.
- Target speed: a 60 s video renders in under 10 minutes on a mid-range GPU. Slower is acceptable for v1.

### 6.8 Narration (TTS) and languages
**MVP: English only** (owner). Tamil and Sinhala come later, and possibly more languages after that. The MVP must not hard-code English: the language is a per-video setting (`state.json.language`, ISO code, MVP accepts only `en`), and TTS sits behind a provider interface with a per-language provider/voice map in config.

- **MVP provider (English):** ElevenLabs, using its with-timestamps endpoint. Character timings are grouped into words for `words.json`.
- Fallback when timings are missing or bad: forced alignment with Whisper (word timestamps), run locally.
- Captions in the MVP use Noto Sans. Lines break via `Intl.Segmenter`, so complex scripts work later without a rewrite.
- Asset tags and storyboard notes are always in English, so the library stays shared across languages.
- API keys come from environment variables.

**Later (not in MVP), from research 2026-12-08:**
- **Tamil:** ElevenLabs supports it (Multilingual v2, v3, v4).
- **Sinhala:** ElevenLabs does not. Azure AI Speech has `si-LK-SameeraNeural` / `si-LK-ThiliniNeural`, with WordBoundary timings.
- Both need bundled Noto Sans Tamil / Sinhala fonts, script-writing in that language, and per-language duration estimates.

## 7. Decided by the owner
- Plugin for Codex; skills + MCP server; topic-agnostic.
- Hybrid scene format, JSON first.
- Each element is a separate, reusable asset in a shared library.
- Asset order: library → free libraries → text-to-3D API → procedural.
- A checkpoint with user confirm/tweak after **every** step.
- Purpose: the owner's own Shorts first, a SaaS later.
- Narration languages: **English only for the MVP**. Tamil and Sinhala come later, possibly more after that.
- Hardware: AMD RX 9070 16 GB, Windows.

## 8. My calls (the owner can override)
- Name `shortsmith`; a single MCP server; Node + TypeScript; Playwright + ffmpeg.
- 1080×1920, 30 fps, H.264; burned-in word-timed captions; voiceover by default.
- Narration is its own checkpoint, separate from the script.
- TTS: ElevenLabs for English, behind a per-language provider interface (Azure planned for Sinhala later). Meshy as the default text-to-3D service, with Tripo as the alternative.
- Asset step: approve the plan and cost before generating, then approve the contact sheet.
- Workspace at `~/shortsmith/`. The server enforces step order.
- Custom objects come in phase 2.
- Procedural assets in v1 are **baked**: the model's code runs once in an isolated Chromium page (all network requests blocked, no file access, time limit). The result is exported with GLTFExporter to `model.glb` and stored like any other asset. The code is kept in the asset folder only for regenerating it. Only phase-2 `custom` objects run code at render time.
- Approvals must come from the user, not the model. `approve_step` asks the user directly through an MCP elicitation prompt if Codex supports one. Otherwise it is configured as a tool that always needs the user's approval in Codex. Verify which works before building.
- Every paid call shows its estimated cost at its checkpoint before it runs: narration, re-narration, text-to-3D, and retries. There is a configurable per-video budget cap (default $5) that the server refuses to exceed.
- "Deterministic" means the same frames on the same machine and driver. Golden-frame tests compare with a small pixel tolerance, not exact matches.

## 9. SaaS path (not built in v1; designed so it isn't blocked)
- The MCP server speaks only in terms of project ids and the workspace root, so the same tools can later sit behind a hosted `streamable-http` server with per-user workspaces in object storage.
- The renderer is its own module with a small interface (`render(project) → mp4`), so it can move to GPU workers.
- Custom-object sandboxing (§6.6) is the security boundary that makes hosting model code possible.
- The license is recorded in each asset's `meta.json`, so assets can be filtered by whether they're allowed for commercial reuse.

## 10. Left to the builder
- The exact JSON Schema for `scene.json` and `storyboard.json`, and the validation messages.
- Which three.js post-processing stack to use, and the caption styles.
- The format of the contact-sheet layout and the thumbnails (turntable vs. single angle).
- Error handling and retries for external APIs; how render progress is reported.
- Test strategy: golden-frame tests for the renderer, schema tests, and mocked providers.

## 11. To verify before building
- Whether Codex supports MCP elicitation, or per-tool approval, for `approve_step`.
- Whether a Codex plugin `mcp.json` supports local stdio servers. If not, use the `config.toml` route described in §3.
- The current ElevenLabs and Meshy APIs, pricing and terms (commercial use of generated assets).
- Playwright + WebGL on Windows with the RX 9070, including the headless mode flags. Confirm that `chrome://gpu` reports hardware acceleration in headless mode.
