---
name: review
description: Use when looking at shortsmith preview frames, a motion test, a draft or a rendered short before showing them to the user, or when the user says a frame or video looks wrong (wrong scale, clipping, floating objects, empty frames, unreadable captions, too dark, robotic, stiff or unnatural motion, a creature that looks like a toy, hands that miss what they hold, overlays in the way).
---

# Review frames

Look at every preview PNG yourself before the user sees it. Open each file and check it against this list. Fix what you find in `scene.json` (with `save_scene`), render again with `preview_frames`, and only then show the user.

## The quality gate (every video)

The server holds every video to a quality gate. Scene approval and the final render stay locked until both halves pass for the current scene:

1. **Measured checks.** `preview_frames` always renders the gated frames (the middle of every shot, the end of every reveal, the middle of every label or arrow) plus any times you add, and measures each: fill, floating parts, contrast, captions over the subject, black void, and in real machine videos surface detail and detail for distance. `quality.failing` lists each failing check with what to change. Fix every one in `scene.json` (or go back to the assets step for a better model) and preview again. Never show failing frames to the user.
2. **Your scorecard.** Then open and look at every preview file and score it with `review_frames`, honestly, with evidence naming what is on screen. Compare each frame with the reference stills the tool returns. A "no" needs a fix: make it, preview again and score again.

How to score (be the harshest viewer, not the author):

- Answer every question for every frame: `real` (a viewer would believe it is a photo or film of a real object), `reference` (at least as good as the matching reference still), `attached` (every part sits on or in something real, nothing hangs in the air without a reason), `framing` (the subject fills the frame, nothing important under the captions or the app's buttons), `materials` (cast aluminium, machined steel, rubber, with wear) and `story` (the frame shows what the narration says at that moment). `real`, `reference` and `materials` are asked only in real machine videos.
- Evidence names what is on screen ("the carb body is one flat grey with no casting texture"), never "looks good".
- A "no" must say the fix ("swap the hand-built carb for the kit part", "frame shot on the throttle body, fill 0.7"). Then make the fix, `preview_frames` again and score again.
- When in doubt, answer no. A yes you cannot back with evidence is a no.

You get three failing rounds (a failing `review_frames` call is one round; going back to the assets or the storyboard resets the count). After the third, `review_frames` returns `stop: true`: stop fixing, tell the person plainly what you could not fix and why, show them the frames, and suggest what would fix it. Do not present the draft as a result. `gate_status` shows where the gate stands.

Only the person can let a failing scene through. If they say in chat to use it anyway, call `gate_override` with their words verbatim. Never override on your own, to save time, or because the rounds ran out.

## Checklist (every frame)

| Check | What wrong looks like | Usual fix |
|-------|-----------------------|-----------|
| Subject visible | Empty frame, subject cut off, camera inside an object | Move the camera, raise `distance`, check the `target` id |
| Scale | A duck as big as a boat, a tiny chair | Compare `stats` heights from `asset_search`; scale only to fix real errors |
| Grounded | Gap between an object and the ground, objects sunk halfway | `position[1]` = 0 on the ground; a floating object should bob |
| Clipping | Objects intersecting each other or the ground | Spread positions; check paths don't pass through other objects |
| Captions | Covering the subject's face or key detail, unreadable on a bright sky | Move the subject to the upper/lower third; lower `exposure` or turn the HDRI |
| Exposure | Washed out white, or murky and dark | `exposure` 0.8-1.3; rotate the HDRI so light hits the subject |
| Composition | Subject tiny in a big empty frame (`framingWarnings`), horizon tilted, everything centred and flat | Closer camera or tighter `fov`, a diagonal or 3/4 view for long subjects, a foreground object |
| Safe zones | The subject's key part under the app's buttons (right edge, lower half), the title strip (bottom ~18%) or the top menu | Move the subject or the camera (scene-author "Shot craft") |
| World | Any frame with an empty black or flat-colour background behind the subject (diagram shots and the ending included); `preview_frames` `voidFrames` | A world: an HDRI sky, or the style's `backdrop` with a `ground` or `sweep` (scene-author "Worlds"); lift a dark look's horizon and glows |
| Depth | One object on a flat background, nothing near the camera | A foreground layer and a backdrop (sky, far wall, starfield) |
| Flat fakes | A galaxy, star backdrop, planet or any 3D thing that is a picture on a plane | A real model, or the built-in `galaxy` / `starfield` / `planet` effects |
| Scale | A cat as tall as a car, a ship bigger than the city behind it | Forced perspective (near/far) or real sizes |
| Lights and flames | "The engine lights" or "the lamp turns on" but nothing glows | A `thruster` with a throttle ramp, an emissive material or light; bloom 0.4-0.8 |
| Matches the storyboard | Shot shows something else than `onScreen` says | Re-read the shot; fix the camera or objects |
| Look | Default grey materials, no shadows or reflections, plastic look | Better asset; HDRI with contrast; bloom for highlights |
| Hero model | The shot's main subject is a plain low-poly or untextured model while the background is detailed | A richer model for the hero (assets skill "Model rules"); simple models only in the background |
| One style | Photo-real scans next to flat-shaded cartoon models | Swap models so the video keeps one style |
| The style's look | A model that breaks `style.json`'s `art` (a toy-like rocket in realism, a scanned rock in storybook), a sky, ground, light direction, fog or framing that ignores its `scenery`, a frame that breaks one of its `rules` | Back to the assets step for a model in the look; fix the HDRI, rotation, ground, fog or camera to the style |

| Overlays | A label or arrow pointing at nothing, covering the captions or the subject's face, two callouts fighting | Fix the `anchor` object or offset; move it away from the caption `placement`; stagger `start`/`end` |
| Physics | Bodies resting inside each other, falling through the floor, flying off screen | Start bodies apart and above the ground; check `fellOut` in the `validate_scene` report; a fixed floor or `ground` |
| Focus | The sharp plane on the wrong thing | `dof.focus` keys follow the narration's subject |
| Contacts | A hand near a sword, cup or rope it should hold, but the object stays put or floats beside the hand; a carried thing sliding through the palm | Add `attach` to the held object (its `to` the holder, `node` the hand bone) for the time it is held |
| Doing something | The focal subject is in frame but not acting (standing in an idle while the narration describes action) | Give it a clip or motion for that moment; cut to what is happening |

Between frames and across the previews (the craft check):

- Does the motion read (the object moved between two frames of one shot)? Does each cut change the view enough to feel intentional?
- **One focal subject** per shot: can you say what the viewer looks at in each frame? If not, simplify.
- **Constant motion**: if every shot drifts and nothing ever holds still, add a static hold after the key moment.
- **Robotic motion**: linear moves that start and stop dead. Add anticipation, overshoot, `orient`, a squash on landing (see `scene-author`).
- **Shot length variety**: all shots the same length feels mechanical.
- **Slideshow**: many frozen cameras, or held shots cutting into held shots. Give held shots a `push`, cut on movement, and use a transition where a jump needs one (`validate_scene` warns).
- **Pops and text on cuts**: objects appearing in one frame, labels arriving exactly on a cut. Fade or scale them in, and start text 0.15-0.3 s after the cut.
- **Nothing happening**: no shot holds more than about 3 s with no motion, no action and no new information. Cut it shorter or give it something to do.
- If a draft video exists (`out/draft.mp4`), timing and motion are judged best there; frames only show composition.

## Motion checks (motion tests, previews and drafts)

Creatures and people are judged hardest. Check each and say what you see:

- **Dead stops**: a limb or body moves, stops completely, then moves again. Real bodies ease and overlap (the arm settles while the body still turns).
- **Freezes**: a pose held for more than about 1.5 s. The motion test row title shows the longest freeze in a clip; anything over 1.5 s on a living thing fails, except a deliberate held beat.
- **Doll look**: a creature made of rigid parts that rotate as blocks, no bending, no follow-through in tail, ears or hair. Means it was built from code, not rigged: go back to the assets skill's character decision order.
- **Posture**: the species' real stance (a monkey is a crouched quadruped that knuckle-walks and climbs; a cat slinks low; a person stands upright). A monkey standing like a person reads as a costume.
- **Faces**: eyes that stare without blinking, mouths that never move while the narration says they talk, faces too human on an animal. If it is uncanny, keep the face small in frame or turned away.
- **One clip for everything**: the same clip on a loop for a whole fight, or one long clip timed to the narration. Use short clips chained with `animation.then`.

A failing motion test is a reason to change the asset, not to hope the camera hides it. Tell the user plainly what fails and what you propose.

## Machines (kit engines in previews and drafts)

Check these on the frames around each mechanism event (`mechanism_events` gives the times) and fix the scene before showing the user:

- **Valves open in the right stroke**: the intake valve is open while the piston goes down on the intake stroke, both are shut through compression and power, the exhaust opens near the bottom of the power stroke. If a label or caption names a stroke, the valves on screen must match it.
- **Nothing passes through anything**: the valve never meets the piston, the rod never pokes out of a closed crankcase, a cutaway's cut faces are capped (solid red), not hollow. `validate_scene` refuses valve-piston hits; anything else you see is a scene error.
- **Labels sit on the right part**: a label anchored with `"node"` follows that part; check it points at the part the words name, in every frame it is up.
- **Readable speed**: a label or arrow on a moving part only while the crank turns at 120 rpm or less on screen (30-60 reads well). Above that the eye cannot follow it.
- **Slow motion is said**: when the engine runs slower than real, a line on screen says so ("1/100 speed") while it runs.
- **One reveal per idea**: one cutaway, ghost, isolate or highlight at a time, and the camera holds still while a cutaway sweeps in.

## Reporting to the user

For each frame: its time, one line on what it shows, and anything you fixed or could not fix. Then the paths of the final PNGs. Be honest about remaining flaws ("the boat's hull clips the water slightly at 7 s") so the user can decide; never call a frame good that you did not look at.

After the final render, check the MP4 the same way at a few moments if you can, and report its path, duration and any problem you noticed.
