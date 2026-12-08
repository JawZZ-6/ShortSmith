# Testing shortsmith in Codex: checklist

Everything is on local branches, stacked in this order: `feat/render-core` → `feat/narration` → `feat/assets` → `feat/skills-plugin` → `feat/craft`. Nothing has been pushed.

**Which branch to test: `feat/craft`.** It is committed and its full suite is green (288 passed, 6 skipped). If anything on it misbehaves, fall back to `feat/skills-plugin` (240 passed, 6 skipped), which has everything except the craft features below.

Craft features on `feat/craft`:

- Done and tested: animation principles (back/elastic/spring eases, anticipation, overshoot, orient, follow-through, wobble, squash); rigid-body physics baked with Rapier; style presets (`style_list`, `style_get`, `style_save`, `project_set_style`) with grain, vignette, colour grade and caption styles; motion blur, handheld sway and focus pulls; on-screen graphics (text, labels, arrows, counters, highlight circles).
- Not done yet: procedural rigged characters, `asset_import` (glb/gltf/fbx) and retargeting, sound design (SFX library, cues, impact SFX, ambience, ducking), draft renders, the skills update for the craft tools (the skills don't mention them yet, so Codex won't use them unprompted), and the craft e2e.

## 0. Sanity check without Codex (free, about 2 minutes)

```powershell
git checkout feat/craft
npm install
npx playwright install chromium
npm run build:page
npm test
npm run e2e
```

`npm test` should end with 288 passed and 6 skipped on `feat/craft` (240 on `feat/skills-plugin`). The skipped tests are the live tests for ElevenLabs, Meshy and Poly Haven, plus the slow Whisper and Kokoro tests (`$env:SHORTSMITH_SLOW='1'` runs those two).

`npm run e2e` drives the real server the way Codex does: script → narration (fake voice) → storyboard → assets → scene → preview → render. It downloads a free Poly Haven duck and HDRI and bakes a procedural pond. At the end it prints the MP4 path, under `~/shortsmith/videos/e2e-rubber-duck-N/out/final.mp4`. Yesterday's run is at `C:\Users\JZJ\AppData\Local\Temp\claude\s\010409420779\scratchpad\shortsmith-e2e.mp4`.

`npm run e2e:kokoro` does the same with the free Kokoro voice, so the MP4 has real speech. Its result is at `C:\Users\JZJ\AppData\Local\Temp\claude\s\221839357915\scratchpad\shortsmith-e2e-kokoro.mp4`. Demo clips of each feature are in `C:\Users\JZJ\shortsmith\showcase\`; start with its README.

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
| script | The narration text, word count, estimated seconds | Reply "approve" (or ask for changes). Then **an approval form appears**: tick it. |
| narration | Path to `audio/narration.wav`, duration, cost $0 (Kokoro; the first run downloads about 370 MB of models, so give it a few minutes) | Listen to the WAV, then approve and tick the form |
| storyboard | A shot table with times, on-screen description, camera and assets | Approve and tick |
| asset plan | Each asset: reuse / Poly Haven / generate / procedural, with the total cost | Approve and tick |
| assets | Path to `assets/contact-sheet.png` | Look at it, then approve and tick |
| scene | 3-6 preview PNG paths | Look at them, then approve and tick |
| render | Path to `out/final.mp4` (the render takes 1-3 minutes) | Watch it, then approve and tick |

Things to watch for, and report back:

- [ ] Does the approval **form** appear, and does ticking it approve the step? This is the most important unknown.
- [ ] Does the model ever approve, or move on to the next step, without your "approve" in chat?
- [ ] Do the skills load (`make-short` and the others)? Ask "what shortsmith skills do you have?"
- [ ] Do the preview frames and the final video look right: scale, framing, captions?
- [ ] Are any tools listed twice? That would mean the plugin's server copy also started; see the troubleshooting table.

## 3. If something goes wrong

| Symptom | Fix |
|---------|-----|
| "Not approved by user" with no form shown | Codex auto-rejected the elicitation. Check that the active `approval_policy` has `mcp_elicitations = true`, including in any `[profiles.*]` you use. |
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

- Full test suite: 240 passed. The paid APIs (ElevenLabs, Meshy) are mocked.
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
