# Shortsmith Plan 2: Narration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Steps 1-2 of the pipeline. The approved script becomes `audio/narration.wav` + `audio/words.json` through a swappable TTS provider (ElevenLabs for English). Every paid call shows a cost quote and gets the user's approval first, under a per-video budget cap.

**Architecture:** This adds to the Plan 1 MCP server. A `TtsProvider` interface has two implementations: `elevenlabs` (real) and `fake` (offline, for tests and free dry runs). A language→provider/voice map lives in config. Character timings are grouped into words. When a provider returns no usable timings, a local Whisper aligner (transformers.js, in-process) provides them. A cost ledger per project enforces the cap. Paid calls ask the user through the same elicitation path as `approve_step`.

**Tech Stack:** Plan 1 stack, plus `@huggingface/transformers` (Whisper word timestamps, fallback only) and `wavefile` (WAV read/write). Built-in `fetch` is used for ElevenLabs, with no SDK.

**Spec:** `docs/superpowers/specs/2026-12-08-shortsmith-design.md` (§5 steps 1-2, §6.2 Narration, §6.8, §8 cost cap).

**Builds on Plan 1** (branch `feat/render-core`). **Before Task 1, read the Plan 1 code.** Use its real names wherever they differ from the ones assumed here: `loadProject`, `markDraft`, `approveStep`, `assertCanRun`, `projectDir`, the elicitation helper used by `approve_step`, and the input-hash check that `render_video` uses. Plan 1 deviated from its plan in a few places: stale steps must be redone, approvals are race-checked, and the render refuses if `scene.json` changed after approval. Keep all of that behavior.

## Global Constraints

- English only in the MVP: `state.language` must be `en`. The narration code must not hard-code `en` anywhere except the config default.
- Narration format: WAV, mono, 44.1 kHz, 16-bit PCM. ElevenLabs is requested as `pcm_24000`, which works on every tier, and resampled with ffmpeg to 44.1 kHz.
- `words.json` = `{ language: string; provider: string; voice: string; words: { text: string; start: number; end: number }[] }`, with times in seconds and monotonically non-decreasing. Captions (Plan 1) read `words`.
- Secrets: `ELEVENLABS_API_KEY` comes from env only and is never written to disk or logs. A missing key → a clear error naming the variable.
- Cost: ElevenLabs `eleven_multilingual_v2` / v3 / v4 at **$0.08 per 1K characters**, Flash/Turbo $0.04 (elevenlabs.io/pricing/api, checked 2026-12-08). Keep prices in config, not code.
- The budget cap per video defaults to **$5.00** and is configurable via `SHORTSMITH_BUDGET_USD` or the project's `state.budgetUsd`.
- No paid call runs without (a) a quote shown, (b) the user accepting it via elicitation, and (c) the cap not being exceeded by it.
- Approval hashing: approving `narration` hashes `script.md` + `narration.wav` + `words.json`, and the change checks cover all three (the Plan 1 review asked for this).

## Review Focus

1. **The ElevenLabs request fails halfway or returns 401/429/5xx.** Nothing is charged to the ledger, no partial `narration.wav` is left behind, and the error says what happened (bad key, rate limit, outage). One retry with backoff on 429/5xx, and none on 4xx (Task 3).
2. **The user edits `script.md` after the narration was approved.** Narration and later steps become stale. Re-narrating needs a new quote and approval (Tasks 1, 5).
3. **Script text with numbers, symbols or emoji** (`$5`, `3.14`, `50%`, 🦆). Word grouping must still give one caption word per spoken word, never empty words, and emoji are dropped from captions (Task 2).
4. **The narration runs longer than 60 s, or shorter than 30 s.** `narrate` returns a warning with the real duration so the user can trim the script at the checkpoint. It doesn't block (Task 5).
5. **The budget is nearly used up.** A quote that would cross the cap is refused before anything is asked, with the remaining budget in the message (Task 4).

---

### Task 1: Script save + narration hashing

**Files:**
- Create: `src/tools/script.ts`
- Modify: `src/project/state.ts` (hash helper covering multiple files), `src/server.ts` (register tool)
- Test: `test/tools/script.test.ts`

**Interfaces:**
- Produces:
  - MCP tool `save_script({ id, text }) → { file, words: number, estimatedSec: number }`. Writes `script.md`, marks `script` as `draft` with the hash of the text, and estimates duration at 150 wpm.
  - `hashFiles(paths: string[]): Promise<string>` (sha256 over the contents in order; a missing file hashes as empty)
  - `stepInputs(step: Step): string[]`: the project-relative files hashed for each step. `script → ['script.md']`, `narration → ['script.md','audio/narration.wav','audio/words.json']`, and Plan 1's mapping for `scene`.

- [ ] **Step 1: Write failing tests:** `save_script` with 150 words → `estimatedSec` 60. Saving again after approval → `script` becomes `draft`, and an approved `narration` becomes `stale`. Changing `words.json` after the narration is approved → `approve_step('storyboard')` and later tools refuse with a message containing `narration changed`.
- [ ] **Step 2: Run** `npx vitest run test/tools/script.test.ts` → FAIL
- [ ] **Step 3: Implement.** Replace any single-file hash used for approval checks with `hashFiles(stepInputs(step))`.
- [ ] **Step 4: Run** → PASS, and the Plan 1 suite still passes (`npx vitest run`)
- [ ] **Step 5: Commit** `feat: save_script and multi-file step hashing`

### Task 2: Provider interface, fake provider, word grouping

**Files:**
- Create: `src/narration/provider.ts`, `src/narration/fake.ts`, `src/narration/words.ts`, `src/narration/config.ts`
- Test: `test/narration/words.test.ts`, `test/narration/fake.test.ts`

**Interfaces:**
- Produces:
  - `interface TtsProvider { name: string; quote(text: string, voice: string): { chars: number; usd: number }; synthesize(text: string, voice: string): Promise<{ pcm: Buffer; sampleRate: number; chars?: CharTiming[] }> }`
  - `type CharTiming = { char: string; start: number; end: number }`
  - `charsToWords(chars: CharTiming[]): Word[]` (the `Word` type from Plan 1 captions)
  - `getProvider(language: string): { provider: TtsProvider; voice: string }` from config `{ en: { provider: 'elevenlabs', voice: '<default voice id>', model: 'eleven_multilingual_v2' } }`. Env `SHORTSMITH_TTS=fake` forces the fake provider.
  - `fakeProvider`: a sine tone, 0.4 s per word at 24 kHz, with exact char timings and a quote of `usd: 0`

- [ ] **Step 1: Write failing tests** for `charsToWords`:
  - `"Hello, world."` → `[{text:'Hello,'},{text:'world.'}]`, with the start = the first char's start and the end = the last char's end
  - multiple spaces or newlines → no empty words
  - `"It costs $5 (50%) 🦆 today"` → `['It','costs','$5','(50%)','today']` (emoji-only tokens dropped; uses `Intl.Segmenter` grapheme check plus `\p{Extended_Pictographic}`)
  - the output is monotonic even when the input char times jitter backwards (clamp)
  - fake provider: 3 words → 1.2 s of audio and 3 words in the output
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: TTS provider interface, fake provider, word grouping`

### Task 3: ElevenLabs provider

**Files:**
- Create: `src/narration/elevenlabs.ts`
- Test: `test/narration/elevenlabs.test.ts` (mocked `fetch`; plus one `@live` test skipped unless `ELEVENLABS_API_KEY` is set)

**Interfaces:**
- Consumes: `TtsProvider`, `CharTiming` (Task 2)
- Produces: `elevenLabsProvider: TtsProvider`

API facts (elevenlabs.io docs, checked 2026-12-08): `POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}/with-timestamps?output_format=pcm_24000`, header `xi-api-key`, JSON body `{ text, model_id, voice_settings? }`. The response is `{ audio_base64, alignment: { characters[], character_start_times_seconds[], character_end_times_seconds[] } | null, normalized_alignment | null }`. Use `alignment`; fall back to `normalized_alignment`; if both are null, return no `chars`.

- [ ] **Step 1: Write failing tests** (mocked fetch):
  - the request URL, `xi-api-key` header and body match the facts above. The key never appears in thrown messages.
  - a 200 with alignment → PCM buffer decoded from base64, `sampleRate` 24000, `chars` mapped
  - `alignment` null, `normalized_alignment` set → that one is used. Both null → `chars` undefined
  - 401 → error `ElevenLabs rejected the API key (401)`, no retry
  - 429 then 200 → one retry after a backoff, then success. 429 twice → error containing `rate limit`
  - no env key → error containing `ELEVENLABS_API_KEY`
  - `quote('x'.repeat(1000))` → `{chars:1000, usd:0.08}`
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement.** The backoff is injectable so tests don't sleep.
- [ ] **Step 4: Run** → PASS. If a key is present, run the `@live` test once and record the result in `docs/perf.md`.
- [ ] **Step 5: Commit** `feat: ElevenLabs TTS provider`

### Task 4: Cost ledger + quote approval

**Files:**
- Create: `src/cost/ledger.ts`, `src/cost/confirm.ts`
- Test: `test/cost/ledger.test.ts`, `test/cost/confirm.test.ts`

**Interfaces:**
- Consumes: the elicitation helper from Plan 1's `approve_step`
- Produces:
  - `costs.json` per project: `{ budgetUsd: number; entries: { at: string; step: Step; what: string; usd: number }[] }`
  - `remaining(id): Promise<number>`, `record(id, step, what, usd): Promise<void>`
  - `confirmSpend(server, id, step, what, usd): Promise<'ok' | { refused: string }>`. If `usd` exceeds the remaining budget → refused (`Budget left: $X.XX, this needs $Y.YY`) without asking. If `usd === 0` → ok without asking. Otherwise it elicits `<what> will cost about $Y.YY (budget left $X.XX). Go ahead?` with a boolean, and only accept+true → ok.

- [ ] **Step 1: Write failing tests** for each branch above, plus: `record` is only called by callers after success (asserted in Task 5), and the budget comes from `SHORTSMITH_BUDGET_USD` when set.
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: per-video cost ledger and spend confirmation`

### Task 5: `narrate` tool

**Files:**
- Create: `src/narration/narrate.ts`, `src/tools/narration.ts`
- Modify: `src/server.ts`
- Test: `test/tools/narrate.test.ts` (fake provider + a mocked ElevenLabs provider)

**Interfaces:**
- Consumes: Tasks 1-4, Task 6's `alignWords` (optional fallback, injected)
- Produces: MCP tool `narrate({ id, voice? }) → { file: 'audio/narration.wav', words: number, durationSec: number, usd: number, warning?: string }`

Flow: `assertCanRun(state,'narration')` (needs `script` approved) → read `script.md` → `getProvider(state.language)` → `quote` → `confirmSpend` → `synthesize` → ffmpeg resample to 44.1 kHz mono s16 → write `narration.partial.wav`, `words.json` (from `chars`, or else from `alignWords`) → rename both → `record` cost → `markDraft('narration', hashFiles(stepInputs('narration')))`.

- [ ] **Step 1: Write failing tests:**
  - happy path (fake): the files exist; the WAV header says 44100 Hz, mono, 16-bit; `words.json` word count equals the script word count (minus emoji); the status is `draft`
  - script not approved → error containing `script` and `approved`
  - user declines the quote → no files, no ledger entry, status unchanged
  - provider throws mid-call → no `narration.wav`, no `.partial` files, no ledger entry
  - provider returns no `chars` → `alignWords` is used; when it is not available → error containing `no word timings`
  - duration 72 s → `warning` contains `72` and `60`. 20 s → `warning` contains `30`
  - re-narrating after approval → the old narration is replaced and later steps become stale
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: narrate tool with quote, budget and atomic writes`

### Task 6: Whisper alignment fallback

**Files:**
- Create: `src/narration/align.ts`
- Test: `test/narration/align.test.ts` (tagged `@slow`; downloads the model once into `SHORTSMITH_HOME/models/`)

**Interfaces:**
- Produces: `alignWords(wavPath: string, scriptText: string): Promise<Word[]>`. Runs transformers.js `automatic-speech-recognition` with a timestamped Whisper ONNX model (**check the current model id on Hugging Face first**, e.g. an `onnx-community/whisper-base*_timestamped` English model), `return_timestamps: 'word'`. It then maps the recognized words back onto the script's words in order: the script text wins, and recognized times are interpolated for any script words the recognizer missed.

- [ ] **Step 1: Write failing test:** synthesize a fixture with ElevenLabs once (or use a checked-in 5 s CC0 English speech WAV with its transcript) → `alignWords` returns the script's words, each `start` within 0.25 s of the reference timings in the fixture's `words.json`, and the times are monotonic.
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement.** Load the model lazily, only when needed, so normal narration never pays for it.
- [ ] **Step 4: Run** `npx vitest run test/narration/align.test.ts` → PASS
- [ ] **Step 5: Commit** `feat: local Whisper word alignment fallback`

### Task 7: End-to-end narration smoke + docs

**Files:**
- Modify: `scripts/smoke.ts` (new `--narrate` mode), `docs/codex-setup.md` (`ELEVENLABS_API_KEY`, `SHORTSMITH_TTS`, `SHORTSMITH_BUDGET_USD`), `docs/perf.md`

- [ ] **Step 1:** `SHORTSMITH_TTS=fake npx tsx scripts/smoke.ts --narrate`: save a 40-word script, approve it (directly, smoke only), narrate, approve, then reuse the Plan 1 scene with `audio.narration` and `captions.source` pointing at the new files, and render. Expected: an MP4 with captions matching the script words, and an AAC track.
- [ ] **Step 2:** If `ELEVENLABS_API_KEY` is set, run the same with the real provider and check by ear that the captions are in sync. Record the cost from `costs.json` (expected ≈ $0.02 for 40 words).
- [ ] **Step 3: Run the full suite** `npx vitest run` → all pass (with `@live`/`@slow` tests skipped when there's no key or model)
- [ ] **Step 4: Commit** `chore: narration smoke and setup docs`
