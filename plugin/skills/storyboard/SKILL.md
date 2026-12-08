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
- **2-6 seconds per shot.** The hook shot (first 2 s) should be striking: a close-up or a fast move.
- **Every shot lists its assets** by plain names ("duck", "ocean", "cargo ship", "sky"). Use the same name for the same thing in every shot. These names become the asset plan. Include the sky or environment as an asset (for example "sunset sky").
- **What is on screen** (`onScreen`): one concrete sentence a 3D artist could build: subject, setting, framing ("close-up of a yellow rubber duck bobbing on dark waves").
- **Keep it buildable:** few objects per shot (1-4), mostly static props with simple motion (bob, rotate, move along a path, scale in, fade). No people or animals walking, no liquids splashing, no text in 3D. Captions are added automatically.
- **Reuse a set:** shots that share one 3D set (the same objects, different camera) are far cheaper and look more coherent than a new set per shot.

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

## Steps

1. Read `audio/words.json`. Draft the shots with the rules above.
2. Save with `save_storyboard`. If it returns errors, fix them and save again; mention warnings (shots under 2 s or over 6 s) to the user only if you keep them on purpose.
3. Show the user a table: shot, time range, narration, on screen, camera, assets. Then list the distinct assets the video needs.
4. Follow the `make-short` checkpoint protocol: on an explicit yes call `approve_step` with step "storyboard".
