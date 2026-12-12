# ShortSmith

ShortSmith turns a topic into a narrated vertical short (YouTube Shorts, TikTok, Reels) rendered from real 3D scenes in three.js. It runs as an MCP server with a plugin for Codex or Claude Code: you chat with the agent, and the agent drives the pipeline one step at a time, stopping at each checkpoint for your approval.

- **Server** (`bin/shortsmith-mcp.js`, stdio): projects, narration, assets, scenes, physics, rendering, approvals and costs.
- **Plugin** (`plugin/`): six skills that teach the agent the pipeline: `make-short`, `short-script`, `storyboard`, `assets`, `scene-author` and `review`.

Output is a 9:16 MP4 with narration, word-timed captions, sound effects and music ducking.

## The pipeline

Every step ends in a checkpoint that **you** approve. The server stores each video in its own folder and refuses out-of-order work, so nothing moves on without you.

| # | Step | What you see | How you approve |
|---|------|--------------|-----------------|
| 1 | Script | The narration text, word count, estimated length | Form |
| 2 | Narration | `audio/narration.wav`, its length and cost | Yes in chat |
| 2b | Style | The six looks (below); you pick one | Your pick |
| 3 | Storyboard | Shots cut on the narration's words: what is on screen, camera, assets | Form |
| 4a | Asset plan | Each model and sky, where it comes from, and the total cost before anything is spent | Yes in chat (a form if it costs money) |
| 4b | Assets | A contact sheet and motion tests for animated models | Yes in chat |
| 5 | Scene | Validation, preview frames and a fast draft video | Yes in chat |
| 6 | Render | A resolution and frame-rate form, then `out/final.mp4` | Form |

Approval forms are MCP elicitations that you answer, never the model. If the client cannot show a form, nothing is approved.

## Styles

A style is the brief for everything after it. Besides the colour grade, grain, motion blur, camera sway, caption colours and sounds, each style carries:

- **art**: which models fit. `fidelity` is enforced by the server: `photoreal`, `stylized` or `any` (one look per video). Plus rules for models, materials, characters and text-to-3D prompt words.
- **scenery**: lighting (which sky, from which side), sky, ground, set dressing, atmosphere (fog, depth of field), framing, the look's **world** (built-in backdrop sky, studio sweep and ground settings), and words that don't belong in the look.
- **rules**: the look's hard rules, checked at every step.

| Style | Fidelity | In short |
|-------|----------|----------|
| `realism` | photoreal | Real HDRI daylight, real materials at true scale, scanned or realistic textured models only |
| `natural` | any | Plain daylight, neutral colours, calm framing |
| `warm-film` | any | Golden hour, warm grade, grain, gentle handheld, tactile objects |
| `clean-studio` | any | Softbox studio, isolated subjects on a seamless backdrop, precise moves |
| `storybook` | stylized | Bright, rounded, toy-like models, springy motion, big captions |
| `neon-night` | any | Dark night city, emissive magenta and cyan, glossy surfaces, strong bloom |
| `workshop` | photoreal | Machine explainers: kit parts on a dark graphite sweep, warm key and cool rim with soft shadows, cutaways, a fixed colour code (air, mix, exhaust, oil, coolant, heat) |

The rules are enforced, not just suggested. In a photoreal look the asset plan and the download, build and import tools refuse Poly Pizza models, the stylized character builder, code-built props, untextured "photoreal" imports and cartoon prompts. In a stylized look they refuse photo scans. The only way past a rule is an `offStyle` reason on one plan item, which you see when you approve the plan. `validate_scene` warns about off-look or untextured heroes and missing HDRI skies.

**Never a black void.** Every shot must show a world behind its subject: a visible HDRI sky, or a built-in `backdrop` (gradient sky dome with haze and out-of-focus glows), `sweep` (seamless studio cyclorama), `starfield` or `galaxy`, usually with a `ground` (earth, tiles or planks fading into the horizon) under the subject. Each style ships its own world. `validate_scene` fails a shot with no world (and pastes the style's backdrop into the message), and `preview_frames` flags frames that are mostly near-black.

Save your own look with `style_save`, starting from the closest preset so its art and scenery rules carry over. Styles live in `~/shortsmith/styles`.

## Machines from the kit

For how-it-works videos, machines are not searched for or downloaded: the **part kit** builds them from real measurements, with every moving part linked. Today the kit has a single-cylinder four-stroke engine (`engine-4t-single`, a generic 149 cc single by default; bore, stroke, rod, compression, valve timing and lift are parameters). More parts (drivetrain, chassis) follow.

- `kit_list` shows the kit's machines, their parameters with units and limits, and their part names. A `kit` item in the asset plan and `asset_build_kit` build one on this computer (detail follows the GPU); the scene can also name it directly with `"kit"`, and it is built on first use.
- `mechanisms` in the scene turn the crank by rpm keys: piston, rod, valves, rockers, springs, cam (half speed) and cam chain follow exactly. `realRpm` records the real speed; the server warns when a slowed engine has nothing on screen saying so.
- `mechanism_events` lists when each stroke, TDC/BDC, valve event and spark happens, so narration can be timed on them, and sounds and on-screen text can start at an event (`"atEvent": "engine.spark#2"`).
- `reveal` on an object: `cutaway` (cut faces capped in the style's cut colour), `ghost`, `isolate`, `highlight`.
- Labels and arrows can follow a part inside a model (`"anchor": { "object": "engine", "node": "piston" }`).
- `lights`: a key light with soft shadows, a rim, and a ground shadow.
- `validate_scene` refuses a valve that would hit the piston and valve timing no engine runs with, and warns about labels on parts that spin too fast to read.

`examples/four-stroke` is a 30 s example; `npm run e2e:mechanism` makes it end to end with a placeholder voice and renders a draft.

## J's world (the motorbike channel)

Episodes follow **J**, a rider who is always in his helmet and gear, with his garage and three bikes: a naked road bike, a racing bike (GSX-R 750 look, repainted blue, badges removed) and an electric supermoto (Stark Varg look, logos removed). The models are real CC BY downloads from Sketchfab (J is a Microsoft Rocketbox body, MIT), prepared once per computer by tested Blender recipes: `world_status` says what is missing, `world_install` builds the pack from the downloads folder and fetches the free place textures and skies.

- Bikes ride on real physics from each bike's spec sheet: lean leads the turn, countersteer, round tyres lean a little more, load transfer dives and squats the suspension, and `validate_scene` warns about anything the bike or its tyres could not do. J rides inline, hanging off (track) or leaning out (supermoto).
- J's clips are fitted to each bike: riding, tuck, foot down at a stop, getting on and off, plus idle, walk and crouch off the bike. The naked bike parks on its kickstand.
- The garage has named spots (`garage:bay-1` ...) with ready camera views (`bay-1.wide`, `.close`, `.low`).
- Outdoors, a built-in `place` lays a road, race track or dirt trail along the bike's path under a real sky (midday, sunset, overcast); the sky's own sun lights the scene, so shadows point the right way.
- The final render writes `out/credits.txt` with every CC BY credit.

## Where assets come from

The shared library first, then, as the style allows: Poly Haven (CC0 scans and HDRI skies), Poly Pizza (free artist-made low-poly models, needs a free `POLYPIZZA_API_KEY`), NASA 3D Resources and Smithsonian Open Access scans, your own `.glb`, `.gltf` or `.fbx` files (with their animation clips), the built-in rigged character builder, Blender (if installed) and procedural three.js models. Paid text-to-3D (Meshy) is available in paid mode. Galaxies, star fields, flames, planets and the world pieces (backdrop sky, studio sweep, ground) are built into the renderer.

Living things are never built from code: the server refuses creatures and people made of stacked shapes, and the assets skill walks through rigged options instead.

## Requirements

- Windows with a GPU driver that supports WebGL in Chromium
- Node.js 22.18 or newer
- Codex (CLI, IDE extension or desktop app) or Claude Code (terminal or IDE extension)
- Optional: Blender (`winget install BlenderFoundation.Blender`) for crafted models

Onboard graphics work. The installer detects the GPU and sets model-size limits to match (50,000 triangles a model and 500,000 a scene on onboard graphics, four times that on a dedicated card).

## Quick start

```powershell
npm install
npx playwright install chromium
npm run build:page
powershell -ExecutionPolicy Bypass -File scripts\install-codex.ps1
```

Then restart Codex, open the plugin browser, pick the `shortsmith-local` marketplace and install **Shortsmith**. Ask Codex "make a 30-second short about rubber ducks".

The install script registers the server in `~/.codex/config.toml` (backing it up first), adds the local plugin marketplace, and writes `plugin/mcp.json` with this folder's absolute path. That file then shows as changed in git; it is specific to the machine, so don't commit it. `docs/codex-setup.md` covers the manual setup, approval settings, timeouts and troubleshooting.

### Claude Code

```powershell
npm install
npx playwright install chromium
npm run build:page
powershell -ExecutionPolicy Bypass -File scripts\install-claude.ps1
```

Then open a new terminal, run `claude` in the folder where you want to work, and ask "make a 30-second short about rubber ducks". The script adds the local marketplace (`.claude-plugin/marketplace.json`) and installs the `shortsmith` plugin (`plugin/.claude-plugin/plugin.json`), and adds shortsmith's tool permissions, mode and a 2-hour tool idle limit to `~/.claude/settings.json` (backed up first). Claude Code reads the plugin from this folder, so nothing in the repo changes per machine. Approval forms need an interactive session (not `claude -p`). `docs/claude-code-setup.md` has the details.

## Free and paid mode

ShortSmith installs in **free mode**, where nothing can cost money:

- **Voice:** Kokoro runs locally on the CPU. The first narration downloads the voice model (about 90 MB) and the Whisper word aligner for captions (about 280 MB).
- **Text-to-3D:** off.
- **Budget:** $0, so the server refuses any paid call.

`install-codex.ps1 -Mode paid` (or `install-claude.ps1 -Mode paid`) switches the voice to ElevenLabs, turns on Meshy text-to-3D and sets a $5 per-video budget. Set `ELEVENLABS_API_KEY` and `MESHY_API_KEY` as user environment variables; they are forwarded to the server and never written to the config. Every paid call shows its cost on a form first.

## Updating

After pulling new changes:

```powershell
npm install
npm run build:page
powershell -ExecutionPolicy Bypass -File scripts\install-codex.ps1
```

Then restart Codex and click **Install** on Shortsmith in the plugin browser again (Claude Code: skip the install script and just start a new session, or run `/reload-plugins`). Codex keeps its own copy of the skills, and only reinstalling refreshes it. `project_status` reports `upToDate`; if the render page was rebuilt while Codex was running, previews and renders ask you to restart instead of rendering with a mismatched page.

## Development

| Command | What it does |
|---------|--------------|
| `npm test` | The test suite (Vitest). Live API tests and slow model tests are skipped unless enabled |
| `npm run typecheck` | TypeScript check |
| `npm run build:page` | Builds the render page and physics bake into `dist/` |
| `npm run smoke` | Renders the example duck-pond scene on this machine (`--narrate` adds a narration) |
| `npm run e2e` | Drives the real server through a whole video with a placeholder voice |
| `npm run e2e:kokoro` | The same with the Kokoro voice |
| `npm run e2e:craft` | A whole video exercising the craft features: Kokoro voice, a style, physics with impact sounds, a rigged character, callouts, motion blur and a draft render |
| `npm run e2e:mechanism` | The four-stroke example end to end: workshop style, the engine from the part kit, cutaway, ghost, labels on moving parts, preview frames and a draft render |

### Layout

| Path | Contents |
|------|----------|
| `src/` | The server: `tools/` (MCP tools), `scene/` (schema and validation), `kit/` (the mechanical part kit), `style/` (styles and art rules), `assets/`, `narration/`, `render/`, `physics/`, `sfx/`, `project/` |
| `render-page/` | The three.js page that renders frames in headless Chromium |
| `plugin/` | The Codex plugin and its skills |
| `styles/` | Built-in style presets |
| `scripts/` | Build, install and test scripts |
| `test/` | Tests and fixtures |
| `docs/` | Setup guide, performance notes, specs and plans |
| `examples/` | Example projects |

## Licences

Downloaded assets keep their own licences: Poly Haven is CC0, Poly Pizza models are CC0 or CC-BY (the contact sheet lists credit lines for the video description), and only Smithsonian items marked CC0 are used. Kokoro is Apache-2.0; its English phonemizer, eSpeak NG, is GPL-3.0 and bundled by `kokoro-js`. That is fine for making videos, but keep it in mind if you redistribute ShortSmith.
