# Setting up shortsmith in Codex

Shortsmith has two parts:

- the **MCP server** (`bin/shortsmith-mcp.js`, stdio), which does the work: projects, narration, assets, scenes, rendering, approvals and costs
- the **plugin** (`plugin/`), which gives Codex six skills: `make-short`, `short-script`, `storyboard`, `assets`, `scene-author` and `review`

The server is registered in `~/.codex/config.toml`. Codex documents stdio servers there. The plugin is installed from a local marketplace in this repo. The plugin also ships an `mcp.json`, but Codex documents only remote (`streamable-http`) servers in plugins, so the install turns off the plugin's copy of the server and uses the `config.toml` one.

## 1. Prerequisites

- Windows, with a GPU driver that supports WebGL in Chromium (most do)
- Node.js 22.18 or newer (`node -v`)
- Codex (CLI, IDE extension or desktop app)

Then, in the repo folder:

```powershell
npm install
npx playwright install chromium
npm run build:page
```

## 2. Free mode (default) and paid mode

shortsmith installs in **free mode**: nothing it does can cost money.

- **Voice:** Kokoro (Apache-2.0, 82M parameters) runs on this computer's CPU. The first narration downloads its model (about 90 MB) and the Whisper word aligner used for captions (about 280 MB) into `SHORTSMITH_HOME/models`. After that, a 45 s script takes a few seconds. Kokoro's English phonemizer is eSpeak NG (GPL-3.0), bundled by the `kokoro-js` package as WebAssembly. That's fine for making videos; keep it in mind only if you ever redistribute shortsmith.
- **Text-to-3D:** off (`SHORTSMITH_TEXT_TO_3D = 'off'`). Assets come from the library, Poly Haven (CC0) and procedural models.
- **Budget:** `SHORTSMITH_BUDGET_USD = '0'`, so the server refuses any paid call even if a key is set.

Paid mode (`install-codex.ps1 -Mode paid`) switches the voice to ElevenLabs, turns Meshy text-to-3D on and sets a $5 per-video budget. It needs these keys:

| Variable | Used for | Without it |
|----------|----------|------------|
| `ELEVENLABS_API_KEY` | Narration (about $0.08 per 1,000 characters; a 45 s script costs about $0.02) | Use `SHORTSMITH_TTS = 'fake'`: placeholder tones, real timing and captions |
| `MESHY_API_KEY` | Text-to-3D models (about $0.30-0.70 each; needs a Meshy Pro plan) | Use the library, Poly Haven and procedural assets |

Set them for your user and restart Codex so it inherits them:

```powershell
[Environment]::SetEnvironmentVariable('ELEVENLABS_API_KEY', '<your key>', 'User')
```

```powershell
[Environment]::SetEnvironmentVariable('MESHY_API_KEY', '<your key>', 'User')
```

`config.toml` never contains the keys. Its `env_vars` setting forwards them from the environment Codex runs in.

Other settings (set in `[mcp_servers.shortsmith.env]`):

| Variable | Default | Meaning |
|----------|---------|---------|
| `SHORTSMITH_HOME` | `~/shortsmith` | Workspace: `library/` (shared assets), `videos/<id>/` (one folder per video) |
| `SHORTSMITH_TTS` | `kokoro` (install default) | `kokoro` (free, local), `elevenlabs` (paid) or `fake` (placeholder tones, for tests). Unset means `elevenlabs` |
| `SHORTSMITH_BUDGET_USD` | `0` (install default) | Per-video spending limit for paid calls. Unset means `5` |
| `SHORTSMITH_TEXT_TO_3D` | `off` (install default) | `off` refuses text-to-3D; anything else allows Meshy |
| `SHORTSMITH_KOKORO_DTYPE` | `q8` | Kokoro model precision: `q8` (about 90 MB), `fp32` (about 330 MB, slightly cleaner) or `q4` |
| `SHORTSMITH_GPU` | on | `0` forces the software renderer (slow) |

## 3. Install (script)

`scripts/install-codex.ps1` does everything in sections 4 and 5. It backs up `config.toml` first, and running it again replaces only its own marked blocks. To preview the result without changing anything:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-codex.ps1 -DryRun
```

Then run it for real. This installs free mode:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-codex.ps1
```

For paid mode (ElevenLabs voice, Meshy text-to-3D, $5 budget) instead:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-codex.ps1 -Mode paid
```

Options:

- `-Mode free|paid` (default `free`)
- `-Tts kokoro|elevenlabs|fake` overrides the voice the mode picks
- `-BudgetUsd <amount>` overrides the mode's budget (`0` free, `5` paid)
- `-ShortsmithHome <folder>`
- `-CodexConfig <path>`
- `-SkipMarketplace`

The script refuses to touch a hand-written `[mcp_servers.shortsmith]` section from an earlier manual setup. Delete that section and run the script again.

## 4. What goes into `~/.codex/config.toml` (manual install)

At the top of the file, before any `[table]`:

```toml
# Lets shortsmith ask you, not the model, to approve each step and each paid call.
approval_policy = { granular = { sandbox_approval = true, rules = true, mcp_elicitations = true, request_permissions = true, skill_approval = true } }
```

This replaces a plain value such as `approval_policy = "on-request"`. A TOML key may appear only once, so comment out the old line. `mcp_elicitations = true` is the setting that matters: without it, Codex auto-rejects shortsmith's approval prompts, so nothing can ever be approved. That failure is safe, but it blocks the pipeline. The other four categories are set to `true`, which lets their prompts reach you. Adjust them to taste. If you use a `[profiles.*]` section that sets its own `approval_policy`, give it `mcp_elicitations = true` too.

At the end of the file:

```toml
[mcp_servers.shortsmith]
command = "node"
args = ['C:\path\to\videomaker\bin\shortsmith-mcp.js']
startup_timeout_sec = 30
# Renders take minutes; the default is 60 s.
tool_timeout_sec = 1800
# Run shortsmith's tools without Codex's own "allow this tool?" prompt (see "Fewer prompts" below).
default_tools_approval_mode = "auto"
# Forwarded from your environment; never written here.
env_vars = ["ELEVENLABS_API_KEY", "MESHY_API_KEY", "POLYPIZZA_API_KEY", "SHORTSMITH_BLENDER", "SHORTSMITH_GPU_TIER", "SHORTSMITH_CHECKPOINT_FORMS"]

[mcp_servers.shortsmith.env]
SHORTSMITH_HOME = 'C:\Users\<you>\shortsmith'
SHORTSMITH_TTS = 'kokoro'
SHORTSMITH_BUDGET_USD = '0'
SHORTSMITH_TEXT_TO_3D = 'off'

# The plugin bundles the same server; this config.toml entry is the one that runs.
[plugins."shortsmith".mcp_servers.shortsmith]
enabled = false
```

TOML single-quoted strings keep Windows backslashes as typed.

## 5. Install the plugin (skills)

This repo is a local plugin marketplace: `.agents/plugins/marketplace.json` names it `shortsmith-local` and points to `./plugin`.

```powershell
codex plugin marketplace add C:\path\to\videomaker
```

Restart Codex. Open the plugin browser (the Plugins Directory in the desktop app), choose the `shortsmith-local` marketplace and install **Shortsmith**. Codex copies the plugin to `~/.codex/plugins/cache/shortsmith-local/shortsmith/local/` and records `[plugins."shortsmith@shortsmith-local"] enabled = true` in `config.toml`. After you edit the skills, reinstall or upgrade the plugin (`codex plugin marketplace upgrade`) to refresh that copy.

## 6. Check that it works

1. In Codex, ask "list my shortsmith projects". Codex calls `project_list`, which proves the server runs.
2. Ask "make a 30-second short about rubber ducks". The `make-short` skill starts, writes a script and asks you to approve it.
3. Codex shows the script and calls `approve_step`, and **you** must get a form titled "Approve script for …". Answer it; the step becomes approved.
   - If the tool says "Not approved by user" without showing a form, Codex auto-rejected the elicitation. Codex's **Full access** mode declines every MCP form by itself: switch the chat to a mode that asks for approval. Otherwise check `mcp_elicitations = true` (section 4).
   - If the tool says the client cannot show approval prompts, your Codex build lacks form elicitation. See "Fallback" below.

## Updates and the version check

Codex starts the shortsmith server once and copies the plugin's skills when you install it. After updating shortsmith:

1. `npm run build:page` (rebuilds the render page in `dist/` and writes `dist/build.json`, a hash of the code it was built from).
2. Rerun `scripts\install-codex.ps1`.
3. Restart Codex, then click **Install** on Shortsmith in the plugin browser again: Codex keeps its own copy of the skills and only reinstalling refreshes it.

The server compares `dist/build.json` with the code it started with. If the page was rebuilt while Codex was running, previews and renders stop with "shortsmith was updated … Restart Codex" instead of rendering with a mismatched page. `project_status` reports `shortsmith.version`, the two hashes and `upToDate`.

## Why approval works this way

A video has two kinds of checkpoint:

| Checkpoint | How you approve it |
|------------|--------------------|
| script | A form showing the script text |
| narration | Say yes in chat after listening to the WAV |
| storyboard | A form showing the shot list |
| asset plan | Say yes in chat; a form with each price only when the plan costs money |
| assets (contact sheet, motion tests) | Say yes in chat |
| scene (preview frames, draft video) | Say yes in chat |
| final render | The resolution and frame-rate form; accepting it starts the final and approves it |
| every paid call | A form with the cost (and the exact text-to-3D prompt) |

The forms are MCP elicitations that **you** answer, never the model, and they show what you approve read from the project files rather than from the model's description. If Codex cannot show a form, nothing is approved: the design fails safe. On a form step the model shows the result and lets the form ask, so you are not asked twice. On a chat step the model must wait for your yes before it calls `approve_step`.

To get a form at every checkpoint again (the original behaviour), set a user environment variable and restart Codex:

```powershell
[Environment]::SetEnvironmentVariable('SHORTSMITH_CHECKPOINT_FORMS', 'all', 'User')
```

### Fewer prompts: Codex's own tool approvals

Separately from shortsmith's forms, Codex can ask "allow this tool?" before each MCP tool call. The installer sets `default_tools_approval_mode = "auto"` for shortsmith, and every shortsmith tool declares MCP annotations (`readOnlyHint`, `destructiveHint`, `openWorldHint`), so Codex runs them without asking. Only `asset_remove` (deletes a library asset) is marked destructive, so Codex still asks before it. Shell commands Codex runs outside its sandbox still ask, as before.

The Codex config reference lists `auto | prompt | writes | approve` for `default_tools_approval_mode` but doesn't define them; third-party write-ups describe `auto` as running tools that aren't marked destructive. If Codex still asks before each shortsmith tool, try `"approve"` in its place.

### Keep `SHORTSMITH_HOME` out of Codex's reach

Approvals and the budget are stored in `SHORTSMITH_HOME/videos/<id>/state.json`. Codex's sandbox lets the model write files inside the folder you run Codex in, and inside any `writable_roots`. If that area includes `SHORTSMITH_HOME`, the model could edit `state.json` directly and bypass the approval forms.

So start Codex from a folder that does not contain `SHORTSMITH_HOME`. Don't use your home folder or `~/shortsmith`; an empty folder such as `~/shorts-chat` works. Don't add `SHORTSMITH_HOME` to `writable_roots`. The MCP server runs outside the sandbox, so it can still write there.

Codex docs, checked 2026-12-08:

- `approval_policy.granular.mcp_elicitations`: "When `true`, MCP elicitation prompts are allowed to surface instead of being auto-rejected."
- The docs do not say which form field types Codex renders. Shortsmith sends a single boolean field, so step 3 above is the check.

### Fallback: client-side approval (`--approval=client`)

Use this only if elicitation forms never appear in your Codex build. Add `"--approval=client"` to `args`. The server then treats each `approve_step` call as your approval, and Codex must ask you before every such call:

```toml
[mcp_servers.shortsmith.tools.approve_step]
approval_mode = "prompt"

[mcp_servers.shortsmith.tools.approve_asset_plan]
approval_mode = "prompt"
```

The docs don't define what `prompt` does, so test it. If Codex runs `approve_step` without asking you, remove `--approval=client`. Paid calls (narration, text-to-3D) still need the elicitation form even in this mode.

## Timeouts and long calls

- `render_video`: about 1-5 minutes for a 30-60 s video on a GPU without motion blur. With motion blur (most styles turn it on), frames where something moves render 4-6 times (one per blur sample); still frames render once. A 60 s short full of movement can take 15-25 minutes, so offer a draft (`draft: true`, no blur) first.
- `asset_generate_3d`: 1-5 minutes.

All of these fit in `tool_timeout_sec = 1800`.

## GPU

The renderer starts headless Chromium with `--enable-gpu --use-angle=d3d11 --ignore-gpu-blocklist`. Every preview and render result reports `webglRenderer`. A result that mentions SwiftShader comes with the warning "Rendering on CPU (SwiftShader); expect slow renders. Check GPU drivers."
