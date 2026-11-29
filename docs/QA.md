# Episode QA (`npm run qa -- <id> [--file video.mp4]`)

Runs on `episodes/<id>/build/<id>-final.mp4` (else `-preview.mp4`), needs `decisions.json` + `timings.json`. Writes `build/qa.json`, prints PASS/FAIL per check, exit 0 = all pass, 1 = failing checks, 2 = error. Free, local (ffmpeg only). Thresholds live in `LIMITS` in `scripts/qa/qa.ts`.

| Check | Threshold | Why |
|---|---|---|
| render is current | video mtime >= decisions/timings | a stale render makes every other result meaningless |
| duration | 45 s .. 20 min | below 45 s it is a Short, above 20 min the pipeline was not built for it |
| audio stream | present | |
| loudness (ffmpeg loudnorm, integrated) | -16 .. -12.5 LUFS | mix target -14; YouTube normalises down, not up |
| true peak | <= -1.0 dBTP | codec headroom |
| loudness range | <= 14 LU | no jumps between music and voice |
| longest pause (voice.wav, silencedetect -38 dB, 0.35 s, leading/trailing ignored) | <= 1.5 s | pacing rule from Item 27/31 (avg gap ~0.4 s) |
| pause share | <= 25% of duration | |
| caption coverage | >= 90% of speech seconds inside a phrase window | data check against `buildPhrases` |
| frames at 10/30/50/70/90% (centred on the nearest spoken word) | not blank (std dev >= 4), side margin strips (2% each) edge density <= 12%, caption zone (y 86-99%) edge density >= 2% | catches empty scenes, content cut by the frame edge, missing captions |

Known limit: the frame checks are heuristics (gradient density), not OCR; a transition wipe sampled mid-frame can trip the margin check, re-run or look at the frame. Silent (`--engine silent`) episodes have no speech, so pause and caption checks are not meaningful.

## Meaning first: one-sentence + mute test (`npm run qa:meaning -- <id> [--sentence-only|--mute-only] [--force]`)

Render gate: `render --final` (and the render step of `make3d`) refuses when `sentence.json` says `ok: false` for the current script hash; `--force` overrides. No verdict or a stale one does not block.

Also run at the end of `npm run qa` (`--no-meaning` skips). Both checks skip (SKIP, never FAIL) without an LLM, Ollama, a vision model or a render, so CI stays green. Code: `src/draft/meaning.ts` (prompts + parsers, tested in `meaning.test.ts`), `scripts/qa/meaning.ts` (frames, caching, CLI).

| Check | Pass | How |
|---|---|---|
| one-sentence takeaway | the judge LLM (Groq `STAGE_MODELS.judge`, else local) states the takeaway in ONE sentence (<= 25 words) that answers the hook question, and every line serves it | fail = **rewrite the script** before rendering. Cached in `episodes/<id>/sentence.json`, keyed by a hash of the narration (an edited line re-runs it). The draft step (`npm run draft`) runs it last and prints `DRAFT_WARN REWRITE SCRIPT (one-sentence check)` |
| mute test | >= 7/10 | 3 frames per beat (15/50/85%) from the beat's CLEAN clip (`stock.json` file, e.g. `assets/stock-cache/blender-<id>-NN.mp4`: no captions, no audio; the render only for beats without a clip). `qwen3-vl:8b-instruct` (via `withOllamaLock`, keep_alive 30s) describes each shot from the frames alone; the judge LLM writes the story the pictures tell and scores it against the script. Fail lists the script lines whose action is not visible. Writes `build/mute.json` (shots, story, score); re-runs when a clip/render or the script is newer |

Cost: ~6 min for 12 beats on the M1 Pro (vision ~30 s/beat), one Groq call per check. Baseline 2026-11-29: bl-rivet one-sentence PASS, mute 4/10 (vibration, heat, re-use of the nail and countersinking not visible).

## 3D scriptwriter (`npm run script3d -- "<topic>" --id <id> [--model <groq id>]`, `src/draft/script3d.ts`)

Step by step instead of one shot: question + one-sentence answer, Wikipedia facts (F-ids, URLs), problem/fix outline with a reason per step, lines with `see`, then local checks (9-15 lines, 85-140 words, numbers only from the cited fact, no on-screen text in `see`) + judge (true / follows / visible per line) + one-sentence; up to 3 rewrite rounds. Bake-off 2026-11-30 (3 topics, judge gpt-oss-120b): **gpt-oss-120b** writes full-length chains (11-12 lines, 106-119 words, all one-sentence PASS: s3-trainwheel, s3-damper, s3-tread), still with occasional padding lines; **qwen3.8-27b** has the punchier voice closest to the hand-written bl-* scripts but stops at 9 lines / ~80 words and ignores the length feedback, and stretches facts more. Known gap: the judge misses subtle physics errors not covered by a fact (both 120b train-wheel drafts said the tread radius grows "outward"; it grows toward the flange): a human still reads every script.

## E2E smoke test (`npm run e2e -- ["topic"] [--keep] [--strict] [--engine auto]`)

`scripts/e2e.ts` runs a fresh topic through draft, voice, direct, preview render, QA and subtitle export (via the same stage runner as `npm run batch`) and exits 1 if a stage fails, an output (`-preview.mp4`, `.srt`, `.vtt`, `qa.json`) is missing or empty. QA findings are printed as warnings; `--strict` makes them fail the run. The temporary episode is deleted on success (`--keep` keeps it, a failed run is always kept for inspection). It needs the local LLM (Ollama) and takes about 2 minutes on the 8-core Mac (draft 65 s, voice 14 s, preview 29 s).

## Golden frames (`npm run qa:golden`)
One 480x270 still per scene type (title, talk, talk with quote, big_number, chart, compare, list, timeline, before_after) from a pinned fixture (`scripts/qa/golden/episode.json`, silent voice, pinned accent/background), compared by SSIM with `scripts/qa/golden/*.jpg` (threshold 0.985; an accent change scores 0.93 to 0.98, an identical render 1.0000). Exit 1 and `FAIL-*.jpg` (git-ignored) on a visible change. After an intended visual change run `npm run qa:golden -- --update` and commit the new references (about 160 KB in total). Not part of `npm test` (about 40 s, needs Chromium).
