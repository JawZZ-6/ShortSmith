# J's world: a fixed cast and set for the motorbike channel

Date: 2026-12-11. Branch: `claude/project-thread-knzm7g` (the vehicle plugin; never merged into main).
Replaces "part C" of the quality-gate design (a detailed engine built in Blender).

## Why

The channel is no longer general vehicle explainers. It follows **J**, a motorbike lover with a fully detailed garage
and three bikes (a naked bike, a racing bike and a supermoto). Each Short is either:

- **an adventure**: J takes one bike somewhere, and something happens that tells a small story; or
- **a maintenance tip**: J shows how to check or fix something on one of the bikes.

The person wants this for consistency: the same rider, the same bikes and the same garage in every episode, so the
channel feels like one world and not a pile of one-off videos. They also want it to look real. Models that Blender or
three.js build from scratch looked like CAD toys in every test so far, and the person does not trust Blender to build
models. Real, hand-made models from Sketchfab, prepared once and reused forever, solve both problems.

## Goals

- One fixed **pack** ("J's world"): J, three bikes, the garage, detailed engines and a couple of outdoor places.
  Every episode uses these and only these for its cast and main set.
- Every item comes from Sketchfab (downloaded by the person with their free account) and is only **prepared** in
  Blender by a tested recipe: scale, split moving parts, pivots, materials, logo removal, J's poses.
- The plugin knows each item by name ("J", "the naked bike", "the garage workbench"), so Codex never searches,
  downloads or builds a substitute.
- Bikes move like bikes: wheels roll without slipping, the bike leans in corners, the fork dives under braking, the
  suspension works over bumps, and J's body follows the bike.
- Both PCs produce identical results from the same pack.
- The quality gate (parts A and B) still decides whether a video is good enough.

## Non-goals

- No face, no lip-sync. J always wears a helmet with a dark visor. Narration is a voice-over.
- No modelling in Blender. Recipes cut, move, rename and re-material; they never invent shapes.
- No changes to main (the general plugin).
- No paid tools or paid models.
- Not every possible place. The first pack has the garage and two outdoor places; more come later the same way.

## Anti-goals (a failure even if it technically works)

- A bike or J that looks different from one episode to the next.
- J floating above the seat, hands off the grips, or feet through the pegs.
- Wheels that slide, a bike that turns without leaning, or a bike that leans the wrong way.
- Any visible brand name or logo (Honda, KTM, Yamaha, and so on).
- A model with a licence that blocks a monetised YouTube channel.
- Blender "improving" a model by adding geometry of its own.

## Constraints

- Free only. Models must be **CC0 or CC-BY** (CC-BY needs a credit, which the plugin writes for you). No "NonCommercial"
  and no models ripped from games.
- The person downloads models; the cloud cannot sign in to Sketchfab.
- The person is not a 3D professional: every step they do is "download this file, put it in this folder".
- Token-conscious: building and testing use stills and targeted tests, not full video renders.
- Office PC has onboard graphics only; the home PC has the RX 9070. Both must work.

## Approaches considered

1. **A fixed pack prepared by recipes (CHOSEN by the person, 2026-12-11).** Pick the models once, prepare each with a
   tested Blender recipe, install it under a fixed name. Costs one careful setup per item, then every episode reuses it.
2. **Download per episode.** Codex searches Sketchfab for each video. Rejected: bikes and rider would change every
   time, Codex cannot sign in, and each new model would need fresh prep with no test behind it.
3. **Build the world in Blender.** Rejected by the person: Blender-built models were the reason the tests looked fake.

## Design

### 1. The pack

A manifest in the repo, `world/world.json`, lists every slot of J's world:

| Slot | What it is | Needs |
|---|---|---|
| `j` | J: a Rocketbox body plus helmet and boots (no guards) | Rocketbox skeleton |
| `bike-naked` | a modern naked/streetfighter bike | separate or separable wheels, fork, swingarm |
| `bike-racing` | a road-legal sport bike with a full fairing | same |
| `bike-supermoto` | an electric supermoto (Stark Varg SM, chosen 2026-12-11) | same, plus long-travel suspension |
| `garage` | a detailed garage: three bike bays, workbench, tool wall, roller door | interior, real scale |
| `engine-triple` | the naked bike's detailed engine, for exterior close-ups | real scale |
| `place-mountain-road`, `place-dirt-trail` | two outdoor sets for adventures | a drivable surface |
| `props` | paddock stand, tool set, oil can, tyre pump | small, separate items |

For each slot the manifest records the chosen model's Sketchfab link, author, licence, the SHA-256 of the downloaded
file, real-world size targets (for a bike: wheelbase and seat height) and the name of its prep recipe.

**Getting it onto a PC.** The person downloads each file once (glTF format) and drops the zips into
`<workspace>/world-inbox/`. A new tool `world_install` checks each file's SHA-256 against the manifest, runs its
recipe in headless Blender, and installs the result into the library as a **canon** asset with the slot's name. On the
second PC the person copies the same zips (USB stick or cloud drive) and runs `world_install` again; the hash check
plus the fixed recipe give the same result on both. `world_status` lists which slots are installed, missing, or out of
date (recipe changed).

### 2. Prep recipes (Blender, prep only)

Sketchfab models name their parts however their authors liked, so each chosen model gets a small **map file**
(`world/maps/<slot>.json`) written once by me after inspecting the download. It says which pieces are the front wheel,
rear wheel, fork lowers, handlebar, swingarm, brake lever, chain, shock, kickstand, and which are logos.

The recipe for a slot type (`blender/recipes/bike.py`, `rider.py`, `set.py`, `prop.py`) then:

1. imports the glTF and applies the size target (a bike's wheelbase, J's height of 1.78 m);
2. orients it (forward +Z, up +Y, ground at 0);
3. separates the mapped parts, splitting by loose pieces when a part shares a mesh with the frame (no new geometry);
4. sets pivots: wheel axles from the wheel's centre, the steering axis along the head tube, the swingarm pivot,
   the brake-lever pivot;
5. removes logo meshes or paints logo areas of a texture over with the surrounding colour;
6. checks materials are PBR with their textures present, caps textures at 2K, and reports the triangle count;
7. exports a GLB plus a **rig file** (joints, limits, wheel radius, grip, seat and peg points) that the renderer uses.

If a model cannot be split cleanly (for example, the wheels are fused into one mesh with the frame and cannot be
separated by loose pieces), the recipe fails with a plain message and we pick another model. No hacks.

Every recipe has a test that runs it on a tiny fixture model and checks scale, pivots and part names.

### 3. How bikes move

A bike from the pack is a new scene object kind, `bike`, driven by a path and a speed curve. From those the renderer
works out everything else every frame:

- **Wheels** spin at speed / wheel radius (no slipping).
- **Lean** in corners from speed and path curvature (lean = atan(v² / (g·r))), eased in and out, with a per-shot
  limit; the bike leans about the tyres' contact line, not its middle.
- **Steering** turns the handlebar and front wheel to match the path.
- **Fork dive** under braking and **rear squat** under acceleration, from the speed curve.
- **Suspension** compresses over bumps in the place's ground and on supermoto jumps.
- **Brake lever, throttle and clutch** can be keyed for close-ups.
- Standing bikes sit on the kickstand or a paddock stand, leaned the right way.

A motion check (in the existing motion lint) warns when lean is too high for the bike, when speed changes faster than a
real bike can, or when a wheel leaves the ground outside a jump.

### 4. J

No free, rigged, realistic rider in full gear exists on Sketchfab (searched 2026-12-11), so J is **assembled**
(chosen by the person 2026-12-11):

- **Body:** a realistic rigged man from the Microsoft Rocketbox library (MIT licence, on GitHub, so the plugin
  downloads it itself). Male_Adult_04, who wears a black leather jacket over a hoodie and work trousers (changed
  2026-12-11 from Male_Adult_07, whose suit read as a business suit). The recipe darkens his clothes into riding gear,
  gives his hands a dark leather glove material and turns his head and neck into a dark balaclava, so no skin shows
  under the helmet.
- **Gear from Sketchfab:** a full-face helmet (the Alpinestars Supertech R10, chosen 2026-12-11; visor dark) and
  riding boots. **No elbow or knee guards** (the person, 2026-12-11: no proper free assets exist). The recipe fixes
  each piece to its bone (helmet to the head, boots to the feet), sized to fit, so it moves with him. Rigid pieces on
  bones are safe prep; no cloth fitting. The helmet's own paint (with its logos) is replaced by one solid colour, J's
  helmet colour, which removes every graphic at once; normal and roughness detail stay. The helmet is sized to a real
  full-face helmet (a little wider than the head, at most 32 cm front to back).

The recipe sets his height, checks the skeleton, and attaches a **pose set**:

- **Riding poses are fitted to each bike, not downloaded** (decided while planning part 2: Rocketbox has no riding
  animations and a library pose would not match our bikes). For every installed bike the recipe solves J's limbs with
  Blender's IK onto that bike's seat, grip and peg points: seated neutral, tuck, and foot down at a stop, with his head
  lifted to look up the road. J is reinstalled when a bike is added, removed or reinstalled, or his gear changes.
- **On foot:** Rocketbox's own animations (stand, walk); more later (crouch, kneel, point, push the bike). Clip bones
  whose axes point the other way round from J's (the head and face bones in Rocketbox clips) are turned back when the
  clip is moved onto him, so his head faces forward.

On a bike, J's hips lock to the bike's seat point, hands to the grips and feet to the pegs, using the existing
attachment system, so he leans and bumps with the bike and never floats. Each bike's rig file stores its own seat,
grip and peg points, so the same J fits all three bikes.

### 5. The garage and the outdoor places

The garage has named **spots**: `bay-1/2/3` (one per bike), `workbench`, `tool-wall`, `door`. Each spot has a few named
camera positions (`wide`, `close`, `low`), so a tip episode can say "the naked bike in bay 1, close" and get the same
place every time. Lighting is ours (the workshop key and rim lights), not baked into the model, so the gate's contrast
and surface checks still work.

Each outdoor place has a drivable path (a spline along the road or trail), a ground mesh for the suspension, and a sky
(a Poly Haven HDRI, free).

### 6. Engines and internals

The downloaded engines are for **outside** close-ups (fins, covers, exhaust). For **inside** shots (pistons, valves,
cam), episodes cut to the built-in kit engine with cutaway and ghost, which already works and passes the gate. The
skills say when to cut from one to the other.

### 7. Episode types (skills)

`make-short` and `storyboard` gain a **J episode** mode with two shapes:

- **Adventure:** hook in the first second (the bike, the place, a sound), the ride, one moment (a surprise, a
  problem, a view), a payoff. Weather, time of day, bike and place vary from episode to episode.
- **Maintenance tip:** a problem shown on the bike, the fix done mostly by the tools themselves with arrows, rulers
  and numbers (as decided on 2026-12-10), J's gloved hands where it helps, and the result.

A **series log** (`<workspace>/series/episodes.json`) records each finished episode's type, bike, place and topic, so
the skills avoid repeats and can call back to earlier episodes ("remember that chain from last week").

### 8. What stays, what changes

- Stays: the quality gate and its scorecard, the workshop look, real metal textures, soft shadows, the kit engine,
  cutaway and ghost, the mechanism lint, narration and sound.
- Changes: canon assets count as real models, so the honest stop at the plan step never fires for them. In a J
  episode, the asset plan **refuses** any other rider, bike or garage (download, build or library), so Codex cannot
  swap in a substitute.
- Dropped: part C (a detailed engine built in Blender).

### 9. Credits and licences

`world_install` refuses a slot whose manifest licence is not CC0 or CC-BY. The final render writes `credits.txt`
next to the video, listing every CC-BY model used (title, author, link, licence), ready to paste into the description.

## Build order (each step testable by the person)

1. **Picks and installer.** I pick models on Sketchfab and send you a list with links; you download them. Meanwhile I
   build the manifest, `world_install`, `world_status`, the hash check and credits.
2. **One bike, moving.** The naked bike's recipe and the `bike` object: rolling, leaning, fork dive. You see stills.
3. **J on the bike.** J's recipe, the pose set and seat/grip/peg locking.
4. **The garage and tip episodes.** Garage recipe, spots and cameras, the tip episode skill, the series log.
5. **The other two bikes, the outdoor places and adventure episodes.**
6. **Detailed engines** for exterior close-ups, with the cut to the kit engine for internals.

## Testing

- Recipe tests run Blender (the `bpy` package in the cloud) on tiny fixture models.
- Bike motion tests check numbers (wheel spin, lean angle, dive) without rendering.
- One or two stills per step, at the person's say-so, on the real models.
- The real downloaded models are tested once, when the person has them: I read them from the office PC folder.

## Left to the builder

- The exact rig-file format and the map-file format.
- Which CC0 animation library gives the best riding poses, and how many poses ship in step 3.
- How the logo paint-over picks its colour.

## Calls I made (for the person to check)

1. "Racing bike" means a road-legal sport bike with a fairing, not a track-only race bike.
2. Two outdoor places (a mountain road and a dirt trail) come in the first pack; more later the same way.
3. One detailed engine (the naked bike's triple); the racing bike's own engine covers its close-ups, and the supermoto is electric (motor and battery tips use the EV words from part B).
4. You copy the downloaded zips to the second PC instead of downloading again, so both PCs are sure to match.
5. Licences: CC0 and CC-BY only, no NonCommercial, so the channel can be monetised.
6. J's poses come from Rocketbox's own animations, topped up from CC0 libraries (prep, not modelling).
7. In a J episode, Codex cannot use any rider, bike or garage outside the pack.
8. A series log so episodes don't repeat and can call back to each other.
9. I read this design as the builder myself instead of sending it to a separate reviewer, to save your tokens.
