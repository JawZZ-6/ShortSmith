---
name: scene-author
description: Use when writing or fixing the scene.json of a shortsmith video (step 5): placing assets, camera shots, motion, animation principles, physics, on-screen graphics, motion blur, focus pulls, lighting, captions and audio, or when validate_scene or save_scene report errors.
---

# Scene author

The scene is one JSON file the renderer turns into frames. You write it from the approved storyboard and assets, save it with `save_scene`, then render preview frames for the user.

Read first, with `project_file`: `storyboard.json` (shots, cameras, notes), `assets.json` (the `used` assets) and `audio/words.json` (timings). Use `asset_search` to get each used asset's `ref` and `stats` (its real size in metres).

## Conventions

- Units: metres. Y is up. The camera's forward is -Z. Times in seconds. Angles in degrees, except `rotate.speed` and `orbit.speed` (radians per second).
- Every asset's pivot is at its base, centred: `position: [x, 0, z]` stands it on the ground at y = 0.
- `format`: 1080 × 1920, 30 fps, `duration` = the narration's length (the last word's end plus about 0.5 s, and at most the narration's duration).
- One camera shot per storyboard shot, with the same `shot` id, `from` and `to`. Shots tile the whole duration with no gaps or overlaps.
- Asset refs are `lib:<asset-id>`. Only use assets in the approved `assets.json`.
- Object ids: short, letters/digits/`-`/`_` ("duck", "ground"). Camera targets may be an object id (aims at its centre) or a point `[x, y, z]`.
- Built-in effects are objects with `custom` (and `params`) instead of `asset`: see "Built-in effects" below. They need no asset in the plan.

## The schema in one example

```json
{
  "version": 1,
  "format": { "width": 1080, "height": 1920, "fps": 30, "duration": 9.6 },
  "environment": { "hdri": "lib:sky-kloofendal-01", "exposure": 1, "rotation": 40 },
  "objects": [
    { "id": "ground", "asset": "lib:stony-ground-01", "transform": { "position": [0, 0, 0] } },
    { "id": "duck", "asset": "lib:rubber-duck-toy-01",
      "transform": { "position": [0, 0, 0], "rotation": [0, 30, 0], "scale": 1 },
      "motion": [
        { "type": "bob", "amplitude": 0.02, "period": 2.2 },
        { "type": "scale", "from": 0.6, "to": 1, "start": 0, "end": 0.8, "ease": "out" }
      ] },
    { "id": "rock", "asset": "lib:rock-01", "transform": { "position": [0.5, 0, -0.4], "scale": 0.6 } }
  ],
  "camera": [
    { "shot": "s1", "from": 0, "to": 3.2, "type": "dolly", "fromPos": [0, 0.35, 1.6], "toPos": [0, 0.2, 0.6], "lookAt": "duck", "fov": 35 },
    { "shot": "s2", "from": 3.2, "to": 6.4, "type": "orbit", "target": "duck", "distance": 0.9, "height": 0.25, "angle": -20, "speed": 0.25 },
    { "shot": "s3", "from": 6.4, "to": 9.6, "type": "crane", "target": "duck", "fromHeight": 0.2, "toHeight": 2.5, "distance": 2 }
  ],
  "post": { "bloom": 0.1, "toneMapping": "ACES" },
  "captions": { "style": "bold-center", "source": "audio/words.json" },
  "audio": { "narration": "audio/narration.wav" }
}
```

Always include `captions` and `audio.narration` exactly as above. Optional music: `"music": { "file": "audio/music.mp3", "gain": -18 }` (it is ducked under the voice).

## Objects and motion

`transform`: `position`, `rotation` (Euler XYZ degrees), `scale` (number or `[x, y, z]`). Motions (combine freely, at most one `path`):

| type | fields | effect |
|------|--------|--------|
| path | `points` (≥ 2, offsets from `position`), `from`, `to`, `ease` | moves along a smooth curve between the times |
| bob | `amplitude` (m), `period` (s) | floats up and down |
| rotate | `axis` x/y/z, `speed` (rad/s) | spins forever |
| scale | `from`, `to`, `start`, `end`, `ease` | grows or shrinks (multiplies `scale`) |
| fade | `from`, `to` (0-1), `start`, `end`, `ease` | fades in or out |
| lookAt | `target` (object id or point) | turns the object's -Z to face the target |

| wobble | `amplitude` (deg), `frequency` (Hz), `axis` x/y/z/all, `start`, `end?`, `decay` (per s), `seed` | a smooth jiggle: secondary motion after a hit or landing |
| squash | `at`, `amount` (0-0.6), `duration` (s, default 0.35) | squashes flat and springs back (volume kept): landings, impacts |

**Nothing floats by accident.** Every object rests on the ground or on another object (within 2 cm), is held (`attach`), is simulated (`physics`), or moves through the air on purpose (a `path` lifting it, `bob`). The quality gate measures this on every key frame. A part hanging in the air on purpose (an exploded view, a part lifted out to show it) gets `"floats": "<why>"`, for example `"floats": "exploded view of the carb"`.

`ease`: linear, in, out, inOut, backIn, backOut, backInOut (a small pull-back or overshoot), elasticOut (springy settle), bounceOut (bounces to rest), spring (a damped spring). Models with an animation clip: `"animation": { "clip": "Walk", "loop": true }`. See "Characters" below for `speed`, `matchSpeed` and `then`.

## Built-in effects (`custom`)

Some things look fake as a model or a picture: a galaxy is thousands of glowing stars, a flame is light, a planet needs an atmosphere glow. These are built by the renderer itself, in real 3D, so they turn, catch parallax and glow with bloom. They are tools for when a video needs them, not a default look. Never fake them with a flat picture on a plane (a galaxy photo, a starry backdrop, a planet photo): the moment the camera moves it reads as a cut-out. `asset_import` warns about flat cards.

```json
{ "id": "andromeda", "custom": "galaxy", "transform": { "position": [0, 0, -40], "rotation": [62, 0, 18] },
  "params": { "shape": "spiral", "radius": 14, "arms": 2, "twist": 1.2, "armColor": "#cfd8ff", "spin": 3, "seed": 2 } }
{ "id": "main-engine", "custom": "thruster",
  "attach": [{ "to": "ship", "from": 0, "offset": [0, -2.1, 0] }],
  "params": { "length": 3, "radius": 0.45, "color": "#6fb8ff", "throttle": [{ "at": 18.2, "value": 0 }, { "at": 18.6, "value": 1 }] } }
{ "id": "sky", "custom": "starfield", "transform": { "position": [0, 0, 0] }, "params": { "radius": 300, "stars": 8000 } }
{ "id": "world", "custom": "planet", "transform": { "position": [0, -9, -30] },
  "params": { "surface": "earthlike", "radius": 8, "clouds": 0.5, "sun": [1, 0.3, 0.4], "spin": 2 } }
```

| effect | what it is | key params (all optional) |
|--------|-----------|---------------------------|
| galaxy | a disk of glowing stars with arms, a bright core, dust lanes, pink star-forming knots; the inner disk slowly turns | `shape` spiral / barred / elliptical, `radius` (m), `arms` 1-6, `twist` (turns), `stars` (default 60k), `thickness`, `bulge`, `coreColor`, `armColor`, `dust`, `nebulae`, `spin` (deg/s, 0 = still), `brightness`, `seed` |
| thruster | an engine flame: two glowing cones with shock bands, a nozzle glow and a light on the hull | `length` (m at full throttle), `radius` (the bell's opening), `color` (blue-white for hydrogen/ion, orange `#ffa040` for kerosene), `coreColor`, `throttle` (0-1 or keys), `flicker`, `light`, `brightness` |
| starfield | real stars in a shell around its position (from radius/4 to radius), so a moving camera sees parallax; a faint band like the Milky Way | `radius`, `stars`, `starSize`, `tint`, `band`, `brightness`, `seed` |
| planet | a sphere with a procedural surface lit by its own sun, moving clouds and a glowing atmosphere at the edge | `surface` earthlike / rocky / gas / ice / lava / none, `radius` (m), `clouds` 0-1, `atmosphere` 0-1 (glow strength), `atmosphereColor`, `color`, `oceanColor`, `sun` (direction `[x,y,z]` the light comes from), `spin` (deg/s), `seed` |
| backdrop | a world behind everything: a huge sky dome with a gradient (top, horizon, bottom), soft haze and out-of-focus glows; unlit, so it never changes the light on the subject | `radius` (default 600; the camera stays inside), `top`, `horizon`, `bottom`, `horizonHeight` (-0.5-0.6), `softness`, `glows` 0-60, `glowColor`, `glowSize`, `glowStrength`, `haze`, `brightness`, `seed` |
| sweep | a studio cyclorama: floor, curved cove and back wall in one seamless surface; the wall is at -Z, the floor centred on its position | `width`, `depth`, `height`, `curve` (m), `color`, `roughness`, `metalness` |
| ground | a round ground whose edge fades into the backdrop: earth/sand/stone noise, tiles, planks or plain, with real roughness, lying flat at its position | `radius` (m), `pattern` noise / tiles / planks / plain, `color`, `color2`, `scale` (m per tile, board or patch), `roughness`, `metalness`, `fade` 0-0.9, `seed` |

- The galaxy's disk lies flat in its local XZ plane (seen edge-on from a level camera): tilt it with `rotation` x 30-70 for the classic 3/4 view, and turn it with z. Two galaxies in one frame: give them different `seed`, `shape` or colours.
- The thruster's flame comes out of its origin along its local -Y. Put the origin at the engine bell's opening: `attach` it to the ship (with `offset` and `rotation` so -Y points out of the nozzle), so it moves with the ship. A side-view ship pointing +X has its nozzle at -X: rotation `[0, 0, -90]`. Ramp `throttle` up over 0.3-0.6 s when the engine lights and down when it cuts; never pop a flame on at full length.
- The planet is generic (made-up continents), not a map of a real place. For a real planet or moon, import a real model (NASA has free ones, see the assets skill) and add `{ "custom": "planet", "params": { "surface": "none", "radius": <the model's radius> } }` at the same position for the atmosphere glow alone. A planet behind a subject is a backdrop: keep it far away and big, not next to the subject at its own size (see "Believable scale").
- These glow: set `"post": { "bloom": 0.4-0.8 }` in dark scenes so cores, flames and bright stars bloom. In space, the `starfield` (or a galaxy) is the world behind the subject; a dark `environment.background` alone is a void (see "Worlds").
- Keep using `fade` motions on effects: they fade like any object. `scale` works too.

## Worlds: never a black void

Every shot shows a world behind its subject. A flat `environment.background` colour, or the renderer's default, behind a model reads as an empty black void: the frame looks unfinished, and on a phone it looks like a render that failed. This is a hard rule:

- **A world is** an HDRI sky the camera sees (`environment.hdri` with no `environment.background`), or a built-in world object visible for the whole shot: `backdrop`, `sweep`, `starfield` or `galaxy`. `validate_scene` fails a shot with neither (an error once the project has a style), and its message carries the style's backdrop ready to paste.
- **Under the subject**, a `ground` (or the `sweep`'s floor, or a ground model) so it stands somewhere. Its edge fades into the backdrop, so there is no line where the world ends.
- **The style gives the world.** `style.json` `scenery.world` holds the look's `backdrop`, `sweep` and `ground` params: copy them into the scene's world objects (as `params`) and change colours only to follow the story (a night shot, a warmer set). Realism has no backdrop: its world is always a photographed HDRI.
- **Diagrams and abstract shots too.** A cutaway, a hexagon grid, a chart or a number on screen sits in the same world as the rest of the video (on the ground, in front of the backdrop, lit by the scene's light), never alone on black. It fills the frame height like any subject.
- **Endings too.** The last shot and the end card keep the world: pull the camera back so the world shows, or fade into the backdrop, not into black (a dip to black between two shots is fine for under a second).
- **Dark is not black.** A night or space look keeps detail behind the subject: stars, a lit horizon, glows, a lit floor. `preview_frames` returns `voidFrames` when a frame is mostly near-black; fix those shots before showing the user.

```json
{ "id": "world", "custom": "backdrop", "transform": { "position": [0, 0, 0] },
  "params": { "top": "#3a2616", "horizon": "#c9803f", "bottom": "#2a1a10", "glows": 18, "glowColor": "#ffb547", "haze": 0.35 } }
{ "id": "floor", "custom": "ground", "transform": { "position": [0, 0, 0] },
  "params": { "pattern": "planks", "color": "#8a5a32", "color2": "#5e3b20", "scale": 0.25, "radius": 30 } }
{ "id": "studio", "custom": "sweep", "transform": { "position": [0, 0, -1] }, "params": { "color": "#f2f1ee", "width": 16 } }
```

- The backdrop lights nothing: the HDRI (or the studio light when there is none) still lights the subject. Pick an HDRI whose light matches the backdrop (warm backdrop, warm light; the side its bright horizon is on is the key light side).
- With an HDRI that is shown, a backdrop is optional; with `environment.background` set (a studio look), the backdrop or sweep is the world.
- Fog blends the ground into the horizon: set `environment.fog` to the backdrop's `horizon` colour, `near` a little past the subject, `far` near the ground's radius.
- Keep one world per place: the same backdrop and ground across shots of the same set, like a real location.
## Characters (rigged people from `asset_create_character` or `asset_import`)

A character stands in a T-pose unless a clip plays, so always give it an `animation`. It faces -Z.

```json
{ "id": "kid", "asset": "lib:runner-01", "transform": { "position": [-3, 0, 0] },
  "motion": [{ "type": "path", "points": [[0, 0, 0], [3, 0, -1], [6, 0, 0]], "from": 0.5, "to": 3.5, "ease": "inOut", "orient": true }],
  "animation": { "clip": "Run", "matchSpeed": true, "then": [{ "clip": "Wave", "at": 3.8 }] } }
```

- `matchSpeed: true` plays Walk or Run exactly as fast as the character moves along its `path` (from the clip's `strideM`), so the feet don't slide; when the path stops, the legs stop. Always use it for Walk and Run with a path, plus `orient: true` so the character faces where it goes.
- Pick the clip by speed: Walk covers about 1 m/s, Run about 3.7 m/s. Make the path's length ÷ time match: a 6 m path in 6 s walks, in 1.6 s runs. Faster or slower than that looks like skating or moonwalking.
- `then`: later clips from their `at` time, with a 0.25 s crossfade: run, then stop and wave; walk, then Idle. Put `at` just after the path's `to`. `Jump` does not loop (set `"loop": false`); it crouches for 0.35 s before it leaves the ground.
- `speed` (default 1) plays a clip faster or slower when there is no path (an Idle at 0.8 feels calmer).
- A follow shot or a slow orbit on a moving character reads best; keep the whole body in frame for walks and runs.
- **Short clips, chained.** Build a performance from short clips: `{ "clip": "Idle", "then": [{ "clip": "Punch", "at": 2.1, "loop": false }, { "clip": "Idle", "at": 2.9 }] }`. Time each `at` to the narration word it illustrates (audio/words.json). Two segments in a row may not use the same clip. `validate_scene` warns about clips over 8 s and clips as long as the video: those are baked performances; ask for short clips instead.
- Living things never stand still in a pose: an Idle under every pause, and nothing held frozen for more than about 1.5 s.
- **Acting clips** (built characters): Talk under spoken lines, Point at what the narration names, Nod to agree, Sniff, Eat (attach the food to `mixamorigRightHand` from just before the clip starts), PickUp (attach the object to a hand at about 1.0 s into the clip), Float for hovering or drifting (combine with a path), LookAround for searching. One-shots start and end standing: chain them, `{ "clip": "Idle", "then": [{ "clip": "Sniff", "at": 9.6, "loop": false }, { "clip": "Talk", "at": 11.4 }] }`, and land each on its narration word.

## Holding things (attach)

A hand that grabs something must carry it: a sword, a cup, a banana, a rope. Give the held object an `attach` list. While a hold is active the object rides on a node of the other object and its own `motion` is ignored; outside every hold it is where its transform and motions put it.

```json
{ "id": "banana", "asset": "lib:banana-01", "transform": { "position": [0.6, 0, 0.2], "scale": 1 },
  "attach": [{ "to": "kid", "node": "mixamorigRightHand", "from": 2.4, "until": 5.0, "offset": [0, 0.06, 0.03], "rotation": [0, 0, 90] }] }
```

- `to`: the holder's id. `node`: a bone or named part of the holder (Mixamo hands: `mixamorigRightHand`, `mixamorigLeftHand`; head: `mixamorigHead`). Without `node` the object rides on the holder's origin (a rider on a cart).
- `childNode`: the part of the held object that sits on the node, e.g. a character hanging by its hand from a bar: `{ "to": "bar", "childNode": "mixamorigLeftHand" }`.
- `offset` (metres) and `rotation` (degrees) are in the node's own frame: nudge the object into the palm. Check it in a close preview frame.
- `from` and `until` (default: the end) are the time it is held. Holds of one object may not overlap. Put the pick-up `from` on the frame the hand reaches the object, and place the object there before it (on a table, the ground): it then jumps into the hand at `from`, so make the hand meet it.
- Holds can chain (a cup in a hand of a rider on a horse) but not loop. An object with a physics body cannot be held. A camera that follows a held object follows where its own motions would put it, so frame the holder instead.
- `validate_scene` names unknown nodes and suggests close names from the model.

## Animation principles (make motion feel hand-animated, not robotic)

Constant, linear, everything-moves-at-once motion is what makes 3D look machine-made. Use these on the moves that matter:

- **Anticipation**: `"anticipation": 0.15` on a `path` or `scale` pulls back a little before the move (a fraction of the move's time, 0-0.5). Use it on jumps, launches and pops.
- **Overshoot and settle**: `"overshoot": 0.1` goes past the end and settles back. Or `ease: "backOut"` / `"elasticOut"` / `"spring"` for a springier stop.
- **Orient**: `"orient": true` on a `path` turns the object to face where it is going (its -Z is its front). Use it for anything that travels: cars, animals, boats.
- **Follow-through**: `"followThrough": 8` (degrees) rocks the object about its travel direction after the path stops, like a car settling on its springs.
- **Squash and stretch**: a `squash` motion at the landing time (`amount` 0.2-0.35). Pair it with `ease: "in"` on the fall so it hits fast.
- **Secondary motion**: a short decaying `wobble` after an impact (`amplitude` 5-10, `frequency` 3-5, `decay` 2-4).
- **Slow in, slow out**: prefer `inOut` for camera-like moves and `out` for things arriving; `linear` only for constant travel.
- **Timing**: a hold of 0.3-0.8 s before and after a key move lets it read. Stagger objects so they don't all move at once.

## Physics (things that fall, stack, tumble, roll or get knocked over)

Add a `physics` section and the server simulates it once with Rapier, before the first preview (baked into `physics.json`), so every render is identical. Use it whenever motion should look physically real: drops, collisions, dominoes, a ball rolling to a stop. Don't hand-animate those with `path`.

```json
"physics": {
  "ground": { "y": 0, "friction": 0.8, "restitution": 0.2 },
  "bodies": [
    { "object": "ball", "type": "dynamic", "collider": "sphere", "restitution": 0.6, "start": 0.8, "velocity": [0.5, 0, 0] },
    { "object": "crate", "type": "dynamic", "mass": 4 },
    { "object": "shelf", "type": "fixed" },
    { "object": "pusher", "type": "kinematic" }
  ]
}
```

- `type`: `dynamic` is simulated; `fixed` never moves (walls, tables); `kinematic` follows the object's own `motion` (a `path`, `rotate`) and pushes dynamic bodies out of its way.
- `collider`: `auto` (a box from the asset's real size, the default), `box`, `sphere`, `capsule`, `cylinder`; `size` overrides it in metres.
- `restitution` is bounciness (0 = dead, 0.3 default, 0.8 = rubber ball); `friction` 0.6 default; `mass` in kg (default from size).
- `start` holds a body still until that time (drop it on a narration beat). `velocity` (m/s) and `angularVelocity` (rad/s) launch it; `impulses: [{ "at": 2, "impulse": [0, 3, -1] }]` kick it later.
- Place dynamic bodies where they start, above the ground (`position[1]` > 0 to drop). `ground: null` removes the floor.
- A dynamic body must not also have a `path`, `bob`, `rotate` or `lookAt` motion (two things would drive it): `validate_scene` says so. `scale`, `fade`, `squash` and `wobble` are fine.
- `validate_scene` reports `physics.contacts` (how many impacts), `physics.impacts` (the first 12, each with its time `t`, the two objects and the speed) and `fellOut` (bodies that left the world: move them or add a floor). Use the contact times to cut, to place a `squash`, or for a callout.

## On-screen graphics (`overlays`)

Callouts, labels, arrows, counting numbers and highlight circles are drawn over the 3D frame, in the style's colours. Use them to point at the one thing the narration is about, not as decoration: at most one or two on screen at once.

```json
"overlays": [
  { "type": "label", "text": "12,000 km", "anchor": { "object": "duck" }, "start": 2.1, "end": 4.6 },
  { "type": "counter", "from": 0, "to": 1992, "anchor": { "screen": [0.5, 0.2] }, "start": 0.4, "end": 3.2, "size": 1.4 },
  { "type": "arrow", "from": { "screen": [0.2, 0.75] }, "to": { "object": "duck", "offset": [0, 0.05, 0] }, "start": 5, "end": 7 },
  { "type": "circle", "anchor": { "object": "rock" }, "radius": 0.1, "start": 7.2, "end": 9 },
  { "type": "text", "text": "Fact!", "anchor": { "screen": [0.5, 0.15] }, "enter": "type", "start": 6, "end": 8 }
]
```

- `anchor`: `{ "object": id, "offset"?: [x, y, z] }` follows the object through camera moves (its centre by default); `{ "screen": [x, y] }` is a fixed point (0-1 fractions, [0.5, 0.5] = centre).
- Types: `text`, `label` (a box above an object with a leader line; needs an object anchor; `shift` moves the box), `arrow` (`from`, `to`), `counter` (`from`, `to`, `decimals`, `prefix`, `suffix`, `countEnd`, `ease`), `circle` (`radius`, a fraction of the frame width).
- `enter`: pop (springy, the default for text), fade, slide, draw (the default for arrows and circles), type (letter by letter), none. `exit`: fade, pop, none. `color`, `accent`, `background` and `size` override the style.
- Start an overlay on the word it illustrates (from `audio/words.json`) and keep it on screen at least 1.5 s. Keep it clear of the captions (the captions' `placement` says where they are) and of the subject's face.

## Sound design (`audio.sfx`, `audio.ambience`, `audio.impacts`)

Sound is half of what makes a video feel made by a person. Every video gets an ambience bed, and the moments that matter get a sound. All sounds are free: `sfx_search` lists the library (the CC0 seed pack shortsmith synthesizes, plus anything the user imported with `sfx_import`).

```json
"audio": {
  "narration": "audio/narration.wav",
  "ambience": { "sound": "ambience", "gain": -24 },
  "sfx": [
    { "sound": "whoosh", "atShot": "s2", "offset": -0.15 },
    { "sound": "pop", "at": 2.1, "gain": -8 },
    { "sound": "ding", "at": 6.4 }
  ],
  "impacts": { "minSpeed": 0.5, "gain": 0, "maxCues": 24 }
}
```

- `sound` is an id from `sfx_search`, or a role: `impact`, `whoosh` or `ambience`, which the project's style picks (warm-film uses softer sounds than neon-night).
- `sfx` cues play once, at `at` seconds or at the start of shot `atShot`, moved by `offset` (a whoosh leads a cut by about -0.15 s). `gain` in dB (default -6).
- `ambience` loops under the whole video (default -24 dB): wind outdoors, water by a pond, room tone indoors.
- `impacts` turns the physics simulation's contacts into impact sounds automatically, louder for harder hits (-18 dB at `minSpeed` m/s up to 0 dB at 10×; the loudest `maxCues` are kept). It needs a `physics` section. `sound` overrides the style's impact sound.
- Everything is mixed under the narration: music and effects duck when the voice speaks, so you never need to lower them by hand around words.
- Use few sounds: a whoosh on one or two big cuts, a pop when a callout appears, impacts from physics. A sound on every cut is as tiring as constant motion.

## Camera feel: motion blur, handheld, focus pulls

- **Motion blur**: `"post": { "shutter": 180 }` (degrees; 180 is the film look, 270 heavier, 0 off) blurs fast motion the way a real camera does; `motionBlurSamples` (default 6, up to 16) trades smoothness for render time. Each sample is a full render, so blur multiplies the render time: use it when things move fast, and keep it off for slow, calm scenes.
- **Handheld**: `"handheld": 0.3` on a camera shot (0-1) adds a subtle, seeded sway (the same every render). 0.2-0.4 feels documentary; never on a locked-off product shot.
- **Focus pulls**: `"dof": { "focus": [{ "at": 0, "target": "duck" }, { "at": 3.2, "target": "rock", "pull": 0.8 }], "aperture": 0.01, "maxblur": 0.012 }` moves focus between subjects over `pull` seconds. Pull focus to whatever the narration names next. `"focus": "duck"` keeps one subject sharp.
- The project's style may already set the shutter, handheld, grade, grain and caption colours (see below); you only override them on purpose.

## J's bikes (`bike`)

J's world is a fixed pack of real downloaded models, installed once per computer with `world_install` (check with
`world_status`). Use them by slot name: `lib:bike-naked`, `lib:bike-racing`, `lib:bike-supermoto`, `lib:garage`,
`lib:engine-triple`, `lib:prop-paddock-stand`, `lib:prop-tool-cart`, and J (`lib:j`). Outdoors, use the built-in places
(below), not the downloaded place models.
Never put another bike, rider or garage in a J episode.

A riding bike gets a `bike` field instead of a path motion: ground points and speed keys. The renderer does the rest:
the wheels roll without slipping, it steers and leans into corners (lean comes from speed and how tight the corner is),
the chassis noses down and the fork dives when it brakes.

```json
{ "id": "naked", "asset": "lib:bike-naked", "transform": { "position": [0, 0, 0] },
  "bike": { "path": [[0, 0, 0], [0, 0, -20], [8, 0, -32], [20, 0, -34]],
            "speed": [{ "t": 0, "kmh": 0 }, { "t": 3, "kmh": 45 }, { "t": 5, "kmh": 30 }] } }
```

- The riding is real physics, worked out from each bike's spec sheet (mass, power, rake, travel, tyre widths): the bike
  leans in a moment before the bend and steers briefly the other way first (countersteer), leans a little more than the
  textbook atan(v²/gr) because its tyres are round, squats in corners, dives braking, and at a stop leans onto J's left
  foot. These are teaching videos, so keep the speeds possible: validate_scene warns when a speed change is past what that
  bike can do (stoppie or skid braking, wheelie, wheelspin or out of power accelerating), when braking or accelerating
  in a corner asks the tyres for more grip than they have, above its top speed, and when a corner needs more than about
  50° of lean. Fix the numbers it names; never ship a warning in a riding shot.
- `riderStyle`: `inline` (default, body with the bike), `hangoff` (track style: J's hips slide off the inside and the
  bike leans less for the same corner) or `leanout` (supermoto style: J stays upright and pushes the bike down: it leans
  more). J's body moves into the style by itself as the bike leans; never pick those poses by clip name.
- Space path points evenly (about 1 to 5 m apart); a long gap next to a short one bends the line the wrong way for a
  moment.
- A bike stopped with J aboard: one speed key of 0 km/h (it leans onto his left foot). A bike standing on its own:
  `"bike": { "parked": true }` stands it on its kickstand at the object's position, facing its rotation's heading. Only
  the naked bike has a kickstand: the racing bike and the supermoto cannot park (validate_scene refuses); show them on a
  paddock stand prop or with J aboard.
- Make the path long enough for the ride, or end with a 0 km/h key: a bike that runs out of path stops dead there, and validate_scene warns. Steering turns at most about 35°: a hairpin at walking pace, not a 3 m right angle at speed.
- Credits: the final render writes `out/credits.txt` for every CC BY model in the scene (J's world and others); tell the user to paste it into the description.

## J on his bike

J (`lib:j`) is the channel's rider: always in his helmet and riding gear, face never shown. On a bike he is held by the
bike object and plays the riding clip fitted to that bike, which already puts him on its seat, hands on its grips, feet
on its pegs; he leans and moves with the bike.

```json
{ "id": "j", "asset": "lib:j", "transform": { "position": [0, 0, 0] },
  "attach": [{ "to": "naked", "from": 0 }],
  "animation": { "clip": "ride-bike-naked-neutral", "then": [{ "clip": "ride-bike-naked-footdown", "at": 5.5 }] } }
```

- Clips: `ride-<bike slot>-neutral` (riding), `-tuck` (fast, low behind the bars), `-footdown` (stopped: only at 0 km/h).
  Off the bike: `idle`, `walk` (has a stride: use `matchSpeed` with a path motion).
- No node, offset or rotation on the hold, and no clip of another bike: validate_scene refuses them.
- His hands stay on the grips only while the bars turn less than about 8°: slow, tight turns warn. Ride wide turns.
- Getting on and off: `mount-<bike slot>` and `dismount-<bike slot>` (2.4 s each, fitted to that bike). He stands at
  the bike's left side, takes the bars, swings his right leg over the seat and settles onto the pegs (dismount is the
  reverse). Hold him on the bike for the whole clip, keep the bike at 0 km/h while it plays (validate_scene refuses a
  moving bike), and walk him to about 0.3 m left of the left peg first (it warns when he starts far from there). Follow a
  mount with `ride-<slot>-footdown` and a dismount with `idle` or `walk` (released from the hold).
- `crouch`: J crouched down (checking a chain, a tyre, a bolt), off the bike, feet on the ground.
- No other rider, bike or garage in a J episode.

## J's garage (spots and views)

`lib:garage` has named spots: `bay-1`, `bay-2`, `bay-3` (where bikes stand), `workbench`, `tool-wall`, `door`. Put an
object there with `"at": "garage:bay-2"` instead of a transform (it stands at the spot facing its heading; a parked
bike, a prop or J). Each spot has three camera views that frame it well in portrait: `wide`, `close`, `low`. Use them as
held shots: `{ "shot": "s1", "from": 0, "to": 3, "type": "spot", "spot": "bay-1.close", "push": 0.05 }`. Spots move
with the garage object; a riding bike starts where its path starts (begin its path at the spot, or park it there).

## Places: road, track, trail

Outdoor rides happen in a built-in place laid along the bike's path, under a real sky (free textures and skies,
downloaded once per computer by `world_install`):

```json
{ "id": "road", "custom": "place", "params": { "kind": "road", "sky": "midday", "follow": "naked" } }
```

- `kind`: `road` (two-lane country road, white lines, gravel shoulders, through fields under mountains), `track` (wide
  race track, red and white kerbs in the corners, mown grass) or `trail` (narrow dirt trail through rough grass, rocky
  hills). Naked bike on roads, racing bike on the track, supermoto on trails.
- `sky`: `midday`, `sunset` or `overcast`. `follow` names the bike whose path the road takes (or give `path`); leave out
  the transform. `skyRotation` (degrees) turns the sky to put the sun or the hills where the shot wants them.
- Leave `lights.key` out: the place's sun becomes the key light (direction, colour, strength measured from the sky
  photo), so shadows fall away from the sun you see. A key light far from that sun warns. Midday gives crisp shadows;
  sunset gives long, faint ones; overcast gives soft light with only contact shadows.
- The ground beyond the road is flat: keep paths level (y = 0) and let the sky's hills give the distance.

## Machines from the kit

How-it-works videos show machines built by the part kit (see the assets skill: `kit_list`, `asset_build_kit`). A kit machine is an object with `"kit"` instead of `"asset"`; the scene renders the build on this computer (building it on first use).

```json
{ "id": "engine", "kit": { "type": "engine-4t-single", "params": { "boreMm": 57.3 } }, "transform": { "position": [0, 0.12, 0] } }
```

- **Its frame**: the origin is the crank's main axis. The crank axis is +Z (it faces the camera when the camera is on +Z), the cylinder points up +Y, the intake is on −X, the exhaust on +X, the cam chain on −Z. The default four-stroke is about 0.4 m tall: frame it from 0.6-1 m away with a 25-35° lens.
- **Parts**: `kit_list` names every part ("piston", "conrod", "crankshaft", "intake-valve", "spark-plug", ...). Reveals and labels use these names.

### Making it run (`mechanisms`)

```json
"mechanisms": [
  { "id": "engine", "object": "engine", "crank": { "rpm": [{ "at": 0, "rpm": 0 }, { "at": 1.5, "rpm": 30 }, { "at": 9, "rpm": 30 }, { "at": 11, "rpm": 3000 }], "realRpm": 3000 }, "phaseDeg": 0 }
]
```

- `rpm` keys are the crank speed ON SCREEN, linear between keys and held before the first and after the last. Every linked part follows: piston, rod, valves, rockers, springs, cam (half speed), chain.
- `phaseDeg`: the crank angle at t = 0. 0 is TDC at the start of the intake stroke; 360 is TDC at the end of compression (the spark).
- `realRpm`: what the real engine would be doing. When it is far above the on-screen rpm, put the slow-down on screen ("1/100 speed"); `validate_scene` warns when nothing says it.
- One mechanism per machine. A machine without one sits still at rest.

### Timing to the engine (`mechanism_events`, `atEvent`)

`mechanism_events` with the object's type, params and rpm keys lists when every event happens: tdc, bdc, the four strokes, intake-open/close, exhaust-open/close, spark. Instead of a time, an sfx cue or an overlay can name an event: `"atEvent": "engine.spark#2"` (the second spark of the mechanism with id "engine"). An overlay keeps its length and moves to start there.

```json
"audio": { "sfx": [{ "sound": "click", "atEvent": "engine.spark#1", "gain": -10 }] },
"overlays": [{ "type": "text", "text": "Power stroke", "anchor": { "screen": [0.5, 0.18] }, "start": 0, "end": 1.6, "atEvent": "engine.power-stroke#1" }]
```

### Seeing inside (`reveal`)

A list on the object, applied in order. Each eases in from `start` to `end` and out over `out` (optional).

```json
"reveal": [
  { "type": "cutaway", "start": 2, "end": 3.2, "normal": [0, 0, 1], "depth": 0 },
  { "type": "ghost", "start": 12, "end": 13, "parts": ["valve-cover", "head"], "opacity": 0.12 },
  { "type": "isolate", "start": 5, "end": 5.6, "parts": ["piston", "conrod"], "dim": 0.75, "out": { "start": 8, "end": 8.5 } },
  { "type": "highlight", "start": 6, "end": 6.3, "parts": ["spark-plug"], "pulse": true, "out": { "start": 7.5, "end": 8 } }
]
```

- `"cutaway"`: cuts away the half of the outer shells facing `normal` (object space) beyond `depth` metres, sweeping in from outside; the cut faces are painted the style's cut colour. Moving parts stay whole inside. The classic view: `normal` [0, 0, 1] toward the camera.
- `"ghost"`: makes parts see-through with a soft edge (default the shells), to show what is inside without cutting.
- `"isolate"`: darkens and greys everything but `parts`, for "look at this one".
- `"highlight"`: makes `parts` glow in the style's accent; `pulse` breathes.
- One reveal per idea, and hold the camera still while a cutaway sweeps in.

### Labels on moving parts (`"node"`)

An anchor can name a part inside the object: `{ "object": "engine", "node": "piston" }` follows the piston up and down (`offset` is then in metres from that part). Label at most three parts at once, and only while the crank turns at 120 rpm or less on screen; `validate_scene` warns above that.

### Lights

Machines need shape and shadow. `"lights"` adds a key light with soft shadows, a rim, and a shadow on the ground (the workshop style sets them; leave them out to use the style's):

```json
"lights": { "key": { "direction": [-0.3, -1, -0.4], "color": "#fff1e0", "intensity": 2.2, "softness": 0.35 }, "rim": { "direction": [0.6, -0.2, 0.8], "color": "#9cc8ff", "intensity": 1.2 }, "ground": { "y": 0, "shadow": 0.55 } }
```

`direction` is where the light travels (down is negative Y). `validate_scene` says what the shadow falls on.

### Four-stroke recipe

1. **Outside view** (2-3 s): the engine whole, at rest or idling slowly, a slow orbit or push-in. Name it.
2. **Cutaway sweeps in** (1-1.5 s, camera still): `cutaway` toward the camera.
3. **Slow cycle** (the explanation): 20-40 rpm on screen; for each stroke, a text overlay with the stroke's name at its event (`atEvent` on intake-stroke, compression-stroke, power-stroke, exhaust-stroke) and at most two labels on the parts that matter (intake valve, piston). Isolate or highlight the part the narration names.
4. **Spark**: highlight the spark plug and a short sfx cue at `engine.spark#n`, a beat before the power stroke words.
5. **Up to real speed**: show a "1/100 speed" text (or the true ratio) while slow, then ramp the rpm keys up to `realRpm` with no labels on screen, and end on the engine running.

## Style

The project's style (chosen at the start, see `make-short`) is applied to the scene before it renders: it fills in tone mapping, exposure, bloom, grain, vignette, colour grade (`warmth`, `saturation`, `contrast`), motion blur, handheld, the default ease, caption colours and placement, and overlay colours, wherever the scene leaves them unset. Read it (`project_file` with file `style.json`) before writing the scene, and leave those fields out unless a shot needs something different. `validate_scene` warns when a value fights the style (a fov outside its range, a different tone mapping, exposure far off): fix it, or tell the user why you kept it.

The style's `scenery`, `art` and `rules` sections are the brief for building the world. They are rules, not mood words:

- **`scenery.lighting` and `scenery.sky`** pick the HDRI (time of day, weather) and its `rotation` (which side the key light comes from). Keep one HDRI and rotation per set. With `requireHdri` every scene must have `environment.hdri` and no `environment.background` hiding it (`validate_scene` warns).
- **`scenery.world`** is the look's built-in backdrop, sweep and ground params: every shot's world comes from it (see "Worlds").
- **`scenery.ground`** is what every object stands on, visible in the wides; objects rest on it with contact.
- **`scenery.set`** says how full a set is and what dresses it: place the supporting models it calls for around the subject at true scale.
- **`scenery.atmosphere`** sets `environment.fog` (colour and distance) and `post.dof` on close-ups.
- **`scenery.framing`** sets camera heights, lenses (inside the style's `fov` range) and which moves fit (no handheld whips in a precise studio look, no springy overshoot on solid objects in a realistic one).
- **`art.materials`** applies to anything you colour in the scene (procedural ground, plinths, emissive parts).
- **`rules`**: check every shot against them before `save_scene`, and again in the preview frames (review skill).

`validate_scene` also warns when a model breaks the look (a stylized model in a photoreal look, a code-built or untextured hero where the style needs textured heroes). Fix these by going back to the assets step for a model in the look; never ship a scene with a style warning unless the approved asset plan lists that model with `offStyle`.

Caption options: `"captions": { ..., "placement": "lower" | "center" | "upper", "color", "highlight", "stroke", "size" }`.

## Camera vocabulary

| storyboard camera | scene shot | fields |
|---|---|---|
| static (a held shot) | static | `position`, `lookAt`, `fov`, `push` (drift towards `lookAt` by this fraction of the distance over the shot, steady speed; 0.04-0.12 is calm, negative pulls back) |
| orbit | orbit | `target`, `distance`, `height` (above target), `angle` (start, 0 = on +Z side), `speed` (rad/s; 0.15-0.4 feels calm) |
| dolly (push in / pull out) | dolly | `fromPos`, `toPos`, `lookAt`, `ease` |
| follow | follow | `target` (object id), `offset` from it |
| crane (rise / descend) | crane | `target`, `fromHeight`, `toHeight`, `distance` (on +Z side), `ease` |
| frame (fill the frame with one object) | frame | `object`, `fill` (0.3-0.95 of the frame's height, default 0.7), `angle` (degrees about Y, 0 = from +Z, default 25), `elevation` (degrees up, default 12), `clearCaptions` (default true), `fov` (default 30), `push` |

**Use `"frame"` for any shot about one object.** The server places the camera from the model's real shape so it fills the tall frame (at most 90% of its width), centred, and with `clearCaptions` in the free band above or below the captions. You choose only the side and the height to look from. It is the easiest way to pass the gate's fill check; hand-placed cameras are for wides and moves. Frame shots need `"placement": "lower"` or `"upper"` captions: centre captions leave only a third of the frame free, too little to pass fill. Look from the side (`angle` 20 or more): a dead-front view of a machine is a flat silhouette and covers too little of the frame.

Every held shot gets a `push` (or `handheld` 0.2-0.4): a frozen camera reads as a slideshow, and `validate_scene` warns when more than about a third of the video is frozen or when two frozen shots cut into each other.

**Transitions.** A shot may say how it takes over from the one before (never on the first shot): `"transition": { "type": "crossfade" | "dip" | "whip" | "zoom" | "cut", "duration": 0.4, "color": "#000000" (dip), "direction": "right" (whip) }`. Use them with intent, not on every cut:
- `cut` (the default): most cuts. Fast, on a narration beat.
- `crossfade` 0.3-0.6 s: time passes, or two related views (the same street in 1900 and today).
- `dip` 0.4-0.8 s through black (or white for a flash): a chapter change, a big jump in place or scale.
- `whip` 0.25-0.4 s: energy, a jump to somewhere far ("meanwhile, across town"). Keep the direction the story travels.
- `zoom` 0.3-0.5 s: diving into the subject (into a cell, into an engine, through a window).
At most a third of the cuts get a transition; the rest are clean cuts.

`fov` is vertical, in degrees (default 35). The frame is tall and narrow: with fov 35 an object fills the frame's width at a distance of about 2.8 × its width (its height at 1.6 × its height). Use 25-30 for close-ups that flatten the background, 45-60 for wide establishing shots.

## Realism recipes

- **Light comes from the HDRI.** Always set `environment.hdri`. Turn `rotation` (0-360) until the sun or bright area lights the subject from the side or behind (rim light). `exposure` 0.8-1.3.
- **Ground everything.** Objects stand at y = 0 on a ground, water or floor asset. Nothing floats unless it is meant to (and then it bobs).
- **Real sizes.** Keep `scale` near 1; the assets are in real metres. Scale a model only to fix a known error, and mind the relative sizes (a duck next to a boat).
- **Depth.** Put something in the foreground or background of most shots: a rock, a plant, a second object, fog (`"fog": { "color": "#9fb0c0", "near": 4, "far": 30 }`).
- **Background.** With an HDRI the sky is the backdrop. For a studio look set `environment.background` (it keeps the HDRI lighting) and give the shot a world: the style's `sweep` or `backdrop` (see "Worlds"). Never a bare colour behind the subject.
- **Post.** `bloom` 0.05-0.2 for sunsets, lights and shiny things; `toneMapping` ACES (default) or AgX for softer highlights. `dof` for close-ups and focus pulls (above). `grain`, `vignette` (0-1) and the grade come from the style.
- **Composition for captions.** Captions sit at about 70% of the height (`placement` lower; centre is 50%, upper 22%). Keep the subject's key part (a face, a hand, the number) off that line.
- **Motion.** Every shot has a reason to move, or a reason to hold. Slow and smooth beats fast and jittery; a still hold after a big move beats constant drift. One focal subject per shot: the camera, the focus and the overlays all point at it.

## Shot craft (what makes it look edited by a person)

**Fill the tall frame.** A phone screen is 9:16. A subject floating small in the middle of a black frame wastes it, and a black frame is never allowed at all (see "Worlds").
- The main subject fills about 40-80% of the frame height. Long, flat subjects (a train, a crocodile, a sword) go on a diagonal or in a 3/4 view, or the camera gets close enough that they run off the frame edges.
- Stack the composition vertically: subject in the middle third, a label or counter above, the captions below.
- `preview_frames` returns `framing` per frame and `framingWarnings` when a frame is mostly empty or the subject sits under the app's buttons or the captions. Fix every warning (closer camera, lower fov, bigger subject, a foreground element) before showing the user.

**Shorts safe zones.** The platform draws over the video: the top ~8% (menu), the bottom ~18% (title, channel, music) and the right edge from about half-way down (like, comment and share buttons). Nothing important goes there: no faces, numbers or the subject's key detail.

**Depth in every shot.** Three layers: something near the camera (leaves, a table edge, a passing object, an out-of-focus shoulder), the subject, and a backdrop (an HDRI sky, a far wall or skyline, a starfield). When the camera moves, the layers slide at different speeds, and that parallax is what makes it read as 3D. A single object on a flat colour looks like a product render.

**Light with intent.** One key light direction per scene (rotate the HDRI so it rakes the subject from the side), and a rim or back light so a dark subject separates from a dark background. Keep the light coming from the same side across shots of the same place. A fire, a screen, a lamp or a flame is a light source: let it light what is near it.

**Believable scale.** Mind relative sizes: a cat is not as tall as a car, a ship is never bigger than the city or planet behind it. To show something small with something huge, put the small one near the camera and the huge one far behind (forced perspective). Real metres for things near each other.

**Shot variety.** Open with the widest or most striking shot, then go medium and close. Never two shots in a row with the same framing and the same camera move. Alternate moving and held, wide and close, left-moving and right-moving camera.

**Keep it moving across cuts.** Cut while the camera or the subject is moving, and let the next shot pick up in the same direction (cutting on action hides the cut). Moves that run up to a cut use a steady speed (`linear` or `in`, or a static `push`); ease out only into a hold.

**Screen direction.** Something travelling right keeps travelling right in the next shot unless the story turns it around: keep the camera on the same side of its path. `validate_scene` warns when the same model flips direction between shots.

**Animation timing.**
- A small wind-up before a big move (`anticipation` 0.1-0.2), and an overshoot or `spring`/`backOut` landing after it. Nothing starts or stops dead unless it hits something.
- Stagger entrances: labels, objects and counters arrive 0.1-0.2 s apart, never all on the same frame. Text arrives 0.15-0.3 s after a cut, once the new shot has landed (`validate_scene` warns about text exactly on a cut).
- Objects appear by fading (0.2-0.4 s) or scaling in with `backOut`, never popping in a single frame. A swap between two copies of a model at the same spot is fine.
- Land the big move or the reveal on the narration word it illustrates (audio/words.json).

**The first and last second.** Frame one already moves (a push, something lighting up, something entering): viewers swipe on a still first frame. The last shot ends on a clean, readable frame that could loop back to the start.

**A small palette.** 2-3 key colours per video (for example a warm wood brown, cream, and one accent such as the red of the labels), the same in every shot. Overlays use the accent; the 3D supplies the rest.

## Steps

1. Read the project's style with `project_file` (file `style.json`; if it does not exist, no style is set), then write the scene from the storyboard. Save with `save_scene`. If it returns errors, read each `path` and `message`, fix, and save again. After a hand edit, `validate_scene` re-checks it; read its `warnings` and `physics` report (impact times, bodies that fell out).
2. Read `validate_scene`'s `warnings`, including the motion checks (frozen shots, still-to-still cuts, pop-ins, dead stops, text on cuts, direction flips), and fix them, or keep one on purpose and say why.
3. Run `preview_frames`: it always renders the gated frames (the middle of every shot, the end of every reveal, the middle of every label), and you may add a few times of key motion or impact. Fix every failing check in `quality.failing` and every `framingWarnings` entry, and preview again.
4. Look at every frame, check it with the `review` skill and score it with `review_frames`. Fix every "no" and preview and score again (three rounds at most, then report honestly to the person) before you show the user anything.
5. Show the user the PNG paths and one line per frame. Offer a quick draft video too: `render_video` with `draft: true` writes `out/draft.mp4` (half resolution, 15 fps, no motion blur, a few times faster) so the user can judge timing and motion before the slow final render. Follow the `make-short` checkpoint protocol: the scene is a chat step, so ask "Good to go, or anything to change?" and on an explicit yes call `approve_step` with step "scene" (no form).
6. Then call `render_video` without `resolution` and `fps`: the user picks them on a form (see `make-short`). It can take several minutes, longer with motion blur, 4K or 60 fps; show the MP4 path and duration. The user's answer on the form was the approval: the render step is approved when the MP4 is written, so do not call `approve_step` for "render".

If a complex scene keeps failing review, suggest the user switch to their strongest model for this step (Codex: GPT-6.2 Astra; Claude Code: Opus).
