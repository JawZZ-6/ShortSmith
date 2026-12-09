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
- `custom` objects are not available yet (phase 2); the validator rejects them.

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

`ease`: linear, in, out, inOut, backIn, backOut, backInOut (a small pull-back or overshoot), elasticOut (springy settle), bounceOut (bounces to rest), spring (a damped spring). Models with an animation clip: `"animation": { "clip": "Walk", "loop": true }`. See "Characters" below for `speed`, `matchSpeed` and `then`.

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

## Style

The project's style (chosen at the start, see `make-short`) is applied to the scene before it renders: it fills in tone mapping, exposure, bloom, grain, vignette, colour grade (`warmth`, `saturation`, `contrast`), motion blur, handheld, the default ease, caption colours and placement, and overlay colours, wherever the scene leaves them unset. Read it (`project_file` with file `style.json`) before writing the scene, and leave those fields out unless a shot needs something different. `validate_scene` warns when a value fights the style (a fov outside its range, a different tone mapping, exposure far off): fix it, or tell the user why you kept it.

Caption options: `"captions": { ..., "placement": "lower" | "center" | "upper", "color", "highlight", "stroke", "size" }`.

## Camera vocabulary

| storyboard camera | scene shot | fields |
|---|---|---|
| static | static | `position`, `lookAt`, `fov` |
| orbit | orbit | `target`, `distance`, `height` (above target), `angle` (start, 0 = on +Z side), `speed` (rad/s; 0.15-0.4 feels calm) |
| dolly (push in / pull out) | dolly | `fromPos`, `toPos`, `lookAt`, `ease` |
| follow | follow | `target` (object id), `offset` from it |
| crane (rise / descend) | crane | `target`, `fromHeight`, `toHeight`, `distance` (on +Z side), `ease` |

`fov` is vertical, in degrees (default 35). The frame is tall and narrow: with fov 35 an object fills the frame's width at a distance of about 2.8 × its width (its height at 1.6 × its height). Use 25-30 for close-ups that flatten the background, 45-60 for wide establishing shots.

## Realism recipes

- **Light comes from the HDRI.** Always set `environment.hdri`. Turn `rotation` (0-360) until the sun or bright area lights the subject from the side or behind (rim light). `exposure` 0.8-1.3.
- **Ground everything.** Objects stand at y = 0 on a ground, water or floor asset. Nothing floats unless it is meant to (and then it bobs).
- **Real sizes.** Keep `scale` near 1; the assets are in real metres. Scale a model only to fix a known error, and mind the relative sizes (a duck next to a boat).
- **Depth.** Put something in the foreground or background of most shots: a rock, a plant, a second object, fog (`"fog": { "color": "#9fb0c0", "near": 4, "far": 30 }`).
- **Background.** With an HDRI the sky is the backdrop. For a studio look set `environment.background` to a dark colour (it keeps the HDRI lighting).
- **Post.** `bloom` 0.05-0.2 for sunsets, lights and shiny things; `toneMapping` ACES (default) or AgX for softer highlights. `dof` for close-ups and focus pulls (above). `grain`, `vignette` (0-1) and the grade come from the style.
- **Composition for captions.** Captions sit in the middle of the frame. Keep the subject in the upper or lower third, or small and centred behind the words, never hidden.
- **Motion.** Every shot has a reason to move, or a reason to hold. Slow and smooth beats fast and jittery; a still hold after a big move beats constant drift. One focal subject per shot: the camera, the focus and the overlays all point at it.

## Steps

1. Read the project's style with `project_file` (file `style.json`; if it does not exist, no style is set), then write the scene from the storyboard. Save with `save_scene`. If it returns errors, read each `path` and `message`, fix, and save again. After a hand edit, `validate_scene` re-checks it; read its `warnings` and `physics` report (impact times, bodies that fell out).
2. Render 3-6 frames with `preview_frames`: the start of each shot plus a moment of key motion (for example `[0.2, 3.4, 6.6, 9.2]`), and an impact or callout moment if there is one.
3. Look at every frame and check it with the `review` skill. Fix problems and re-render before you show the user.
4. Show the user the PNG paths and one line per frame. Offer a quick draft video too: `render_video` with `draft: true` writes `out/draft.mp4` (half resolution, 15 fps, no motion blur, a few times faster) so the user can judge timing and motion before the slow final render. Follow the `make-short` checkpoint protocol: the scene is a chat step, so ask "Good to go, or anything to change?" and on an explicit yes call `approve_step` with step "scene" (no form).
5. Then call `render_video` without `resolution` and `fps`: the user picks them on a form (see `make-short`). It can take several minutes, longer with motion blur, 4K or 60 fps; show the MP4 path and duration. The user's answer on the form was the approval: the render step is approved when the MP4 is written, so do not call `approve_step` for "render".

If a complex scene keeps failing review, suggest the user switch Codex to GPT-6.2 Astra for this step.
