---
name: review
description: Use when looking at shortsmith preview frames, a draft or a rendered short before showing them to the user, or when the user says a frame or video looks wrong (wrong scale, clipping, floating objects, empty frames, unreadable captions, too dark, robotic or busy motion, overlays in the way).
---

# Review frames

Look at every preview PNG yourself before the user sees it. Open each file and check it against this list. Fix what you find in `scene.json` (with `save_scene`), render again with `preview_frames`, and only then show the user.

## Checklist (every frame)

| Check | What wrong looks like | Usual fix |
|-------|-----------------------|-----------|
| Subject visible | Empty frame, subject cut off, camera inside an object | Move the camera, raise `distance`, check the `target` id |
| Scale | A duck as big as a boat, a tiny chair | Compare `stats` heights from `asset_search`; scale only to fix real errors |
| Grounded | Gap between an object and the ground, objects sunk halfway | `position[1]` = 0 on the ground; a floating object should bob |
| Clipping | Objects intersecting each other or the ground | Spread positions; check paths don't pass through other objects |
| Captions | Covering the subject's face or key detail, unreadable on a bright sky | Move the subject to the upper/lower third; lower `exposure` or turn the HDRI |
| Exposure | Washed out white, or murky and dark | `exposure` 0.8-1.3; rotate the HDRI so light hits the subject |
| Composition | Subject tiny in a big empty frame, horizon tilted, everything centred and flat | Tighter `fov`, foreground object, lower or higher camera |
| Matches the storyboard | Shot shows something else than `onScreen` says | Re-read the shot; fix the camera or objects |
| Look | Default grey materials, no shadows or reflections, plastic look | Better asset; HDRI with contrast; bloom for highlights |

| Overlays | A label or arrow pointing at nothing, covering the captions or the subject's face, two callouts fighting | Fix the `anchor` object or offset; move it away from the caption `placement`; stagger `start`/`end` |
| Physics | Bodies resting inside each other, falling through the floor, flying off screen | Start bodies apart and above the ground; check `fellOut` in the `validate_scene` report; a fixed floor or `ground` |
| Focus | The sharp plane on the wrong thing | `dof.focus` keys follow the narration's subject |

Between frames and across the previews (the craft check):

- Does the motion read (the object moved between two frames of one shot)? Does each cut change the view enough to feel intentional?
- **One focal subject** per shot: can you say what the viewer looks at in each frame? If not, simplify.
- **Constant motion**: if every shot drifts and nothing ever holds still, add a static hold after the key moment.
- **Robotic motion**: linear moves that start and stop dead. Add anticipation, overshoot, `orient`, a squash on landing (see `scene-author`).
- **Shot length variety**: all shots the same length feels mechanical.
- If a draft video exists (`out/draft.mp4`), timing and motion are judged best there; frames only show composition.

## Reporting to the user

For each frame: its time, one line on what it shows, and anything you fixed or could not fix. Then the paths of the final PNGs. Be honest about remaining flaws ("the boat's hull clips the water slightly at 7 s") so the user can decide; never call a frame good that you did not look at.

After the final render, check the MP4 the same way at a few moments if you can, and report its path, duration and any problem you noticed.
