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

## 2. API keys (optional, paid)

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
| `SHORTSMITH_TTS` | ElevenLabs | `elevenlabs` or `fake` (free placeholder voice) |
| `SHORTSMITH_BUDGET_USD` | `5` | Per-video spending limit for paid calls |
| `SHORTSMITH_GPU` | on | `0` forces the software renderer (slow) |

## 3. Install (script)

`scripts/install-codex.ps1` does everything in sections 4 and 5. It backs up `config.toml` first, and running it again replaces only its own marked blocks. To preview the result without changing anything:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-codex.ps1 -DryRun
```

Then run it for real. Add `-Tts fake` for a free trial run without ElevenLabs:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-codex.ps1
```

Options:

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
# Forwarded from your environment; never written here.
env_vars = ["ELEVENLABS_API_KEY", "MESHY_API_KEY"]

[mcp_servers.shortsmith.env]
SHORTSMITH_HOME = 'C:\Users\<you>\shortsmith'
SHORTSMITH_TTS = 'elevenlabs'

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
3. Say "approve". Codex calls `approve_step`, and **you** must get a form titled "Approve script for …". Answer it; the step becomes approved.
   - If the tool says "Not approved by user" without showing a form, Codex auto-rejected the elicitation. Check `mcp_elicitations = true` (section 4).
   - If the tool says the client cannot show approval prompts, your Codex build lacks form elicitation. See "Fallback" below.

## Why approval works this way

`approve_step`, `approve_asset_plan` and every paid call must be answered by **you**, never by the model. The server asks you directly with an MCP elicitation form. If Codex cannot show the form, nothing is approved: the design fails safe. The skills also tell the model to ask you in chat first. The server-side prompt is the real gate.

The form shows what you are approving, read from the project files rather than from the model's description:

| Step | The form shows |
|------|----------------|
| script | The script text |
| narration | The WAV path |
| storyboard | The shot list |
| asset plan | Each item, with prompts and prices |
| assets | The contact-sheet path |
| scene | The preview paths |
| render | The MP4 path |

Every paid call shows its cost and, for text-to-3D, the exact prompt.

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

- `render_video`: about 1-5 minutes for a 30-60 s video on a GPU.
- `asset_generate_3d`: 1-5 minutes.

All of these fit in `tool_timeout_sec = 1800`.

## GPU

The renderer starts headless Chromium with `--enable-gpu --use-angle=d3d11 --ignore-gpu-blocklist`. Every preview and render result reports `webglRenderer`. A result that mentions SwiftShader comes with the warning "Rendering on CPU (SwiftShader); expect slow renders. Check GPU drivers."
