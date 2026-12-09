---
name: short-script
description: Use when writing or revising the narration script of a shortsmith short video (step 1), or when the user asks for a hook, a voice-over or a 30-60 second script.
---

# Short script

The script is exactly what the voice says. Nothing else. It is saved with `save_script`, which returns the word count and an estimate at 150 words per minute.

## Rules

- **Length:** 30-60 seconds, so 75-150 words. Aim for 90-120. If `save_script` estimates under 30 s or over 60 s, revise before showing it.
- **Hook in the first 2 seconds:** the first sentence (about 5 words) must make the viewer stay: a surprising fact, a question, a bold claim, a "you". No greetings, no "In this video".
- **One idea:** one subject, one point. Cut every sentence that does not serve it.
- **Ending:** a payoff (the answer the hook promised) or a loop (the last line leads back into the first, so a rewatch feels seamless).
- **Spoken, not written:** short sentences, everyday words, active voice. Read it aloud in your head; if you stumble, rewrite.
- **Narration only:** no stage directions, no "[music]", no speaker labels, no headings, no markdown, no emoji, no hashtags.
- **Write numbers and symbols as spoken:** "three hundred metres", "twenty twenty-six", "fifty percent", "C O two" or "carbon dioxide". The voice reads exactly what you write.
- **Visual:** every sentence should suggest something the viewer can see in 3D (an object, a place, a motion). Abstract talk makes for empty frames later.

## Steps

1. Ask the user for the topic, audience and tone if they did not say. One question, not a form.
2. Write the script. Save it with `save_script`.
3. Show the user the full text, the word count and `estimatedSec`, and one line on the hook and the ending you chose.
4. Follow the checkpoint protocol of the `make-short` skill: the script is a form step, so right after showing it call `approve_step` with step "script" (no extra "approve?" in chat; the form asks). If the user declines or asks for changes, revise, save again and repeat.

Saving a changed script after it was approved makes the narration and every later step stale; tell the user that before saving such a change.

## Example (about 45 s)

> A rubber duck can cross an ocean. In nineteen ninety-two, a cargo ship lost twenty-eight thousand bath toys in a Pacific storm. Ducks, beavers, turtles and frogs spilled into the sea. Some washed up in Alaska ten months later. Others drifted into the Arctic, froze into the ice, and crept toward the Atlantic for years. Oceanographers used them to map currents no one had measured. Beachcombers still find them today, faded white by the sun. So next time you see a rubber duck, remember: it might be a sailor.
