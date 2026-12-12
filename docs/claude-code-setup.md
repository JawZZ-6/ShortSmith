# Setting up shortsmith in Claude Code

Claude Code runs the same server and the same six skills as Codex. Both can be installed on one computer; they share the
asset library and the videos in `SHORTSMITH_HOME` (default `%USERPROFILE%\shortsmith`).

- **Plugin manifest:** `plugin/.claude-plugin/plugin.json`. It declares the six skills and the `shortsmith` stdio server,
  started as `node ${CLAUDE_PLUGIN_ROOT}/../bin/shortsmith-mcp.js`.
- **Marketplace:** `.claude-plugin/marketplace.json` at the repo root, named `shortsmith-local`. A marketplace added from
  a local folder is read in place, so the plugin always runs from this repo (that is why `../bin` works) and a `git pull`
  updates it. Nothing in the repo is rewritten per machine (unlike Codex's `plugin/mcp.json`).

## Install

In the repo folder:

```powershell
npm install
npx playwright install chromium
npm run build:page
powershell -ExecutionPolicy Bypass -File scripts\install-claude.ps1
```

The script:

1. Checks Node (22.18 or newer), `node_modules` and the built render pages.
2. Backs up `~/.claude/settings.json` and adds, leaving everything else alone:
   - `permissions.allow`: `mcp__plugin_shortsmith_shortsmith__*`, so shortsmith's tools run without Claude Code's own
     prompt. ShortSmith's approval forms (script, storyboard, final render, paid spends) still appear.
   - `permissions.ask`: `mcp__plugin_shortsmith_shortsmith__asset_remove`, because it deletes from the library.
   - `env`: `SHORTSMITH_HOME`, `SHORTSMITH_TTS`, `SHORTSMITH_BUDGET_USD`, `SHORTSMITH_TEXT_TO_3D` (free mode by default),
     and `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT = 7200000` (2 hours). Claude Code stops a tool call that is silent for 30
     minutes by default, and a final render on onboard graphics can take longer. A longer or unlimited (`0`) value you
     set yourself is kept.
3. Runs `claude plugin marketplace add <repo>` and `claude plugin install shortsmith@shortsmith-local`.
4. Checks Poly Pizza and Blender and sets `SHORTSMITH_GPU_TIER` for your user (`high` on a dedicated card).

`-Mode paid` switches to ElevenLabs, Meshy and a $5 budget, as in Codex (`docs/codex-setup.md`, section 2). `-DryRun`
prints the new settings and changes nothing.

Without the script, the same thing by hand: in Claude Code run `/plugin marketplace add <repo folder>` and
`/plugin install shortsmith@shortsmith-local`. Without the settings entries the plugin still works, in free mode, but
Claude Code asks before every tool call and a render longer than 30 minutes is cut off.

## Use

Open a **new** terminal (so it sees `SHORTSMITH_GPU_TIER`), go to the folder you want to work in and run `claude`.
`/mcp` should list `plugin:shortsmith:shortsmith` as connected. Then ask, for example, "make a 30-second short about
how a clutch works, with J on the naked bike".

- **Approval forms** are MCP elicitation forms. Claude Code shows them in an interactive session (terminal, and the VS
  Code extension from version 2.1.346). In `claude -p` they are cancelled, so ShortSmith refuses the step: run it
  interactively.
- **Models:** routine steps run well on Sonnet; writing the scene (step 5) gains from Opus.
- **J's world:** the world pack installs the same way as in Codex (`world_install`). Each computer keeps its own library.

## Updating

```powershell
git pull
npm install
npm run build:page
```

Then start a new Claude Code session (or run `/reload-plugins`). Run `install-claude.ps1` again only if this guide or
the README says the settings changed.

## Troubleshooting

- **`/mcp` shows the server failed:** run `node bin\shortsmith-mcp.js` in the repo; it should wait silently for input
  (Ctrl+C to stop). An error there names the cause (usually `npm install` missing).
- **Every tool call asks for permission:** the allow rule is missing; run the install script again, or answer
  "Yes, and don't ask again".
- **"shortsmith was updated or rebuilt while the chat was running":** start a new session.
- **A render stopped after 30 minutes:** `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT` is missing from the settings `env`.
