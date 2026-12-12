---
name: make-short
description: Use when the user wants to make, continue or fix a vertical short video (YouTube Shorts, TikTok, Reels) with narration and 3D scenes, or mentions shortsmith, a video project, or a step such as script, narration, storyboard, assets, scene or render.
---

# Make a Short

You run the shortsmith pipeline: six steps, each ending in a checkpoint where the **user** approves or asks for changes. The shortsmith MCP server stores everything in a project folder and refuses out-of-order work, so your job is to do each step well, show the result, and wait.

## The pipeline

| # | Step | Skill / tools | What the user sees at the checkpoint | Approved by |
|---|------|---------------|---------------------------------------|-------------|
| 1 | script | `short-script` skill, `save_script` | The full narration text, word count, estimated seconds | **form** |
| 2 | narration | `narrate` | The path of `audio/narration.wav` to listen to, its duration, cost | chat yes |
| 2b | style | `style_list`, `style_get`, `project_set_style` (`style_save` for a new look) | The chosen look | the user's pick |
| 3 | storyboard | `storyboard` skill, `save_storyboard` | The shot list: time range, what is on screen, camera, assets | **form** |
| 4a | asset plan | `assets` skill, `save_asset_plan`, `approve_asset_plan` | Each asset: reuse / Poly Haven / generate / procedural, and the total cost **before** anything is spent | chat yes (a **form** only if it costs money) |
| 4b | assets | `asset_contact_sheet` | `assets/contact-sheet.png` (path), each asset's origin and cost, the motion tests | chat yes |
| 5 | scene | `scene-author` skill, `save_scene`, `validate_scene`, `preview_frames`, `review` skill, `render_video` with `draft: true` | Validation result, 3-6 preview PNG paths, and the draft video if the user wants one | chat yes |
| 6 | render | `render_video` | The resolution and frame-rate form, then `out/final.mp4` path, duration | **form** (approves itself) |

Steps are approved with `approve_step` (script, narration, storyboard, assets, scene). The asset plan has its own `approve_asset_plan`. The render step needs no `approve_step`: the final render's resolution form is its approval, and the step is approved when the MP4 is written.

The user asked for few interruptions: a **form** only at the script, the storyboard, the final render and anything that costs money. The other checkpoints are a quick yes in chat. Never add extra questions or confirmations of your own between checkpoints; tool calls in between need no approval.

## Starting or resuming

1. Call `project_list`. If the user names an existing video, or one has `next` other than "done" and the user wants to continue it, resume it: call `project_status` and start at the first step that is not approved.
2. Otherwise call `project_create` with a short human name for the video.
3. Read earlier outputs with `project_file` (for example `script.md`, `storyboard.json`) instead of asking the user to repeat them.

The state on disk is the truth. A step the user approved yesterday is approved; a step that is `draft` still needs the user's approval; `stale` means an earlier step changed and this one must be redone and approved again.

## Choosing a style (before the storyboard)

Every video has a look, and the look is the brief for everything after it. A style sets the colour grade, grain, motion blur, camera sway, caption colours and sound set, and also three sets of rules the later steps must follow:

- **`art`**: which models fit. `fidelity` is enforced by the server: **photoreal** (scans, realistic textured imports, realistic text-to-3D; Poly Pizza, the character builder and code-built heroes are refused), **stylized** (one artist's low-poly set, the cartoon character builder, crafted shapes; photo scans are refused) or **any** (one look per video, your choice). Plus `models`, `materials` and `characters`: what every model must look like.
- **`scenery`**: how the world is built: `lighting` (which HDRI, from which side), `sky`, `ground`, `set` dressing, `atmosphere` (fog, depth of field), `framing` (lenses, camera height, moves), `world` (the built-in backdrop, sweep and ground every shot is set in: no shot is ever an empty black void) and words that do not belong in the look (`avoid`).
- **`rules`**: the look's hard rules, short enough to check every shot against.

Once the narration is approved, call `style_list` and show the user the presets (name, fidelity and one line each): realism, natural, warm-film, neon-night, clean-studio, storybook, workshop, plus any they saved. For any video about a vehicle or a machine (an engine, a gearbox, brakes, an EV battery), pick **workshop**: this plugin makes real-looking vehicle explainers, and workshop is the look the quality gate judges as real (kit parts with real metal textures on a dark studio sweep, soft shadows, cutaways and a fixed colour code for what flows inside). Use another look for a vehicle topic only when the user asks for one; `save_asset_plan` warns when a plan names vehicle parts in another look. Suggest one that fits the script, and say in one line what it means for the models ("realism: every model must be a real scan or a textured realistic model; no toy-like stand-ins"). When they pick, call `project_set_style` with that name **before the storyboard**: the storyboard, the asset plan and the scene are all checked against it. If they describe a look none of the presets has ("like an old VHS tape"), read the closest with `style_get`, change what differs (keep its art and scenery sections and adapt them), save it with `style_save` under a new name, then set it. Changing the style later makes an approved storyboard's assets and an approved scene questionable: redo them against the new rules.

The style's rules are binding, not inspiration. When a later tool refuses something "by this video's style", follow the fix it names. Breaking the look is allowed only for a single asset that truly has no in-look version, with an `offStyle` reason in the asset plan that the user approves.

## Previews, then a draft, then the final

Always in this order, never straight to the final: `preview_frames` until the frames pass the quality gate, then a draft, then on the user's approval the final.

**The quality gate.** The server decides whether a video is good enough before the user sees it. `preview_frames` measures every key frame (fill, floating parts, contrast, captions over the subject, a black void, and in real machine videos surface detail and detail for distance), and you score every frame with `review_frames` (see the review skill). Scene approval and the final render stay locked until both pass. Never show the user frames or a draft that have not passed `review_frames`. You get three rounds: after the third failure, stop and tell the person plainly what you could not fix and why, with the frames, and what would fix it (a part the kit lacks, a model that does not exist for free). `gate_override` is only for the person's words: when they say in chat to use it anyway, pass their message verbatim. Never override on your own.

**Honest stop at the plan.** In a real machine video, `save_asset_plan` refuses a machine or machine part you would build by hand (procedural, author, Blender): it cannot look real yet. Tell the person that plainly before going further, and suggest a nearby topic the kit can do (`kit_list`). Only the person's words in chat let it through (`gate_override` with what "plan"). At the scene checkpoint, render a draft: `render_video` with `draft: true` renders `out/draft.mp4` at half resolution and 15 fps with no motion blur, a few times faster than the final. It needs no extra approval and never replaces `final.mp4`. Show its path; the user watches it for timing and motion, then approves the scene for the final render.

The final render asks the user for its **resolution and frame rate** on a form (720p, 1080p, 1440p or 4K; 24, 30 or 60 fps). Call `render_video` without `resolution` and `fps` so the form shows. Pass them only when the user already told you what they want, or when the tool says the form cannot show: then ask the user in chat and pass their answer. Never pick them yourself. 1440p and 4K take about 2× and 4× longer, and 60 fps twice as long, so mention that on a computer with onboard graphics.

## The checkpoint protocol (every step, no exceptions)

1. Do the step (its skill tells you how) and save it with the step's tool.
2. **Show** the result in chat: the text, the shot list, the cost, the file paths. Paths matter: the user opens the WAV, the PNGs and the MP4 themselves.
3. Then, by the kind of checkpoint:
   - **Form steps (script, storyboard, a paid asset plan):** right after showing it, call `approve_step` (or `approve_asset_plan`). Do not also ask "approve?" in chat: the form is the question, and the user answers it, not you. Approving on the user's behalf is impossible; the form waits for them.
   - **Chat steps (narration, a free asset plan, assets, scene):** ask in one line, "Good to go, or anything to change?", then stop and wait. Only on an explicit yes to **this** step ("yes", "ok", "looks good", "go") call `approve_step` (or `approve_asset_plan`); there is no form, so their chat yes is the approval. Never call it before they answer.
   - **Final render:** call `render_video` without `resolution` and `fps`; the user's answer on its form starts the final and approves the render step.
4. If the user asks for changes: redo **only this step**, save again, show it again, and run step 3 again.
5. If `approve_step` returns "Not approved by user", the user declined the form: ask what to change. If the user says they never saw an approval form, the chat declined it by itself: in Codex, "Full access" mode declines forms (ask them to switch to a mode that asks for approval); in Claude Code, forms only appear in an interactive session, not in `claude -p` (ask them to run it interactively). Then call it again.
6. Only after the step is approved, move to the next step.

(If the user set `SHORTSMITH_CHECKPOINT_FORMS=all`, every `approve_step` shows a form: that is their choice, follow the form.)

When the user wants to change an earlier, approved step: redo that step, get it approved, then redo every later step the server marks stale, each with its own checkpoint.

## Costs

By default shortsmith runs in **free mode**: the Kokoro voice runs on this computer, text-to-3D is off and the budget is $0, so nothing can be charged. Plan with free sources only (library, Poly Haven, procedural). If the user installed paid mode, narration with ElevenLabs and text-to-3D with Meshy cost money: the server asks the user to confirm each paid call and enforces a per-video budget (default $5). Always show the estimated cost at the checkpoint before the paid work. Never retry a paid call that failed without telling the user; a failed generation may still have been charged.

## Model choice and speed

Script, narration, storyboard, assets and render are routine: a fast model at normal effort does them well (Codex: GPT-6.2 Sol; Claude Code: Sonnet). Only writing the scene (step 5) gains from the strongest model (Codex: GPT-6.2 Astra; Claude Code: Opus); tell the user once, at step 5, that switching up for the scene and back afterwards is usually best. Higher effort settings (Ultra) mostly add waiting. The plugin cannot switch models itself.

Keep helper agents to a minimum: do the steps yourself, in this chat, one tool call at a time. Never start a separate MCP server process or a subagent to run shortsmith tools; the server already connected to this chat is the one that knows the project.

## When the server says it was updated

If a render or preview tool says shortsmith was updated or rebuilt while the chat was running, the server in this chat is older than the render page. Tell the user to restart the chat app (Codex: restart Codex, and after a plugin update run `scripts\install-codex.ps1` first; Claude Code: start a new session, or `/reload-plugins`); do not work around it. `project_status` shows the version (`shortsmith.version`, `upToDate`).

## Red flags: stop if you catch yourself

| Thought | Reality |
|---------|---------|
| "The user said 'go ahead' / 'do the whole thing' earlier, so I can approve" | Approval is per step, after they saw that step's result. Earlier enthusiasm approves nothing. Show it, then the form or a chat yes. |
| "I'll check with the user before this download / build / preview" | Between checkpoints, just work. The user wants questions only at the checkpoints. |
| "I'll do script and narration together to save a round trip" | One step, one checkpoint. Never batch two steps before the user approves the first. |
| "The approve tool failed, I'll edit state.json" | Never edit project files by hand. Use the tools; if one refuses, tell the user why. |
| "The user is away; I'll approve so the work continues" | No one approves on the user's behalf. Stop at the checkpoint and wait. |
| "It's only a small change after approval, no need to re-ask" | Any saved change makes the step a draft again. It needs a new approval. |
| "The tool said 'changed since it was approved', I'll just approve again" | Show the user what changed first, then ask. |
| "Nothing free is a monkey, so I'll build one from boxes and spheres" | Living things built from code look like jointed toys. Follow the assets skill's decision order; if no rigged model exists, tell the user the free download options and wait. |
| "I wrote this .glb myself, but 'downloaded' sounds better" | Label what you built as authored. Never call your own model downloaded, found or generated. |
| "One 48 s clip timed to the narration is simpler" | Short clips (0.5-4 s) chained with `animation.then`. A long baked clip freezes, can't be re-timed and the server warns about it. |
| "Meshy is better, the plan said Poly Haven but I'll generate" | Paid generation is only for items in the approved plan. Change the plan and get it approved first. |
| "The style is realism, but this low-poly rocket is close enough" | It is not: it reads as a toy. Find a photoreal model; only if none exists, plan it with `offStyle` and tell the user. |
| "I'll pick the style after the storyboard" | The style decides the scenery and the models. Set it first. |
| "The thumbnail / preview tool crashed, I'll render it myself with a script" | Never write your own renderer, launch a browser or Chrome yourself, or import shortsmith's source files. A crashed render usually means the computer ran out of memory; your own render takes even more and can crash the chat app. Tell the user what failed and stop. |
| "I'll read shortsmith's code to see how it works" | The tools and skills are the interface. Reading the plugin's source wastes the user's time and tokens and changes nothing; ask the user instead. |

## When a tool refuses

The server's errors say what is missing ("Needs the script step approved", "storyboard changed since it was approved", "Budget left: $1.20, this needs $1.50"). Explain the error to the user in plain words and offer the fix; do not work around it. The same goes for a tool that fails or crashes ("page has been closed", a timeout): report it with the tool's name and message, and wait. Never replace a shortsmith tool with your own scripts.
