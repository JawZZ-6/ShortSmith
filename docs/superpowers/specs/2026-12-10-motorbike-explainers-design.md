# ShortSmith: motorbike explainers (how it works, tips and tricks)

Status: draft for the person's approval (2026-12-10). Branch `claude/project-thread-knzm7g`, off main `2ce4d41`.

## Why

The person has chosen a niche for their faceless Shorts channel: informative 30-60 s videos about how vehicles work inside, motorbikes first, plus tips and tricks for riders. They want the videos to feel unique (not a template), and to use realistic, crafted 3D models built with Blender or three.js. "Realistic" here means hand-made-looking 3D motion graphics with believable materials, not AI slop.

ShortSmith today is topic-agnostic. It moves whole models, plays a model's own clips and pins one object to a named node of another, but it cannot drive the parts inside a machine together, cut a casing open, make it see-through, or pull an assembly apart. Free, commercially usable, realistic engine models are also hard to find. Machine parts, unlike creatures, are exact shapes that move by exact rules, so building them from real measurements is the right way to get them.

## What the videos are

Two kinds, sharing one toolkit:

- **How it works:** the mechanics inside (four-stroke cycle, two-stroke, clutch, gearbox, chain drive, suspension, brakes, cooling, carburettor vs fuel injection).
- **Tips and tricks:** something a rider can check or do (chain slack, tyre pressure, engine warm-up, clutch control on a hill, brake pad wear).

How "doing" is shown (the person's decision): **mostly machine only**. No people: tools act by themselves (a spanner turns an adjuster, a gauge clips onto a valve), and arrows, rulers and numbers show the result. Gloved hands or a full rider are for special cases later and are not part of this build.

## Goals

1. **A mechanical part kit**: parametric parts built from real measurements (bore, stroke, rod length, tooth count, spring rate), each a reusable library asset with named moving parts.
2. **Two builds of every part, interchangeable** (the person's chosen approach): a three.js build for fast drafts and a Blender build for the detailed final, from the same parameters, with the same node names, origins and axes. The detail comes from Blender recipes the plugin ships and tests, not from code the AI improvises per video.
3. **Linked mechanics**: one driver (crank speed over time, gear, clutch, throttle, brake lever, a road bump) and every linked part follows by the real geometry.
4. **Reveal views**: cutaway with solid cut faces, see-through casing, exploded view, isolate and highlight.
5. **Flow and force visuals**: air, fuel mix, exhaust, oil and coolant flow, combustion, heat, force arrows, with one fixed colour code across all videos.
6. **Explainer graphics**: measurements, gauges (rev counter, gear indicator, pressure), a slow-motion badge, do/don't stamps and step markers, plus labels that follow a part inside an assembly.
7. **Lights and shadows** in the three.js render (metal does not read as real without them).
8. **Mechanical sound** generated from the mechanism (engine firing, gear clunks, chain whir), free and local.
9. **A house look** for the channel, and skills that know how these videos are told and that check the facts.

## Non-goals

- Hands or a rider (later special cases; the existing character and import paths stay available but get no new work here).
- The Blender final render and the Blender "refine" from the 2026-12-09 design (not approved; untouched). Only its lights-and-shadows section is folded in here.
- Cars, trucks and other vehicles. The kit is general enough to grow into them, but motorbikes come first.
- Replicas of a specific branded engine or bike. Parts are generic and typical, with no logos or trademarks.
- Engineering simulation. Flows are illustrative and directionally correct, not fluid dynamics.
- Paid services of any kind. Narration in other languages.

## Anti-goals (failure even if it works)

- **Wrong mechanics.** Valves out of phase with the piston, a cam turning at crank speed, gears with mismatched teeth or a chain that does not wrap its sprockets. Viewers in this niche will call it out, and it kills the channel's credibility.
- **Parts passing through each other** (valve into piston, plates through the basket).
- **A grey CAD screenshot look.** Flat grey metal, no light, no wear, no world behind it.
- **Every video looking the same.** One house look, but varied shots, reveals and story shapes.
- **Wrong or unsafe advice** in tips (made-up torque figures, tyre pressures stated as universal).
- **More approvals.** It stays at about three forms per video.

## Constraints

- Free only. Windows. Two PCs whose asset libraries stay separate.
- The office PC has onboard graphics (model-size limits from the installer apply). The home PC has an RX 9070 and Blender 5.3.1. Blender on the office PC is unknown, so everything must work without it (three.js build with a visible warning).
- The scene stays JSON-first with the existing `custom` escape hatch. Renders are frame-by-frame and deterministic: every new motion is a pure function of time.
- Blender scripts that import `bpy` are GPL. They go in a new `blender/` folder (only the inline prelude in `src/assets/blender.ts` exists today).
- Strong models only (Astra, Sol, Claude Opus), so skills can be demanding.

## Approaches considered

1. **three.js part kit.** Parts built in code from real measurements; linked mechanics and reveals in the renderer. Fast, works on both PCs, but fine detail (fins, cast surfaces, knurling) stays plain.
2. **Blender-built parts per video.** The AI writes Blender scripts each time. Best possible detail, but quality depends on the AI's modelling every time, and each video is slower.
3. **Both, layered (chosen by the person, 2026-12-10).** The kit from 1, and each part type also has a Blender recipe written and tested once inside the plugin. three.js builds the draft, Blender builds the detailed version of the same part, and it drops into the same place. Quality comes from tested recipes, not improvisation.

## Design

### 1. The part kit

A part type is a definition in `src/kit/parts/<type>.ts`:

- **Parameters** (zod schema) in real units (mm, teeth, degrees), each with a typical default for a common single-cylinder commuter bike, so a part with no parameters still looks right.
- **Node contract**: the names of the moving or revealable sub-parts (for example a piston has `piston`, `pin`, `ring_top`, `ring_second`, `ring_oil`), and for each its pivot and axis in the part's own frame.
- **Material slots**: cast aluminium, machined aluminium, forged steel, chrome, black oxide, brass, rubber, friction material, gasket. Each slot has a realistic PBR finish with light wear.
- **Cut behaviour**: which nodes are solid (a cut shows a filled face) and which are shells (casings, cylinder walls).
- **Two builders**: a three.js generator that runs in the existing sandboxed bakery (lathe, extrude with bevel, tube, instanced teeth), and a Blender recipe `blender/parts/<type>.py` (bevels, fillets, fins, knurling, cast-surface detail, baked PBR textures exported in the GLB).

Both builders take the same parameters and must give the same node names, origins and axes. A test builds each part both ways and compares node names and bounding boxes within a tolerance. Kit builds skip the importer's usual normalization (moving the pivot to the base and rescaling), because the part's own frame is the contract: a crankshaft's origin is its main axis, a piston's is its pin.

**First catalogue** (in build order):

- Engine: piston, connecting rod, crankshaft (single, with flywheel webs), cylinder (air-cooled finned, or liquid-cooled jacket), cylinder head, valve with spring and retainer, camshaft (lobe profile parameters), rocker arm, spark plug, cam chain and sprockets, a two-stroke cylinder with ports.
- Drivetrain: clutch basket, friction and steel plates, pressure plate, clutch springs, spur gear, shaft, shift drum and forks (dogs on the gears), drive chain, front and rear sprockets.
- Chassis: telescopic fork leg (spring, damper rod, oil), rear shock (coil-over), swingarm, wheel with tyre, brake disc, caliper with pistons and pads, master cylinder.
- Hardware and tools: bolt, nut, washer, bearing (balls visible), spanner, socket, torque wrench, tyre pressure gauge, ruler, feeler gauge.

**Assemblies** combine parts with their joints: `engine-4t-single` (four-stroke single, overhead cam), `engine-2t-single`, `clutch-pack`, `gearbox-5speed` (constant mesh), `chain-drive`, `fork-leg`, `rear-shock`, `disc-brake`. An assembly is a library asset: a GLB whose node tree holds every part, plus `mechanism.json` with its joints and links. Parameters flow through (change the bore and the piston, cylinder and head all follow).

**Tools**: `asset_build_part` and `asset_build_assembly` take a type, parameters and a quality (`draft` or `detailed`). `detailed` uses Blender when it is found, otherwise it builds with three.js and returns a warning that the asset checkpoint shows. Results are cached in the library by type, parameters and quality, so a "125 cc single" is built once per PC.

**How a scene refers to kit parts**: not by a fixed library id but by kit reference, `kit:<type>@<params-hash>`, with the parameters stored in the project. At render time it resolves to the best build on this PC: the detailed build if it exists, else the draft (built on demand). So drafts swap to the detailed version without touching the scene, and a video started on the office PC renders on the home PC with that PC's builds. The asset step builds the detailed version wherever Blender is found.

**Style rules**: kit assets get a new art class, `engineered` (next to `photoreal`, `stylized` and `code-built` in `src/style/art.ts`). They are allowed in photoreal looks (unlike other code-built models), because they are real shapes with real materials. `validate_scene` warns when a hero part is a draft build while Blender is available.

### 2. Linked mechanics in the scene

A new optional `mechanisms` section in `scene.json`. Each entry is one drive train: a driver (the crank) and the assembly objects it turns, chained by `links` that name the connecting shafts (crank to primary gear to clutch to gearbox to front sprocket to chain to wheel). Separate assemblies stay separate assets, so a clutch can be shown alone or linked behind the engine. In part 1 only the engine's own joints exist; the links and the `clutch` and `gear` inputs arrive with the drivetrain in part 4. An example from part 4:

```json
"mechanisms": [{
  "id": "engine",
  "objects": ["engine1", "clutch1", "gearbox1"],
  "links": [{ "from": "engine1.crank", "to": "clutch1.basket" }, { "from": "clutch1.hub", "to": "gearbox1.input" }],
  "crank": { "rpm": [{ "at": 0, "rpm": 0 }, { "at": 1.5, "rpm": 40 }, { "at": 9, "rpm": 40 }, { "at": 10, "rpm": 3000 }], "realRpm": 3000 },
  "inputs": {
    "throttle": [{ "at": 0, "value": 0.1 }],
    "clutch":   [{ "at": 12, "value": 1 }, { "at": 13.5, "value": 0 }],
    "gear":     [{ "at": 0, "value": "N" }, { "at": 13, "value": 1 }]
  }
}]
```

- RPM keys are integrated into a smooth crank angle, so speeding up and slowing down never jump. `realRpm` is what the real engine would be doing; it feeds the slow-motion badge and the sound. `throttle` never changes the crank speed (the `rpm` keys do); it only opens the throttle butterfly and sets the charge density and the sound's load.
- The joints are solved each frame by a pure function in `src/runtime/mechanism.ts`, shared by the render page, `validate_scene` and the tests: revolute with gear ratio (from tooth counts), crank-slider (exact piston position from crank angle, stroke and rod length), cam and follower (lift from the lobe profile, cam at half crank speed in a four-stroke), rocker, chain and belt (links travel the real path around the sprockets), gear mesh (ratio and tooth phase so teeth interlock), spring (stretched between two moving ends), clutch (pressure plate lifts, plates part, output speed blends from slipping to locked), gear selection (drum turns, a fork slides, a dog engages, the output ratio changes), suspension travel (driven by a bump profile) and brake (lever, fluid, pistons, pads clamp the disc).
- **Events**: every mechanism publishes named moments with their times: top and bottom dead centre, valve open and close, spark, port uncovered, gear engaged, clutch bite point. The tool `mechanism_events` lists them, and overlays, effects and sound cues can be placed `"atEvent": "engine.spark#3"`, so the visuals land on the narration's words.
- **Checks** in `validate_scene`: phase sanity (four-stroke cam speed, spark near top dead centre on compression), and interference sampled over a full cycle for the pairs each assembly declares (valve head and piston crown, plates and basket). A failure names the time and the parts.

### 3. Reveal views

New motions an object or a named part can take, all keyframed and pure functions of time:

- **`cutaway`**: a section plane (or box) slices the listed parts, sweeping in to "cut the engine open". Solid parts show filled cut faces in the house cut colour, so they read as solid metal, not hollow shells. Moving internals are left uncut by default.
- **`ghost`**: a casing fades to see-through glass with bright edges, so the moving parts show through while the outline stays readable.
- **`explode`**: parts slide out along their assembly axes, staggered, and return. An `amount` from 0 to 1 is keyframed. Labels follow the parts.
- **`isolate`** dims and desaturates everything except the listed parts. **`highlight`** gives a part a rim glow or a pulse in the accent colour.

Anchors for labels and arrows gain a `node` field, so a callout can point at a part inside an assembly and follow it as it moves.

### 4. Flow and force visuals

New built-in effects (`custom`): `flow` (particles or ribbons along a path or through an assembly's named channels, such as intake port to cylinder to exhaust), `charge` (the cylinder's volume filled with a colour whose density shows compression), `combustion` (flash and expanding glow at the spark event), `heat` (a part tints from dark red to white), `oil` (a sheen and slow flow over surfaces) and `force` (3D arrows that scale with a value, such as clamping force or spring load).

**The colour code** is fixed by the house look and used in every video, so it becomes part of the channel's identity: intake air blue, fuel and air mix amber, exhaust smoky grey-brown, oil gold, coolant teal, heat red to white, forces in the accent colour.

### 5. Explainer graphics

New overlays: `dimension` (a measured line between two anchors with a live value, like "chain slack: 25 mm"), `gauge` (a rev counter, gear indicator or pressure dial that reads a mechanism's state), `speed` (a "1/100 speed" badge, computed from `rpm` and `realRpm`), `verdict` (do/don't stamps for tips) and `step` (numbered step markers).

### 6. Tools that act by themselves (tips)

A tool from the kit is attached to a node (the existing `attach`) and turns about its own axis with a new `turn` motion. A mechanism input can be keyed to the same times (for example the adjuster's turns move the axle back and the `chain-drive` slack follows), so the measurement overlay changes as the spanner turns. The scene-author skill gets a recipe for this.

### 7. Lights and shadows

Section 1 of `docs/superpowers/specs/2026-12-09-blender-quality-design.md`, as written there: a `lights` section (shadow-casting key, optional rim, ground shadow catcher), style defaults and ground detection. Nothing else from that design is built.

### 8. Mechanical sound

A local synthesizer makes engine sound from the mechanism's firing events and `realRpm` curve (cylinder count, firing order, a filtered pulse train with intake and exhaust colour), plus a clunk at gear engagement and a chain whir that follows sprocket speed. It goes into the existing sfx mix, ducked under narration. Sound follows the real speed, not the slowed visual, so it still sounds like an engine during slow motion.

### 9. The house look

Two new style presets, both photoreal with `engineered` kit parts allowed:

- **`workshop`** (the default for how-it-works): a dark graphite studio sweep, soft overhead key light with a cool rim, machined metal with light wear, shallow depth of field, slow deliberate camera moves, the colour code above and an amber accent.
- **`roadside`** (for tips with a whole bike): a real outdoor HDRI (road, garage forecourt), daylight, the same graphics and colour code, so the channel still feels like one channel.

### 10. Skills

- **New `vehicle-explainer` skill**, read by `short-script` and `storyboard`: the story shapes (how it works: hook on the outside, slice it open, one slow cycle with labels, speed up to real speed, payoff; tip: symptom, check, fix, why it works; myth vs fact; compare, such as two-stroke vs four-stroke or drum vs disc), hook rules, and pacing (on screen at most about two crank turns a second while explaining).
- **Facts**: the script step also writes `facts.md`, listing each technical claim with a source link (when the agent can search the web) or "general knowledge" and a confidence. It is shown on the same script form, so no new approval. Numbers that differ by bike (tyre pressure, torque, oil intervals) are said as "check your manual" or a typical range, never as universal.
- **Safety**: tips never advise anything unsafe; brake and tyre tips end with "check your manual or ask a mechanic" in the description.
- **`assets`**: kit first for every machine part; Poly Haven and user imports for the world and the bike's outside; no brands.
- **`scene-author`**: mechanisms, events, reveals, flows, gauges, tool recipes. **`review`**: mechanism checks (phase, interference, readable speed, labels on the right part).

### 11. The bike's outside

The kit covers the mechanical chassis parts (wheels, fork, shock, swingarm, disc), not the bodywork. A whole-bike shot uses a realistic model the person downloads (Sketchfab, CC0 or CC-BY with credit in the description) through the existing import, or stays out of frame. Kit parts are never fitted onto a downloaded bike: a tip shows the kit's chassis assembly on its own (for example wheel, swingarm and chain on a paddock stand) in the `roadside` world, and the whole bike appears in separate shots. A generic bodywork recipe is a later addition.

## Build order (each part testable by the person)

1. **Four-stroke engine, drafts.** Lights and shadows; the mechanism runtime and events; piston, rod, crankshaft, cylinder, head, valves, cam, cam chain in three.js; `engine-4t-single`; `cutaway`, `ghost`, `isolate`, `highlight`; node anchors; the `workshop` style. Test: a "how a four-stroke works" Short.
2. **Blender recipes** for the part-1 parts, the `detailed` quality path, materials, the parity test.
3. **Flows, graphics and sound**: flows, charge, combustion, heat, colour code; dimension, gauge, speed, verdict and step overlays; engine sound; the `vehicle-explainer` skill and facts.
4. **Drivetrain**: clutch, gearbox, chain drive, `explode`, and their Blender recipes.
5. **Chassis and tips**: fork, shock, brake, wheel, tools, `turn`, the `roadside` style, the tip story shapes.

## Testing

Unit tests for the kinematics (crank-slider against the closed-form formula, gear ratios and tooth phase, cam timing, chain link positions), node-name and bounds parity between the two builds, interference sampling, event times, and schema validation. A render smoke test per assembly, and an `e2e:mechanism` script that makes a whole four-stroke Short with the placeholder voice. The person tests each part in Codex.

## Left to the builder

Exact default dimensions per part, mesh detail per GPU tier, how cut faces are drawn (stencil caps or similar), the particle technique for flows, the synthesizer's details, the cache-key format, and the exact interference tolerance.

## Calls made by the thread (not discussed with the person)

- Lights and shadows from the unapproved Blender design are folded in; the rest of that design stays out.
- The fixed colour code and the two house styles, `workshop` and `roadside`.
- `facts.md` shown on the existing script form rather than a new checkpoint.
- Generic, unbranded parts with typical commuter-bike defaults.
- The slow-motion badge, and engine sound that follows the real speed.
- The build order, starting with the four-stroke engine.
- Scenes refer to kit parts by type and parameters, so drafts upgrade to detailed builds by themselves and a video can move between PCs.
- One drive train per `mechanisms` entry, with separate assemblies linked by shafts; throttle is visual only.
- Kit parts are never fitted onto a downloaded bike; tips show kit assemblies on their own.
