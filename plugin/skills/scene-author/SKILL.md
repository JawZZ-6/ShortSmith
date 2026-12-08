---
name: scene-author
description: Use when writing or fixing the scene.json of a shortsmith video (step 5): placing assets, camera shots, motion, lighting, captions and audio, or when validate_scene or save_scene report errors.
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

`ease`: linear, in, out, inOut. Models with an animation clip: `"animation": { "clip": "Walk", "loop": true }`.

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
- **Post.** `bloom` 0.05-0.2 for sunsets, lights and shiny things; `toneMapping` ACES (default) or AgX for softer highlights. `dof` (`focus`: object id) for close-ups.
- **Composition for captions.** Captions sit in the middle of the frame. Keep the subject in the upper or lower third, or small and centred behind the words, never hidden.
- **Motion.** Something moves in every shot: the camera, the subject, or both. Slow and smooth beats fast and jittery.

## Steps

1. Write the scene from the storyboard. Save with `save_scene`. If it returns errors, read each `path` and `message`, fix, and save again.
2. Render 3-6 frames with `preview_frames`: the start of each shot plus a moment of key motion (for example `[0.2, 3.4, 6.6, 9.2]`).
3. Look at every frame and check it with the `review` skill. Fix problems and re-render before you show the user.
4. Show the user the PNG paths and one line per frame. Follow the `make-short` checkpoint protocol: on an explicit yes call `approve_step` with step "scene".
5. Then call `render_video` (it can take several minutes), show the MP4 path and duration, and on an explicit yes call `approve_step` with step "render".

If a complex scene keeps failing review, suggest the user switch Codex to GPT-6.2 Astra for this step.
