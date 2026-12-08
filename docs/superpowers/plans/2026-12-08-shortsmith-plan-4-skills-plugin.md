# Shortsmith Plan 4: Skills and Codex Plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make shortsmith usable from Codex end to end: the six skills that drive the pipeline with a user checkpoint after every step, the few remaining MCP tools the skills need (storyboard, scene save, project listing and reading), the plugin package, the Codex setup doc and an install script.

**Architecture:** The skills only orchestrate and teach. The server enforces order, approvals (elicitation), budget and validation, so a skill that goes wrong still cannot approve or spend on its own. The plugin package is a small `plugin/` folder (manifest, skills, mcp.json) listed by a repo-local marketplace, so Codex never copies `node_modules`. The MCP server itself is registered in `~/.codex/config.toml` as a stdio server (documented and reliable); the plugin's `mcp.json` stdio entry is generated with an absolute path by the install script, and disabled by default because Codex documents only `streamable-http` for plugin `mcp.json` (see Global Constraints).

**Tech Stack:** Plans 1-3. PowerShell 5.1 for the install script.

**Spec:** `docs/superpowers/specs/2026-12-08-shortsmith-design.md` (§5, §6.1, §6.2, §3 plugin format, §11).

## Global Constraints

- Codex plugin facts (developers.openai.com/plugins/build/plugins and learn.chatgpt.com docs, checked 2026-12-08): manifest `plugin.json` at the plugin root (`name`, `version`, `description`, `author`, `license`, `keywords`, OpenAI fields under `extensions["com.openai"].interface`); skills at `skills/<name>/SKILL.md` with frontmatter `name` and `description` only; `mcp.json` `{ "mcpServers": { ... } }`, documented only with `"type": "streamable-http"` (stdio is **not documented**); local install through a marketplace file `.agents/plugins/marketplace.json` `{ name, plugins: [{ name, source: { source: 'local', path: './plugin' }, policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category }] }` and `codex plugin marketplace add <path>`, then `/plugins`. Per-plugin server override: `[plugins."<plugin>@<marketplace>".mcp_servers.<server>] enabled = false`.
- config.toml (same docs): `[mcp_servers.shortsmith]` `command`, `args`, `env`, `env_vars`, `cwd`, `startup_timeout_sec` (default 10), `tool_timeout_sec` (default 60); `approval_policy = { granular = { sandbox_approval, rules, mcp_elicitations, request_permissions, skill_approval } }`.
- Env: `ELEVENLABS_API_KEY`, `MESHY_API_KEY` (forwarded with `env_vars`, never written into files), `SHORTSMITH_HOME`, `SHORTSMITH_TTS` (`fake` for free test narration).
- Skills never call `approve_step`/`approve_asset_plan` without first showing the result and asking the user in the conversation, never claim approval for the user, never skip a checkpoint, and always resume from `project_status`.
- The install script is written, parsed for syntax and documented, but **not run**; the user's Codex config is not touched.

## Review Focus

1. **The user says "looks good, keep going" once and the model then runs several steps.** Skills must stop at every checkpoint (one approval per step), and the server refuses out-of-order steps anyway (Task 2's skill text; server order checks from Plans 1-3).
2. **A storyboard whose shots leave gaps or run past the narration.** `save_storyboard` refuses it with the exact shot and times (Task 1).
3. **Codex is restarted mid-video.** `make-short` calls `project_list`/`project_status` and resumes at the first step that is not approved, redoing stale steps (Task 2).
4. **The install script runs twice.** It must not duplicate config entries and must keep a backup each time (Task 3).
5. **A skill names a tool that does not exist.** A test cross-checks every backticked tool name in the skills against the server's tool list (Task 3).

---

### Task 1: Storyboard, scene save and project tools

**Files:**
- Create: `src/storyboard/schema.ts`, `src/tools/storyboard.ts`
- Modify: `src/tools/project.ts` (`project_list`, `project_file`), `src/tools/scene.ts` (`save_scene`), `src/server.ts`
- Test: `test/tools/storyboard.test.ts`

**Interfaces:**
- Produces:
  - `StoryboardSchema`: `{ version: 1, shots: [{ id, from, to, narration, onScreen, camera: { type: 'static'|'orbit'|'dolly'|'follow'|'crane', note? }, assets: string[] }] }` (min 1 shot).
  - `checkStoryboard(sb, narrationSec, lastWordEnd): { errors: ValidationError[]; warnings: string[] }`: first shot from 0; shots contiguous (no gap or overlap, tolerance 0.05 s); last shot ends between `lastWordEnd` and `narrationSec + 1`; warnings for shots shorter than 2 s or longer than 6 s; duplicate ids are errors.
  - MCP `save_storyboard({ id, storyboard })` → `{ ok, errors, warnings, file? }`; writes and drafts only when ok. Needs narration approved.
  - MCP `save_scene({ id, scene })` → writes `scene.json`, runs `validateScene`; when ok drafts `scene`. Returns `{ ok, errors }`.
  - MCP `project_list()` → `{ projects: [{ id, createdAt, next: Step | 'done', steps }] }` newest first; `next` = first step not approved.
  - MCP `project_file({ id, file })` → `{ file, content }` for `script.md | storyboard.json | assets.json | scene.json | audio/words.json | costs.json | state.json`.

- [ ] **Step 1: Write failing tests** for each rule above (gap, overlap, late end, early end before the last word, warnings, narration not approved, ok → draft), `save_scene` ok/invalid, `project_list` order and `next`, `project_file` refusing `../x` and unknown files.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat: storyboard, scene save and project tools`

### Task 2: The six skills

**Files:** `plugin/skills/{make-short,short-script,storyboard,assets,scene-author,review}/SKILL.md`

Each skill: frontmatter `name`, `description` ("Use when ..."). Content contracts:
- `make-short`: the pipeline table (step → tool → what the user sees), the checkpoint protocol (show → ask in chat → on an explicit yes call the approve tool, which asks the user again through Codex; on changes redo only that step), resume from `project_list`/`project_status`, stale handling, recommend GPT-6.2 Astra for complex scenes, and a red-flags list (approving because the user said "go ahead" earlier, batching two steps, editing files by hand).
- `short-script`: hook in the first 2 s, 30-60 s at 150 wpm (75-150 words), one idea, loop/payoff ending, narration only (no stage directions, no emoji), numbers written as spoken; `save_script`.
- `storyboard`: read `audio/words.json` via `project_file`, cut on word boundaries, shots 2-6 s, every shot lists its assets by plain names, camera vocabulary; `save_storyboard`.
- `assets`: search → Poly Haven → text-to-3D → procedural; the plan (`save_asset_plan`) with cost, `approve_asset_plan`, then fetch/generate/bake/use, then `asset_contact_sheet`; Meshy prompt tips; procedural code contract; naming and tagging rules.
- `scene-author`: the scene schema with one complete example, units and conventions, lighting/realism recipes, camera vocabulary mapped to shots, caption/audio wiring, `save_scene`, then `preview_frames` and the `review` skill.
- `review`: checklist for preview frames (scale, clipping, floating objects, empty frames, captions readable and not covering the subject, exposure) and how to report.

- [ ] **Step 1:** Write the six skills.
- [ ] **Step 2:** Covered by Task 3's consistency test.
- [ ] **Step 3: Commit** `feat: shortsmith skills`

### Task 3: Plugin package, Codex setup doc, install script

**Files:**
- Create: `plugin/plugin.json`, `plugin/mcp.json`, `.agents/plugins/marketplace.json`, `scripts/install-codex.ps1`, `test/plugin/package.test.ts`
- Modify: `docs/codex-setup.md` (rewrite), `package.json` (`files`/scripts)

- [ ] **Step 1: Write failing tests:** `plugin.json` and the marketplace parse and agree on the name; every skill has `name` = folder and a `description` starting "Use when"; every `` `tool_name` `` mentioned in a skill is a registered server tool; `mcp.json` declares server `shortsmith`; `install-codex.ps1` parses without errors (PowerShell parser, not executed).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat: Codex plugin package, setup doc and install script`

### Task 4: End-to-end run

**Files:** `scripts/e2e.ts`

- [ ] **Step 1:** An in-process MCP client (elicitations answered "yes" by the script, standing in for the user) drives the full tool sequence with `SHORTSMITH_TTS=fake`: project → save_script → approve → narrate → approve → save_storyboard → approve → save_asset_plan → approve_asset_plan → asset_fetch_polyhaven (real model + HDRI) → asset_create_procedural → asset_contact_sheet → approve → save_scene → preview_frames → approve → render_video. Expected: an MP4 at `videos/<id>/out/final.mp4` with real assets and captions.
- [ ] **Step 2: Commit** `chore: end-to-end run through the MCP tools`
