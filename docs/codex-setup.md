# Setting up shortsmith in Codex

## What Codex's docs say (checked 2026-12-08)

I read Codex's MCP page and its config reference before building `approve_step`. The quotes below are from the Markdown versions of those pages:
<https://learn.chatgpt.com/docs/extend/mcp.md> and <https://learn.chatgpt.com/docs/config-file/config-reference.md>. The old `developers.openai.com/codex/...` URLs now redirect there.

**MCP elicitation.** Codex can show elicitation prompts, but it rejects them by default. The config reference documents `approval_policy.granular.mcp_elicitations` (boolean): "When `true`, MCP elicitation prompts are allowed to surface instead of being auto-rejected." The docs say nothing about form mode, URL mode or form field types. Whether Codex renders the boolean `approve` field that shortsmith sends is **not documented**, so test it once (see "Check that it works").

**Per-tool approval.** Codex has a per-tool setting, `[mcp_servers.<id>.tools.<tool>] approval_mode = "..."`, and a server default, `default_tools_approval_mode`. Supported values are `auto`, `prompt`, `writes` and `approve`. Only `writes` is defined in the docs: "The `writes` mode prompts for tools that aren't marked read-only." **The docs do not define `auto`, `prompt` or `approve`.** No documented value is guaranteed to ask the user before every call.

**Local stdio servers.** `config.toml` supports stdio servers with `command`, `args`, `env`, `env_vars` and `cwd`. Plugin `mcp.json` examples only show `"type": "streamable-http"`, and the docs don't say whether a plugin can declare a stdio server. So, as spec §3 planned, register shortsmith in `config.toml` for now.

**Timeouts.** "`tool_timeout_sec` (optional): Timeout (seconds) for the server to run a tool. Default: `60`." A render takes minutes, so raise this value. "`startup_timeout_sec` ... Default: `10`."

### What that means for approval

`approve_step` must be answered by **you**, never by the model. The server has two ways to get your answer:

1. **Elicitation (default, recommended).** The server asks you directly. If Codex auto-rejects the prompt, nothing gets approved, so this fails safe. To make it work, allow MCP elicitations in Codex (see the config below).
2. **`--approval=client`.** The server treats each `approve_step` call as your approval. Use this only if Codex really asks you before every `approve_step` call. The docs don't say which `approval_mode` value does that, so verify it yourself before relying on it.

If you start the server with neither, and the client can't show elicitations, `approve_step` returns an error that tells you how to fix it. No step can be approved until you do.

## Install

1. Install Node.js 22.18 or newer. The server runs its TypeScript sources directly.
2. In the repo folder, run:
   ```powershell
   npm install
   npx playwright install chromium
   npm run build:page
   ```
3. Choose a workspace folder (default `~/shortsmith`). It holds `library/` (shared assets) and `videos/<slug>/` (one folder per video).

## Register the server in `~/.codex/config.toml`

```toml
[mcp_servers.shortsmith]
command = "node"
args = ["C:\\path\\to\\videomaker\\bin\\shortsmith-mcp.js"]
startup_timeout_sec = 30
# Rendering a 60 s video can take several minutes.
tool_timeout_sec = 1800

[mcp_servers.shortsmith.env]
SHORTSMITH_HOME = "C:\\Users\\<you>\\shortsmith"
```

To let shortsmith's approval prompt reach you, allow MCP elicitations. The granular form of `approval_policy` replaces `on-request`/`never` and controls each prompt category separately. Set the other categories the way you want them. `true` means "let the prompt reach me".

```toml
approval_policy = { granular = { sandbox_approval = true, rules = true, mcp_elicitations = true, request_permissions = true, skill_approval = true } }
```

### Optional: client-side approval (`--approval=client`)

Use this only if the elicitation route doesn't work in your Codex build:

```toml
[mcp_servers.shortsmith]
command = "node"
args = ["C:\\path\\to\\videomaker\\bin\\shortsmith-mcp.js", "--approval=client"]
tool_timeout_sec = 1800

[mcp_servers.shortsmith.tools.approve_step]
# The docs don't say which value forces a prompt on every call. Try "prompt" first,
# then run the check below. If Codex doesn't ask you, remove --approval=client.
approval_mode = "prompt"
```

## Check that it works

1. In Codex, ask: "Create a shortsmith project called approval test". Codex then calls `project_create`.
2. You can't approve a pending step, which is expected. To test approval, create a draft step yourself:
   ```powershell
   node -e "import('./src/project/state.ts').then(m => m.markDraft('approval-test', 'script', 'test'))"
   ```
   Run this from the repo folder with `SHORTSMITH_HOME` set to the same folder as in `config.toml`.
3. Ask Codex: "Approve the script step of approval-test". **You** must get a prompt.
   - Elicitation route: a form titled "Approve script for approval-test?" appears. Approve it, then check `project_status`: `script` is `approved`.
   - If no prompt appears and the tool says "Not approved by user", Codex rejected the elicitation automatically. Check `approval_policy` above.
   - Client route: Codex asks before running the tool. **If it runs the tool without asking, your `approval_mode` value is wrong.** Remove `--approval=client` until you find one that asks.

## GPU

The renderer starts headless Chromium with `--enable-gpu --use-angle=d3d11 --ignore-gpu-blocklist` on Windows. Every preview and render result reports `webglRenderer`. A result that mentions SwiftShader comes with the warning "Rendering on CPU (SwiftShader); expect slow renders. Check GPU drivers." To force the software renderer, for example in CI, set `SHORTSMITH_GPU=0`.
