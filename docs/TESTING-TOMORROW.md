# Testing shortsmith in Codex: checklist

Everything is on local branches, stacked in this order: `feat/render-core` → `feat/narration` → `feat/assets` → `feat/skills-plugin` → `feat/craft`. Nothing has been pushed.

**Which branch to test: `feat/craft`.** It is committed and its full suite is green (327 passed, 6 skipped). If anything on it misbehaves, fall back to `feat/skills-plugin` (240 passed, 6 skipped), which has everything except the craft features below.

Craft features on `feat/craft`, all done and tested:

- Animation principles: back, elastic and spring eases, anticipation, overshoot, orient, follow-through, wobble, squash.
- Rigid-body physics baked with Rapier.
- Style presets (`style_list`, `style_get`, `style_save`, `project_set_style`) with grain, vignette, colour grade and caption styles.
- Motion blur, handheld sway and focus pulls.
- On-screen graphics: text, labels, arrows, counters and highlight circles.
- Draft renders: `render_video` with `draft: true` writes `out/draft.mp4` at half resolution, 15 fps, with no motion blur, in about a quarter of the time.
- Sound design: a free synthesized sound pack, `sfx_search` and `sfx_import`, cues in the scene, ambience beds and impact sounds made automatically from the physics. The effects are ducked under the narration.
- `asset_import`: your own glb, gltf or fbx files, with their animation clips.
- Procedural rigged characters (`asset_create_character`): stylized people with Idle, Walk, Run, Jump and Wave. `asset_retarget` copies clips between rigs with Mixamo bone names. In scenes, `animation.then` chains clips with crossfades, and `matchSpeed` ties Walk and Run to the path so the feet don't slide.
- The skills teach Codex every craft tool: picking a style, offering a draft, physics, principles, graphics, camera feel, sound and characters.

Model-quality guardrails (added after the monkey-vs-robot test):

- Creatures and people can no longer be built from code. `save_asset_plan` refuses `author` or `procedural` items with subject "creature" or "person", and so do `asset_import` with `origin: "authored"` and `asset_create_procedural`. The assets skill gives Codex a decision order for anything alive: the character builder, then an imported rigged model with mocap (it tells you exactly what to download from Mixamo or a CC0 animal pack), then tells you plainly when there is no good free option.
- An import plan item must name a file that exists.
- The check reads names too: a "monkey" planned as a "prop" is still refused ("robot monkey" or "duck statue" pass). A .glb that a script wrote is recorded as **authored**, never "downloaded", unless Codex names the page it came from. Living imports without clips warn that they can only stand still.
- At the storyboard checkpoint Codex now says which animals need a rigged model you download, so you can start the download (or change the idea) before the asset step. The assets skill has exact free steps for Quaternius (CC0), Sketchfab (free account, Downloadable + Animated filters) and OpenGameArt.
- **Poly Pizza** (`asset_fetch_polypizza`): free artist-made models (Quaternius, Kenney and more), many rigged animals and characters. Codex searches it first for anything the library lacks. Needs a free key: `[Environment]::SetEnvironmentVariable("POLYPIZZA_API_KEY", "<key>", "User")`, then rerun the install script. CC-BY models come with a credit line for the video description.
- **Blender** (`asset_create_blender`): if Blender is installed (free: `winget install BlenderFoundation.Blender`), Codex builds props, machines and scenery in Blender with smoothing and bevels instead of three.js shapes. `project_status` shows `sources.blender` and `sources.polypizza`.
- **Characters**: smooth bodies that bend at the joints, faces, styles human / cartoon / alien, and acting clips (Talk, Point, Nod, Sniff, Eat, PickUp, Float, LookAround). Thumbnails and motion tests now show the front.
- `validate_scene` warns when all the models in a scene add up to more than about 500,000 triangles (2,000,000 on a dedicated graphics card) and names the heaviest.
- **Final resolution and frame rate**: the final render asks you on a form: 720p, 1080p, 1440p or 4K (still vertical), and 24, 30 or 60 fps. Drafts stay half size at 15 fps.
- **Graphics card**: `scripts/install-codex.ps1` detects a dedicated card (Radeon RX, GeForce/RTX, Arc) and raises the model-size warnings (200,000 triangles a model, 2,000,000 a scene). Onboard graphics keep 50,000 and 500,000. Rerun the script on each PC; `project_status` shows `gpu`.
- Timeouts: a stuck ffmpeg finish (10 min) and a stalled first download of the Kokoro voice (10 min) now fail with a message instead of hanging.
- Warnings on import: models over about 50,000 triangles (200,000 on a dedicated card), clips over 8 s, and a clip as long as the narration (a baked performance like the 48.7 s "BananaPerformance"). `validate_scene` repeats the clip warnings. The skills require short clips chained with `animation.then`.
- The contact sheet also writes a **motion test** per animated model (`assets/motion-<id>.png`): a turntable and six frames from each clip, with the longest freeze. On the test monkey it shows a 4 s freeze inside its one clip. The review skill tells Codex what to check (dead stops, freezes over 1.5 s, doll look, wrong posture, uncanny faces).
- `attach` in the scene: an object rides on a bone or part of another object for a time range, so a hand that grabs a banana really carries it. Validation names unknown bones and suggests close names.
- Review checks for framing: the subject is visible and doing something, and no shot holds over about 3 s with nothing happening.
- `asset_remove` takes an asset off a video (refused while the scene uses it). Hand-made models show as "authored" on the contact sheet.
- A version check: `project_status` shows `shortsmith.version` and `upToDate`. If `dist/` is rebuilt while Codex is running, previews and renders stop with "Restart Codex" instead of rendering frozen poses from a mismatched page. A refused approval now says that Codex's **Full access** mode declines approval forms by itself.

**Before your next test:** run `scripts\install-codex.ps1` again, restart Codex, then open the plugin browser and click **Install** on Shortsmith again (Codex keeps its own copy of the skills, and only reinstalling refreshes it; until then `@shortsmith` may not work). Check `project_status` shows `upToDate: true`.

**Model and speed.** Use GPT-6.2 **Sol** at normal effort for everything except writing the scene; switch to **Astra** for step 5 (scene) only, then back. The script, storyboard, asset and render steps are routine tool calls that Sol does as well and much faster; the scene is the one step that needs spatial reasoning. Ultra effort mostly adds waiting: in the monkey test, the preview tool itself took 4 s, while the 21 minutes before it were Codex thinking and waiting on rate limits. The skills now say: no helper agents, previews first, then a draft, then the final.

**Your Codex runs the server from this folder.** `feat/craft` is checked out here and `dist/` is built for it. After pulling in new commits, run `npm run build:page` (it swaps the build in atomically and prints what it built), then restart Codex.

## 0. Sanity check without Codex (free, about 2 minutes)

```powershell
git checkout feat/craft
npm install
npx playwright install chromium
npm run build:page
npm test
npm run e2e
npm run e2e:craft
```

`npm test` should end with 327 passed, 6 skipped on `feat/craft` (240 passed on `feat/skills-plugin`). The skipped tests are the live tests for ElevenLabs, Meshy and Poly Haven, plus the slow Whisper and Kokoro tests (`$env:SHORTSMITH_SLOW='1'` runs those two).

`npm run e2e` drives the real server the way Codex does: script → narration (fake voice) → storyboard → assets → scene → preview → render. It downloads a free Poly Haven duck and HDRI and bakes a procedural pond. At the end it prints the MP4 path, under `~/shortsmith/videos/e2e-rubber-duck-N/out/final.mp4`. Yesterday's run is at `C:\Users\JZJ\AppData\Local\Temp\claude\s\010409420779\scratchpad\shortsmith-e2e.mp4`.

`npm run e2e:kokoro` does the same with the free Kokoro voice, so the MP4 has real speech. Its result is at `C:\Users\JZJ\AppData\Local\Temp\claude\s\221839357915\scratchpad\shortsmith-e2e-kokoro.mp4`. `npm run e2e:craft` makes one short that uses the craft features, all free: the Kokoro voice, a style, physics with impact sounds, a running character, callouts, motion blur, a focus pull, a draft and the final render. Last night's result is `C:\Users\JZJ\shortsmith\showcase\11-full-craft-short.mp4`, with a copy at `C:\Users\JZJ\AppData\Local\Temp\claude\s\221839357915\scratchpad\shortsmith-e2e-craft.mp4`.

Demo clips of each feature are in `C:\Users\JZJ\shortsmith\showcase\` (01 to 11; 05 shows retargeting rather than an imported model). Start with its README.

## 1. Install into Codex (10 minutes)

1. Nothing to buy or set: the install is **free mode** by default (local Kokoro voice, text-to-3D off, $0 budget). Paid mode is `-Mode paid` plus the API keys; see [codex-setup.md](codex-setup.md).
2. Preview what the install script would change. It changes nothing in this mode:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\install-codex.ps1 -DryRun
   ```
3. Run it for real:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\install-codex.ps1
   ```
   It writes a backup to `~/.codex/config.toml.bak-<time>`, then:
   - adds the `[mcp_servers.shortsmith]` block and the granular `approval_policy`
   - writes `plugin/mcp.json` with absolute paths
   - runs `codex plugin marketplace add <repo>`
4. Restart Codex. Open the plugin browser and install **Shortsmith** from the `shortsmith-local` marketplace.
5. In Codex, ask: "list my shortsmith projects". You should see `project_list` run, with the e2e projects listed.

Full details and the manual config: [codex-setup.md](codex-setup.md).

## 2. Your first Short

Start Codex from an empty folder, for example `~/shorts-chat`. Don't start it from your home folder or `~/shortsmith`: approvals are stored in `~/shortsmith`, and the model must not be able to write there. See [codex-setup.md](codex-setup.md).

Ask Codex: "Make a 30-second short about why cats always land on their feet."

What should happen, one checkpoint at a time. The model must stop and wait for you at each one:

| Step | What you see | You do |
|------|--------------|--------|
| script | The narration text, word count, estimated seconds, and **an approval form** | Tick the form (or decline and say what to change) |
| narration | Path to `audio/narration.wav`, duration, cost $0 (Kokoro; the first run downloads about 370 MB of models, so give it a few minutes) | Listen to the WAV, then say "yes" in chat (no form) |
| storyboard | A shot table with times, on-screen description, camera and assets, and **a form** | Tick the form |
| asset plan | Each asset and its source, with the total cost | Say "yes" in chat (a form only if it costs money) |
| assets | Path to `assets/contact-sheet.png` and the motion tests | Look, then say "yes" in chat |
| scene | 3-6 preview PNG paths, and a draft video if you want one | Look, then say "yes" in chat |
| render | **A form** for resolution and frame rate, then the path to `out/final.mp4` | Pick and accept; that is the final approval |

Codex should not ask "allow this tool?" before shortsmith's tools (only before deleting a library asset). Set `SHORTSMITH_CHECKPOINT_FORMS=all` (user environment variable) to get a form at every step again.

Things to watch for, and report back:

- [ ] Does the approval **form** appear, and does ticking it approve the step? This is the most important unknown.
- [ ] Does the model ever approve, or move on to the next step, without your "approve" in chat?
- [ ] Do the skills load (`make-short` and the others)? Ask "what shortsmith skills do you have?"
- [ ] Do the preview frames and the final video look right: scale, framing, captions?
- [ ] Does Codex offer a style before the scene, and a draft render before the final one?
- [ ] Ask for a short with a person in it ("someone running to catch a bus"). Does Codex plan a character, give it a path with `matchSpeed`, and say that it is a stylized figure?
- [ ] Ask for something that falls or crashes. Does Codex use physics, and do you hear the impacts?
- [ ] Ask for a short with an animal in it. Does Codex refuse to build the animal from code, and instead tell you what to download (or use the character builder for a person)?
- [ ] Does Codex show the motion test PNGs at the asset checkpoint and critique them honestly?
- [ ] Ask for someone picking something up. Does the scene use `attach`, and does the object stay in the hand in the preview?
- [ ] Are any tools listed twice? That would mean the plugin's server copy also started; see the troubleshooting table.

## 3. If something goes wrong

| Symptom | Fix |
|---------|-----|
| "Not approved by user" with no form shown | Codex auto-rejected the elicitation. In **Full access** mode Codex declines every approval form: switch the chat to a mode that asks for approval. Otherwise check that the active `approval_policy` has `mcp_elicitations = true`, including in any `[profiles.*]` you use. |
| Preview or render: "shortsmith was updated while Codex was running" | `dist/` was rebuilt after Codex started its server. Restart Codex. |
| Preview or render: "The render page in dist/ was built from different code than this server runs" | Run `npm run build:page`, then restart Codex. |
| "Cannot ask the user for approval: this MCP client does not support elicitation" | Your Codex build lacks form elicitation. Use the `--approval=client` fallback in [codex-setup.md](codex-setup.md). |
| Tool calls time out during render | `tool_timeout_sec` is not applied. Check `[mcp_servers.shortsmith]` in config.toml. |
| shortsmith tools appear twice, or "server shortsmith already exists" | The plugin's own `mcp.json` server also started. Try `[plugins."shortsmith@shortsmith-local".mcp_servers.shortsmith]` `enabled = false`, or delete `plugin/mcp.json` and reinstall the plugin. |
| Plugin won't install or errors on `mcp.json` | Codex may not accept a stdio server in a plugin. Delete `plugin/mcp.json`, reinstall the plugin, and keep the config.toml server. |
| Install script: "already has [mcp_servers.shortsmith]" | Delete your hand-written section (the backup keeps it), then run the script again. |
| "Rendering on CPU (SwiftShader)" | Update GPU drivers. CPU rendering works, but it is slow. |
| narrate: "Could not load the Kokoro voice model" | The first run needs internet to download the model from Hugging Face. Check the connection and try again; it resumes. |
| narrate: 401 or a missing-key error | You are in paid mode: set `ELEVENLABS_API_KEY` for your user and restart Codex, or reinstall in free mode. |
| assets: "Text-to-3D is off (free mode)" | Expected in free mode. Ask for a Poly Haven, library or procedural stand-in. |

To undo the install, restore `~/.codex/config.toml.bak-<time>`, or delete the two `# >>> shortsmith` … `# <<< shortsmith` blocks.

## 4. What was verified, and what was not

Verified here:

- Full test suite on `feat/craft`: 327 passed, 6 skipped.
- The craft e2e through the real stdio server, with the Kokoro voice. I checked the frames: the blocks fall and settle, Maya runs in, stops beside them and waves, and the labels and captions sit where they should. The impact sounds line up with the physics contacts (checked on showcase 07).
- Full test suite on `feat/skills-plugin`: 240 passed. The paid APIs (ElevenLabs, Meshy) are mocked.
- Free mode: the Kokoro voice runs locally, and the slow tests pass with the real model: local Whisper transcribes Kokoro's speech correctly in the same process. The Kokoro e2e video is 17.1 s; Whisper transcribed its audio back word for word, and the captions match the speech. The install module writes `SHORTSMITH_TTS='kokoro'`, `SHORTSMITH_BUDGET_USD='0'` and `SHORTSMITH_TEXT_TO_3D='off'` by default (unit-tested; the script itself was not run).
- End-to-end run through the real stdio server, with a real Poly Haven CC0 model and HDRI and a baked procedural asset. Result: an 18.4 s MP4, H.264 1080×1920 with AAC audio. I checked the captions and frames visually.
- Real Whisper word alignment (slow test).
- Real Poly Haven download (live test).
- The bakery's isolation: no network, and a time limit that kills endless loops.
- The config-editing logic of the install script, tested on sample configs: idempotent, keeps other settings, refuses a conflicting hand-written section.

Not verified (needs you and Codex):

- Codex loading the plugin and its skills, and how the models follow them. The skills were not tested against a model.
- The approval form actually rendering in Codex. The Codex docs don't say which form fields are supported.
- Whether Codex accepts a stdio server in a plugin's `mcp.json` (undocumented), and the exact key for turning it off.
- The install script itself. I was told not to run it, so only its config logic is tested. Run `-DryRun` first.
- Real ElevenLabs and Meshy calls. They are never made here; the live tests are skipped.

Known limits:

- Lighting comes only from the HDRI: there are no cast shadows. Under an overcast sky, models look darker and more saturated than in their studio thumbnails; raise `exposure`.
- `custom` objects (code that runs at render time) are phase 2.
- English narration only.
- Music must be added by hand (`audio.music` in the scene).
- The seed sounds are simple synthesized effects. They are fine for timing and feel, but not studio quality. Import better CC0 sounds with `sfx_import`.
- The procedural characters are stylized figures, not realistic people, and their gait is generated. For realistic people, download a rigged model (Quaternius and Mixamo have free ones) and use `asset_import`. I downloaded nothing without your go-ahead.
- Retargeting needs Mixamo bone names on both rigs. Models with other skeletons can be imported and play their own clips, but they can't share clips.
