---
name: make-short
description: Use when the user wants to make, continue or fix a vertical short video (YouTube Shorts, TikTok, Reels) with narration and 3D scenes, or mentions shortsmith, a video project, or a step such as script, narration, storyboard, assets, scene or render.
---

# Make a Short

You run the shortsmith pipeline: six steps, each ending in a checkpoint where the **user** approves or asks for changes. The shortsmith MCP server stores everything in a project folder and refuses out-of-order work, so your job is to do each step well, show the result, and wait.

## The pipeline

| # | Step | Skill / tools | What the user sees at the checkpoint |
|---|------|---------------|---------------------------------------|
| 1 | script | `short-script` skill, `save_script` | The full narration text, word count, estimated seconds |
| 2 | narration | `narrate` | The path of `audio/narration.wav` to listen to, its duration, cost |
| 2b | style | `style_list`, `style_get`, `project_set_style` (`style_save` for a new look) | The chosen look (no approval step: the user's choice is the approval) |
| 3 | storyboard | `storyboard` skill, `save_storyboard` | The shot list: time range, what is on screen, camera, assets |
| 4a | asset plan | `assets` skill, `save_asset_plan`, `approve_asset_plan` | Each asset: reuse / Poly Haven / generate / procedural, and the total cost **before** anything is spent |
| 4b | assets | `asset_contact_sheet` | `assets/contact-sheet.png` (path), each asset's origin and cost |
| 5 | scene | `scene-author` skill, `save_scene`, `validate_scene`, `preview_frames`, `review` skill, `render_video` with `draft: true` | Validation result, 3-6 preview PNG paths, and the draft video if the user wants one |
| 6 | render | `render_video` | `out/final.mp4` path, duration |

Every step is approved with `approve_step` (step names: script, narration, storyboard, assets, scene, render). The asset plan has its own `approve_asset_plan`.

## Starting or resuming

1. Call `project_list`. If the user names an existing video, or one has `next` other than "done" and the user wants to continue it, resume it: call `project_status` and start at the first step that is not approved.
2. Otherwise call `project_create` with a short human name for the video.
3. Read earlier outputs with `project_file` (for example `script.md`, `storyboard.json`) instead of asking the user to repeat them.

The state on disk is the truth. A step the user approved yesterday is approved; a step that is `draft` still needs the user's approval; `stale` means an earlier step changed and this one must be redone and approved again.

## Choosing a style (before the storyboard)

Every video has a look: colour grade, grain, motion blur, camera sway, caption colours, sound set. Once the narration is approved, call `style_list` and show the user the presets (name and one line each): natural, warm-film, neon-night, clean-studio, storybook, plus any they saved. Suggest one that fits the script. When they pick, call `project_set_style` with that name. If they describe a look none of the presets has ("like an old VHS tape"), read the closest with `style_get`, change what differs and save it with `style_save` under a new name, then set it. The scene inherits the style; changing it later makes an approved scene stale.

## Previews, then a draft, then the final

Always in this order, never straight to the final: `preview_frames` (seconds) until the frames pass the review skill, then a draft, then on the user's approval the final. At the scene checkpoint, render a draft: `render_video` with `draft: true` renders `out/draft.mp4` at half resolution and 15 fps with no motion blur, a few times faster than the final. It needs no extra approval and never replaces `final.mp4`. Show its path; the user watches it for timing and motion, then approves the scene for the final render.

The final render asks the user for its **resolution and frame rate** on a form (720p, 1080p, 1440p or 4K; 24, 30 or 60 fps). Call `render_video` without `resolution` and `fps` so the form shows. Pass them only when the user already told you what they want, or when the tool says the form cannot show: then ask the user in chat and pass their answer. Never pick them yourself. 1440p and 4K take about 2× and 4× longer, and 60 fps twice as long, so mention that on a computer with onboard graphics.

## The checkpoint protocol (every step, no exceptions)

1. Do the step (its skill tells you how) and save it with the step's tool.
2. **Show** the result in chat: the text, the shot list, the cost, the file paths. Paths matter: the user opens the WAV, the PNGs and the MP4 themselves.
3. **Ask**: "Approve this step, or tell me what to change." Then stop and wait for the user's reply.
4. If the user asks for changes: redo **only this step**, save again, show it again, ask again.
5. If the user's reply is an explicit yes to **this** step ("approve", "yes", "looks good", "ship it"): call `approve_step` (or `approve_asset_plan`). The server asks the user once more through Codex; that second confirmation is theirs to give, not yours.
6. If `approve_step` returns "Not approved by user", ask what to change. Do not call it again until the user has said yes again in chat. If the user says they never saw an approval form, the chat is in Codex "Full access" mode, which declines forms by itself: ask them to switch to a mode that asks for approval, then call it again.
7. Only after the step is approved, move to the next step.

When the user wants to change an earlier, approved step: redo that step, get it approved, then redo every later step the server marks stale, each with its own checkpoint.

## Costs

By default shortsmith runs in **free mode**: the Kokoro voice runs on this computer, text-to-3D is off and the budget is $0, so nothing can be charged. Plan with free sources only (library, Poly Haven, procedural). If the user installed paid mode, narration with ElevenLabs and text-to-3D with Meshy cost money: the server asks the user to confirm each paid call and enforces a per-video budget (default $5). Always show the estimated cost at the checkpoint before the paid work. Never retry a paid call that failed without telling the user; a failed generation may still have been charged.

## Model choice and speed

Script, narration, storyboard, assets and render are routine: GPT-6.2 Sol at normal effort does them well and fast. Only writing the scene (step 5) gains from GPT-6.2 Astra; tell the user once, at step 5, that switching to Astra for the scene and back to Sol afterwards is usually best. Higher effort settings (Ultra) mostly add waiting. The plugin cannot switch models itself.

Keep helper agents to a minimum: do the steps yourself, in this chat, one tool call at a time. Never start a separate MCP server process or a subagent to run shortsmith tools; the server already connected to this chat is the one that knows the project.

## When the server says it was updated

If a render or preview tool says shortsmith was updated or rebuilt while Codex was running, the server in this chat is older than the render page. Tell the user to restart Codex (and, after a plugin update, to run `scripts\install-codex.ps1` first); do not work around it. `project_status` shows the version (`shortsmith.version`, `upToDate`).

## Red flags: stop if you catch yourself

| Thought | Reality |
|---------|---------|
| "The user said 'go ahead' / 'do the whole thing' earlier, so I can approve" | Approval is per step, after they saw that step's result. Earlier enthusiasm approves nothing. Show, ask, wait. |
| "I'll do script and narration together to save a round trip" | One step, one checkpoint. Never batch two steps before the user approves the first. |
| "The approve tool failed, I'll edit state.json" | Never edit project files by hand. Use the tools; if one refuses, tell the user why. |
| "The user is away; I'll approve so the work continues" | No one approves on the user's behalf. Stop at the checkpoint and wait. |
| "It's only a small change after approval, no need to re-ask" | Any saved change makes the step a draft again. It needs a new approval. |
| "The tool said 'changed since it was approved', I'll just approve again" | Show the user what changed first, then ask. |
| "Nothing free is a monkey, so I'll build one from boxes and spheres" | Living things built from code look like jointed toys. Follow the assets skill's decision order; if no rigged model exists, tell the user the free download options and wait. |
| "I wrote this .glb myself, but 'downloaded' sounds better" | Label what you built as authored. Never call your own model downloaded, found or generated. |
| "One 48 s clip timed to the narration is simpler" | Short clips (0.5-4 s) chained with `animation.then`. A long baked clip freezes, can't be re-timed and the server warns about it. |
| "Meshy is better, the plan said Poly Haven but I'll generate" | Paid generation is only for items in the approved plan. Change the plan and get it approved first. |

## When a tool refuses

The server's errors say what is missing ("Needs the script step approved", "storyboard changed since it was approved", "Budget left: $1.20, this needs $1.50"). Explain the error to the user in plain words and offer the fix; do not work around it.
