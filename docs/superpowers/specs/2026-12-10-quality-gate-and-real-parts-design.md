# ShortSmith: quality gate and real-looking parts

Date: 2026-12-10. Status: draft for the person's approval. Builds on the motorbike explainers design (`2026-12-10-motorbike-explainers-design.md`); this replaces its "part 2" and adds the gate.

## Why

The first real test of the motorbike branch ("carburettor vs EFI", office PC, Codex on GPT-6.2 Sol) produced a draft the person called "utterly ugly" and "not even one bit realistic". Codex reviewed its own frames, judged them fine, and offered the final render. The person does not want to fix videos by hand. In their words: *"I want the plugin to decide that this looks like crap and produce something better."*

So the plugin must do two things it does not do today:

1. **Know when a result is bad**, by measurement and by a strict, forced review, and refuse to show it or finish it.
2. **Have something better to fall back on**: parts that actually look like real machined and cast metal, lit and framed well, so that fixing a failed check is possible.

What the failed draft showed (frames in `/mnt/project-files/motorbike/carb-vs-efi-codex-draft-frames.png`):

- Hand-built hero machines (carburettor, throttle body, ECU) that read as clean CAD toys: no casting texture, no fasteners, no wear.
- Parts floating in mid-air, disconnected from the engine, with half the frame empty.
- The pale `clean-studio` look: white parts on a white sweep, no contrast.
- Reused planet effects standing in for air and fuel flow.
- The kit engine in its plain draft build, with untextured metal.

The server already warned about some of this (the framing check exists in `src/render/framing.ts`), but warnings are advisory and Codex moved on.

## Goals

1. **Bad results are blocked, not reported.** The scene step and the final render are locked until the preview frames pass measured checks and a scorecard. Codex fixes and retries on its own; the person sees a draft only after it passes.
2. **The plugin says no early when it cannot do a subject well.** At the asset plan, a hero machine the kit cannot build is refused in the machine looks, with what it can do instead, before anything is rendered.
3. **Kit parts look real.** Detailed Blender builds of every part-1 part (cast and machined surfaces, fillets, fasteners, gaskets, wear), with the same node names and pivots as the draft, so they drop in.
4. **Drafts look decent too, without Blender.** Real CC0 PBR texture sets and ambient occlusion in the three.js renderer, so the office PC's drafts are not flat grey.
5. **A darker, contrasty workshop look** that machine videos are steered into.
6. **Framing that fills the tall frame** and keeps captions off the subject, without the author guessing camera numbers.

## Non-goals

- Fuel-system parts (carburettor, throttle body, injector). Carb vs EFI stays out of reach until a later kit part. With this design, the plugin says so at the plan step instead of improvising.
- Air, fuel and oil flow visuals (motorbike design part 3).
- The Blender final render (still the unapproved 2026-12-09 design).
- Any change to videos already made. Test videos are evidence only.
- Paid services. Everything stays free: CC0 textures, local Blender, local checks.

## Anti-goals (failure even if it works)

- A gate that Codex can talk its way past, for example by filling the scorecard with "yes" without looking.
- A gate so strict that every video is blocked. Thresholds are calibrated on real frames: today's failed draft must fail, and a good reference must pass.
- Realism faked with filters (heavy grain, blur, vignette) over toy geometry.
- Different results between the draft and detailed builds in anything but detail: same pivots, same motion, same labels.

## Constraints

- Free and local. Office PC: onboard GPU, no Blender assumed. Home PC: RX 9070, Blender 5.3.1.
- About 3 approval forms per video. The gate adds no form: it works between Codex and the server.
- Determinism: the same inputs give byte-identical frames (existing tests).
- Blender scripts that import `bpy` are GPL and live in `blender/`.
- Asset libraries stay separate per PC. A detailed build happens on whichever PC has Blender.

## Approaches considered

1. **Stricter review skill only.** Tell Codex to judge harder. Cheap, but it is exactly what failed today: the same model that made the frames grades them.
2. **Server metrics only.** Objective and impossible to argue with, but pixels alone cannot tell "toy" from "real" reliably.
3. **Both, plus reference stills (chosen, my recommendation).** The server measures what can be measured and blocks on it. Codex must also fill in a fixed scorecard per frame against reference stills that the plugin ships, and the server checks that the scorecard exists for the exact frames being approved. Neither alone is enough; together they catch the failures above.

Rejected: a paid image-judging API (not free), and a local "aesthetic score" model (a large download with no proven link to "looks like a real machine"; can be revisited).

The person picked "gate plus real-looking parts" together (2026-12-10 12:08Z), because a gate with no better parts to fall back on would only block.

## Design

### 0. Which videos the gate covers (my call)

- **Craft checks apply to every video**, in every look: Fill, Contrast, Floating, Captions clear, Void, and scorecard questions 3, 4 and 6. A duck in a storybook look must still fill the frame and not float.
- **Realism checks apply to "real" videos**: any look with `fidelity: photoreal` (including `workshop`), and any video whose asset plan has a kit item or a machine subject, whatever its look. That last rule is what catches today's draft, which used `clean-studio`. Realism checks are Surface detail, Detail for distance, and scorecard questions 1, 2 and 5.
- **Which frames are gated is the server's choice, not Codex's**: the middle of every storyboard shot, the end of every reveal's ease-in, and every frame where a label is up. Codex may add frames, but cannot leave these out.

### 1. Measured checks (the gate's eyes)

`preview_frames` and draft renders run these checks on every frame and save a report next to the frames (`previews/quality.json`, keyed by the scene hash). Each failed check has a plain message that says what to change.

| Check | Measures | Fails when (starting values, calibrated in testing) |
|---|---|---|
| **Fill** | Share of the frame covered by subject pixels (a per-object mask rendered alongside the frame) and the subject box height (existing framing check) | Subject pixels under 25% of the frame, or subject height under 40% |
| **Floating** | Each subject's lowest point against the ground or the object under it, outside a hold, physics or a flying motion | A gap over 2 cm with nothing in between, unless the object is marked `"floats": "<reason>"` (an exploded view, a part lifted on purpose) |
| **Contrast** | Mean luminance difference between subject pixels and background pixels, plus the subject's own tonal range | Subject vs background difference under 0.12, or subject tonal range (5th-95th percentile) under 0.25 |
| **Surface detail** | High-frequency luminance variation inside the subject mask at screen scale | Surfaces under a set roughness of variation: flat, single-colour, toy-like |
| **Detail for distance** | The hero's triangles per screen area, and whether its materials carry texture maps | Hero fills over 30% of the frame with fewer triangles than the closeness needs, or with no texture maps in a photoreal or workshop look |
| **Captions clear** | Overlap of the caption box with subject pixels | Over 15% of the caption box covers the hero |
| **Void** | Existing near-black frame check | As today |

A per-object mask is a second cheap render pass with flat ID colours (no lights, no post). It also lets the server say which object failed ("the ECU covers 3% of the frame").

The draft and detailed builds both pass the "detail for distance" and "surface detail" checks only when they have real materials. This is deliberate: it pushes the author to the kit and to textured models.

### 2. The scorecard (the gate's judgement)

A new tool, `review_frames`, takes Codex's answers for each preview frame to a fixed set of questions, each with a yes or no and one line of evidence naming what is on screen:

1. Would a viewer believe this is a photo or film of a real object, not a 3D model?
2. Is it at least as good as the matching reference still (named by the tool)?
3. Is every part attached to something real (no parts hanging in the air without a reason)?
4. Does the subject fill the frame, with nothing important under the captions or the platform buttons?
5. Do the materials look like what they are (cast aluminium, machined steel, rubber), with wear?
6. Does the frame show what the narration says at that moment?

- The tool returns the reference stills to compare against, shipped in `references/<style>/`: stills of the detailed builds, and stills of the textured draft builds for a PC without Blender (my call: the office PC can finish a machine video from textured drafts, compared against the draft references; the detailed build is better but not required).
- The server stores the scorecard with the scene hash and the frame hashes. `approve_step` for the scene and `render_video` without `draft` refuse unless the latest preview frames have both a passing measured report and a scorecard with every answer yes.
- A "no" answer must say what will change. The skill makes Codex fix it, render previews again and re-score.

### 3. Retry and honest stop

- **Retry budget**: Codex gets three fix rounds per scene on its own. A round is one failing `review_frames` call (rendering previews while composing does not count). The count resets when Codex goes back to the asset step or the storyboard changes. After the third failure, the server stops accepting `approve_step` for the scene. Codex tells the person plainly what it could not fix and why, shows the frames, and suggests what would fix it (a part the kit lacks, a model that does not exist for free). It does not show the draft as a result.
- **Honest stop at the plan**: in "real" videos (section 0), `save_asset_plan` refuses an item built with `procedural`, `author` or `blender` when its subject is a machine or a machine part. The message lists the kit's types and says the subject cannot be made real yet. The make-short skill tells the person before writing the storyboard, and suggests a nearby topic the kit can do. Supporting props (a stand, a spanner) stay allowed. A machine is recognised by its `subject` and also by name (a list of machine and vehicle part words: carburettor, injector, throttle body, gearbox, ...), so labelling a carburettor a "prop" does not get it through. `offStyle` no longer passes a machine item in a real video.
- **Style steer**: when the asset plan has a kit item, the server warns at the plan if the project's style is not `workshop` or a photoreal look, and the make-short skill picks `workshop` for how-it-works topics.

### 4. Real materials for both builds

- A material set for kit parts: sand-cast aluminium, die-cast aluminium, machined aluminium, machined steel, black oxide, painted steel, chrome, brass, rubber, gasket paper.
- **Draft (three.js)**: each material uses a CC0 PBR texture set (colour, normal, roughness, and AO where available) from ambientCG or Poly Haven, downloaded once per PC at the asset step (by `asset_build_kit`), never during a preview or render. A render with the textures missing stops with a message saying which step to run; it never falls back to flat materials, and applied with triplanar mapping (no UV work needed). Plus a GTAO ambient occlusion pass in the renderer, which grounds parts in their crevices. Wear (edge brightening on raised edges, grime in cavities) comes from a curvature term computed from the mesh.
- **Detailed (Blender)**: the same material names, built procedurally in Blender (noise, edge wear from pointiness or AO, machining marks on machined faces) and baked to textures in the GLB, so three.js renders them as-is.

### 5. Detailed Blender builds of the kit parts

A tested recipe per part in `blender/parts/engine_4t.py`, driven by the same parameters and node layout as the draft:

- Cast parts (crankcase, cylinder, head, cover): fillets where walls meet, draft angles on fins, rounded fin tips, casting parting lines, bolt bosses with real bolts and washers, a head gasket line, spark plug thread and hex.
- Machined parts (crankshaft, conrod, piston, valves, camshaft): chamfers, lathe marks on turned faces, ring grooves, the piston crown's valve reliefs.
- Chain: real link plates and rollers.
- A **parity test** (Blender-gated in the test suite): every node of the draft exists in the detailed build with the same origin and axes within 0.5 mm; the detailed build moves identically under the same mechanism.
- `asset_build_kit` gains `quality: "detailed"`. It runs Blender when found, otherwise it builds the draft and says so. Renders pick the detailed build when this PC has one (the existing lookup already prefers `quality: "detailed"`).
- The kit's build version (`KIT_BUILD_VERSION`) moves to 2, so old draft builds are rebuilt with the new materials.

### 6. The workshop look, darker and richer

- A dark studio HDRI (Poly Haven, CC0) for metal reflections, replacing the plain room environment that makes metal look pale.
- Darker graphite sweep, stronger key-to-fill ratio, GTAO on, shallow depth of field on close-ups by default.
- Reference stills of the detailed engine in this look ship in `references/workshop/` for the scorecard.

### 7. Framing helper

A camera shot can say `"frame": { "object": "engine", "fill": 0.7, "clearCaptions": true }` instead of a position. The server works out the distance for the 9:16 frame so the subject fills that share of the height, and raises the aim so the subject sits above the caption line. The scene-author skill uses it for machine shots. The fill check then rarely fails.

### 8. Skills

- `make-short`: the gate in plain words. Never show a draft that has not passed `review_frames`. Three fix rounds, then an honest report.
- `review`: the scorecard questions, how to compare with the reference stills, and what a "no" must say.
- `assets`: the honest stop, materials, `quality: "detailed"` on a PC with Blender.
- `scene-author`: `frame` shots, `floats`, the workshop look.

## Build order (each step testable by the person)

1. **The gate**: masks, the measured checks, `review_frames`, the lock on scene approval and the final render, the retry count, and calibration against today's failed frames (must fail) and the part-1 example (must flag its flat materials).
2. **Honest stop and style steer** at the asset plan, plus the framing helper.
3. **Real materials in drafts**: texture sets, triplanar mapping, GTAO, the curvature wear term, the darker workshop look.
4. **Detailed Blender builds** of the engine with the parity test, and the reference stills made from them.
5. **Skills**, an end-to-end run, and a re-run of a how-it-works topic the kit covers, to check that the plugin now blocks bad frames on its own and produces something better.

## Testing

- Calibration set: today's failed draft, rebuilt as a fixture from copies of its scene and its three hand-built models (read from the office PC's library, the originals untouched), must fail Fill, Floating and Contrast. Until the detailed engine exists (step 4), the passing side is calibrated on a textured draft frame. A frame of the detailed engine in the workshop look must pass everything.
- The lock: `approve_step` for the scene and the final render refuse without a passing report and scorecard for the current scene hash, and accept once both exist.
- The plan stop: a hand-built machine hero in the workshop look is refused, with the kit list in the message.
- Parity: the Blender test runs where Blender is present (the existing `SHORTSMITH_TEST_BLENDER` switch).
- Determinism: masks and checks give the same numbers for the same frame.

## Left to the builder

- Exact thresholds, tuned on the calibration set.
- Which ambientCG or Poly Haven texture sets map to each material.
- How the curvature wear is computed (vertex attribute at load or in the shader).

## Calls I made (for the person to check)

- **Three fix rounds** before the plugin stops and reports, rather than unlimited retries or one.
- **Drafts can still be rendered while the gate fails**, so Codex can look at motion, but Codex may not show them to you as a result until they pass.
- **Hand-built machine heroes are refused only in machine looks** (workshop, photoreal). Other looks keep today's rules.
- **Carb vs EFI stays out** until a fuel-system kit part. The plugin says no to it instead of improvising.
- **Textures come from ambientCG and Poly Haven (CC0)**, downloaded on first use on each PC, not committed to the repo.
- **The gate adds no approval form.** It works between Codex and the server.
- **Craft checks for every video, realism checks for real looks and machine videos** (section 0), so storybook and space videos are not blocked for not looking like photos.
- **The server picks the gated frames**, so Codex cannot show only its best moments.
- **The office PC can finish a machine video from textured drafts**, judged against draft reference stills.
- **`offStyle` no longer passes a hand-built machine in a real video**, and machines are recognised by name as well as by subject.
- **Textures download at the asset step only**; a render without them stops with a clear message instead of rendering flat metal.

## The person's answer

- **Override (decided 2026-12-10 12:26Z): yes, in chat.** After the plugin reports a failure (three rounds or an honest stop), the person can tell Codex "use it anyway". Codex then calls the gate's override with the person's words. The server records it in `state.json` (when, which check or stop, the person's words) and lets the step through. The skill says Codex may never override on its own, and the override shows in `project_status`.
