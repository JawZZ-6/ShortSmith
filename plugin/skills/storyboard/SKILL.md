---
name: storyboard
description: Use when splitting an approved shortsmith narration into shots (step 3), planning cuts, camera moves or which objects appear on screen, or revising storyboard.json.
---

# Storyboard

The storyboard turns the narration into shots. It decides the cuts, what the viewer sees, the camera move, and which assets the scene needs. It is saved with `save_storyboard` and needs the narration approved.

## Read the timings first

Call `project_file` with file `audio/words.json`. It holds `words: [{ text, start, end }]` in seconds. Also read `script.md` if you need the full text. The narration's duration is the end of the last word plus a short tail.

## Rules

- **Cut on word boundaries:** each shot's `from` and `to` are the start of a word or the end of the previous one. Put cuts at sentence or clause ends, never in the middle of a phrase.
- **Shots tile the video:** the first shot starts at 0, each next shot starts where the previous ended (no gaps, no overlaps), and the last shot ends after the last word ends and within about 1 s of the narration's end.
- **2-6 seconds per shot, varied.** Mix shot lengths: a quick 2 s hook, a 5 s hold, a 3 s reaction. Equal-length shots feel mechanical. The hook shot (first 2 s) should be striking: a close-up or a fast move.
- **Every shot lists its assets** by plain names ("duck", "ocean", "cargo ship", "sky"). Use the same name for the same thing in every shot. These names become the asset plan. Include the sky or environment as an asset (for example "sunset sky").
- **What is on screen** (`onScreen`): one concrete sentence a 3D artist could build: subject, setting, framing ("close-up of a yellow rubber duck bobbing on dark waves").
- **Every shot has a world.** The setting in `onScreen` is a place, never "on black" or "empty background": a sky, a studio sweep, a workbench in a lit room, deep space with stars. Diagrams, cutaways and number shots sit in the same world as the rest of the video, and the last shot ends in it, not in black (scene-author "Worlds").
- **Keep it buildable:** few objects per shot (1-4). Available motion: bob, rotate, move along a path (turning to face its way), scale in with a springy overshoot, fade, wobble, squash on landing; real physics (things that drop, stack, tumble, roll, knock each other over); stylized rigged people who walk, run, jump, wave or idle (more moves can be imported); and on-screen graphics (labels, arrows, counting numbers, highlight circles, short text). No liquids splashing, no text in 3D. Captions are added automatically.
- **Living things need a rig, so flag them now.** For every animal, person or creature in the storyboard, search the library (`asset_search` with the project `id`, so hits say whether they fit the style) and, in a look that allows it, Poly Pizza (`asset_fetch_polypizza` with `animated: true`; searching downloads nothing) for a rigged model with clips. In a photoreal look only realistic rigged models fit (see the assets skill). A person or humanoid alien can always come from the character builder. For an animal with no rigged model in either, say so at this checkpoint ("the monkey needs a rigged model you download, about 5 minutes on Quaternius or Sketchfab; or we make it a robot or a person"), so the user can start the download or change the idea before the asset step. Plan each creature's actions as short moves (idle, walk, punch, dodge, fall), not one long performance.
- **Reuse a set:** shots that share one 3D set (the same objects, different camera) are far cheaper and look more coherent than a new set per shot.

## The style is the brief

The style is set before the storyboard (make-short). Read it first with `project_file` (file `style.json`) and build every shot from it:

- **Sets from `scenery`.** Decide the video's sets (usually 1-3) before the shots, each with its sky and light (`scenery.lighting`, `scenery.sky`: time of day and from which side the light falls), its ground (`scenery.ground`) and its dressing (`scenery.set`). Write the set into every `onScreen`: "close-up of the worn brass sextant on a weathered oak chart table, low sun raking from the left, warm haze behind".
- **Framing from `scenery.framing`** and the style's lens range (`fov`): camera heights, lenses and the kind of moves the look allows. A clean-studio video does not get handheld whips; a realism video does not get impossible spins.
- **Models from `art`.** Name things as they look in this style: in a photoreal look a "Falcon 9 rocket with sooty first stage" (a real object), in a stylized look a "chunky cartoon rocket". Never write an asset name that the look's `art.models` rules out. Plan living things by `art.characters`.
- **`rules`** apply to every shot: check each shot against them before saving.
- `scenery.avoid` lists words that do not belong in the look; `save_storyboard` warns when a shot uses one. Fix the shot instead of explaining it away.

`save_storyboard` returns the style's brief (`style`) with these sections; if it says no style is set, stop and choose the style with the user first.

## Craft rules (what makes it look made by a person, not generated)

- **One focal subject per shot.** Say in `onScreen` what the viewer looks at. Everything else in the shot supports it.
- **A reason for every camera move.** A push-in is emphasis, a pull-out is a reveal, an orbit shows form, a crane shows scale, a follow tracks action. Write the reason in `note` ("push in: the surprising number"). No strong reason → `static` with a slow push, never a frozen camera.
- **Not a slideshow.** At most about one shot in three is `static`, and even those drift slowly. Cuts between two held shots feel like slide changes: move into the cut instead.
- **Hold.** Give big moments a calm hold (`static` with a gentle push, 2-4 s) after them. Avoid every shot rushing: contrast fast and calm.
- **Shot sizes.** Plan a wide, medium or close for each shot in `note`, open with the most striking, and never repeat the same size and move twice in a row.
- **Fill the tall frame.** Describe framings that use the 9:16 height: subjects on a diagonal or 3/4 view, close enough to fill 40-80% of the height, a foreground layer. "A small car in profile in the middle of an empty road" is an empty frame.
- **Transitions** (optional, at most a third of cuts): note "crossfade" for time passing, "dip to black" for a chapter or a huge jump, "whip" for energy, "zoom into" for diving into the subject. The rest are clean cuts on the beat.
- **Real 3D, never a picture of 3D.** Some things are built-in 3D effects that need no asset: galaxies, star fields, flames and thrusters, planets. When a video needs one, write it in `onScreen` and list it in `assets` as "galaxy (built-in)", "starfield (built-in)", "flame (built-in)", "planet (built-in)". Everything else is a model. Never plan a flat picture of a 3D thing.
- **Cut on a narration beat.** Put cuts where a sentence or idea ends, and land key actions (a drop, an impact, a callout) on the word they illustrate.
- **Contrast between shots.** Alternate wide and close, moving and still, so each cut changes something.
- **Callouts carry numbers.** When the narration says a number, a name or a comparison, plan an on-screen label or counter for it in `note` ("counter 0 → 12,000 km").
- **Physics for physical things.** Drops, collisions and tumbles look real only when simulated: say "physics drop" in `note` so the scene author uses physics.

## Camera vocabulary (`camera.type`)

| type | Use it for | note examples |
|------|-----------|---------------|
| static | A calm beat, a reveal held still, text-heavy moments | "low angle, duck centred" |
| orbit | Showing an object from all sides, energy without cuts | "slow half-orbit around the duck" |
| dolly | Pushing in for emphasis, pulling out to reveal context | "push in from wide to close-up" |
| follow | Tracking a moving object | "follow the duck along the current" |
| crane | Rising to reveal scale, descending into a scene | "rise from water level to aerial" |

Write the intent in `note`; the scene author turns it into exact positions.

## Shape

```json
{
  "version": 1,
  "shots": [
    { "id": "s1", "from": 0, "to": 3.2, "narration": "A rubber duck can cross an ocean.",
      "onScreen": "Close-up of a yellow rubber duck bobbing on dark ocean water at sunset",
      "camera": { "type": "dolly", "note": "fast push in to the duck" },
      "assets": ["rubber duck", "ocean", "sunset sky"] }
  ]
}
```

## Machines: time the beats on the mechanism

When a shot shows a kit machine running (an engine's four strokes, the spark), the narration's words should land on the machine's moments. Pick rpm keys for the shot (slow enough to follow: about 20-40 rpm on screen while explaining), call `mechanism_events` with them, and move the keys until the events you talk about ("the spark fires", "the intake valve opens") fall on those words in `audio/words.json`. Note the rpm keys in the shot's description so the scene uses the same ones. When the engine runs slower than real life, note the real speed too (`realRpm`, e.g. 3000 at idle-to-cruise) and plan a line on screen that says so ("1/100 speed"); speed it up to real speed only in a shot with no labels.

## Steps

1. Read `style.json` and `audio/words.json`. Decide the sets from the style's scenery, then draft the shots with the rules, the style and the craft rules above.
2. Save with `save_storyboard`. If it returns errors, fix them and save again; mention warnings (shots under 2 s or over 6 s) to the user only if you keep them on purpose.
3. Show the user a table: shot, time range, narration, on screen, camera, assets. Then list the sets (sky, light, ground) and the distinct assets the video needs, and say in one line how they follow the style.
4. Follow the `make-short` checkpoint protocol: the storyboard is a form step, so right after showing the table call `approve_step` with step "storyboard" (the form asks; no extra question in chat).
