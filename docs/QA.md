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

Cost: ~6 min for 12 beats on the M1 Pro (vision ~30 s/beat), one Groq call for the one-sentence check, three for the mute judge: its score is the median of 3 runs on ONE pinned model (`GROQ_MODEL` = judge, `LLM_FALLBACK=0` during the call; a 429 waits 30/60/90 s and retries instead of switching to another model or local Ollama, which had scored the same shots 7 standalone and 3 inside QA). `mute.json` records `model` and `scores`. The rendered-frame camera-zoom check is skipped on 3D episodes (the Blender camera is the only camera; its marker colours matched deep-blue sky). Baseline 2026-11-29: bl-rivet one-sentence PASS, mute 4/10 (vibration, heat, re-use of the nail and countersinking not visible).

## 3D scriptwriter (`npm run script3d -- "<topic>" --id <id> [--model <groq id>]`, `src/draft/script3d.ts`)

Step by step instead of one shot: question + one-sentence answer, Wikipedia facts (F-ids, URLs), problem/fix outline with a reason per step, lines with `see`, then local checks (9-15 lines, 85-140 words, numbers only from the cited fact, no on-screen text in `see`) + judge (true / follows / visible per line) + one-sentence; up to 3 rewrite rounds. Bake-off 2026-11-30 (3 topics, judge gpt-oss-120b): **gpt-oss-120b** writes full-length chains (11-12 lines, 106-119 words, all one-sentence PASS: s3-trainwheel, s3-damper, s3-tread), still with occasional padding lines; **qwen3.8-27b** has the punchier voice closest to the hand-written bl-* scripts but stops at 9 lines / ~80 words and ignores the length feedback, and stretches facts more. Known gap: the judge misses subtle physics errors not covered by a fact (both 120b train-wheel drafts said the tread radius grows "outward"; it grows toward the flange): a human still reads every script.

Truth + punch layer (2026-11-30):
- **Exact quotes**: every line between the hook and the payoff carries a `quote` that must be found word for word (case/punctuation ignored) in the fetched Wikipedia extract and share a content word with the line; max 4 unquoted staging lines. Facts are shown to the writer as the verbatim article sentence (`Fact.quote`, `sourceSentence`), not the model's paraphrase.
- **Direction rule** (deterministic): a direction/size/side word in a line (bigger/wider/increasing, smaller/narrower, outer/outward/away, inner/toward/closer) must be backed by the same kind of word in its quote, also for unquoted lines. Why not a model: asked blind "where is a train wheel's tread widest?", gpt-oss-120b, gpt-oss-20b and qwen3.8-27b each answered wrong 3 times in 4. The old reversed line ("increasing radius outward", quote "...is conical") is the regression test in `script3d.test.ts`.
- **Adversarial check** (`STAGE_MODELS.adversary`, Groq `qwen/qwen3.8-27b`, `ADVERSARY_MODEL` overrides): "what is physically wrong or reversed here?" with claim/real/wrong per line; any flag is a rewrite even where the judge passed. Weak on its own (missed the cone 4 of 5 runs, sometimes flags correct lines), so it is one more signal, never the only one. `npm run script3d -- --check <id>` runs it on an existing script.
- **Punch**: one real event/record/name found in the article sentences (quote verified verbatim, then a second model must confirm the event was caused by the problem the mechanism solves: the writer had blamed the Eschede crash, a cracked wheel tyre, on wheel coning) + 3 hooks (curiosity gap, visual-first, callout; max 12 words, a question); the event becomes a citable fact.
- Result 2026-11-30 (episodes/s3-*/draft-v2.*): no reversed physics and every middle line sourced, but 9-11 lines / 75-80 words (below the 90-word floor: the quote rule makes the writer cautious), hooks still weak, Eschede correctly dropped as a punch, and s3-damper v2 put a "swinging ball" in the Hancock Tower (it has sliding blocks): hooks and staging lines are exempt from quotes and no free model caught it. The hand-checked s3-* scripts stay; a human still reads every script.
- **Filler ban**: `fillerHits` = `slopHits` + a textbook list (ensures, simultaneously, lateral, in order to, reduces wear...); a quoted line that repeats its quote's words is "reading the article aloud". Hook max 12 words.

Length + named-claim layer (2026-11-30, `expand`, `claimErrors`, `moreFacts`):
- **Expand step** (deterministic): when a draft is under 90 words or 11 lines, `expandPlan` computes N = max(ceil((94 - words) / 9), 11 - lines) (cap 5) and spreads the slots evenly between the hook and the payoff; the writer gets exactly N slots ("right after line k, before line k+1"), each new line must cite a fact with a verbatim quote not used yet and pass the per-line + quote checks, and must not bring in a new name (a tangent). Old lines are never touched (the causal steps survive); up to 3 tries per round. Draft length is weighted like an unsourced claim when the best round is picked.
- **Extra facts**: the fact step keeps only 2-6 facts, too few quotes for 11 quoted lines, so up to 14 on-topic article sentences (>= 2 topic words) are added verbatim as citable facts.
- **Named claims**: hook, payoff and staging (unquoted) lines may name a building/vehicle/person only together with a word that a source sentence mentioning that name also has (`names()` finds proper names; a sentence's first word only when possessive). Regression: "Why does Boston's Hancock Tower have a giant swinging ball?" is caught (the only Hancock sentence is about a tuned mass damper added after completion); "Taipei 101 ... giant steel ball" and generic "tall towers hide a giant ball" pass. Punch hooks that fail it are dropped before the writer sees them. Numbers in these lines were already blocked (fact "-" allows no number).
- Result 2026-11-30 (s3-damper-v3): 11 lines / 93 words, one-sentence PASS, no Hancock-style hook, but the extra lines are textbook ("springs and dashpots hold the auxiliary mass") and one tangent (Citigroup Center) came from the writer: length is now reliable, voice is not. The hand-checked s3-damper (113 words) stays; v3 kept as `episodes/s3-damper/draft-v3.*`. s3-trainwheel v3 could not be judged: Groq answered 400 `json_validate_failed` (gpt-oss reasoning ran out of the 4096-token budget on the long JSON; `llm.ts` now retries once without JSON mode at 8192 tokens), then the free day quota ran out and the local Ollama fallback wrote 4-line scripts. script3d now refuses (exit 1, nothing written) when the best draft has under 9 lines. Re-run s3-trainwheel when the Groq quota resets.

## YouTube topic signal (`npm run topics:yt -- [--channel how-it-works] [--top 15] [--refresh]`)

Read-only YouTube Data API (free `YOUTUBE_API_KEY`): 5 searches (`videoDuration=short`, `order=viewCount`, last 2 years; 100 quota units each) + videos/channels stats, cached a week in `data/yt-topics-cache.json`. Score = views / max(subscribers, 1000) for "why/how" titles with 100k+ views; one LLM call turns the outliers into 3D-renderable "Why/How" object questions (no weapons, people, money...), duplicates of any episode title/hook question are dropped, rank = log10(1 + ratio) x renderability. Output: `channels/how-it-works/ideas.json` (Idea format, `whyInteresting` names the source Short).

## Commentary format (`npm run commentary -- "<topic>" --id cm-<name>`, docs/COMMENTARY.md)

Gates on the script: script3d's local/quote/claim checks (max 6 unquoted lines that only describe the footage), `shotErrors` (1-3 existing, usable shots per line, each shot once, footage >= half the spoken time), one-sentence, and the mute test at script time (the anchored shots' vision descriptions vs the lines). `npm run commentary -- --check <id>` runs them on a hand-edited script (mute median of 3). Render QA: `cut rhythm (commentary)` = median shot between ffmpeg cuts (scene > 0.3) on the render, <= 2.5 s; the frame zoom check is skipped (source camera only).

## E2E smoke test (`npm run e2e -- ["topic"] [--keep] [--strict] [--engine auto]`)

`scripts/e2e.ts` runs a fresh topic through draft, voice, direct, preview render, QA and subtitle export (via the same stage runner as `npm run batch`) and exits 1 if a stage fails, an output (`-preview.mp4`, `.srt`, `.vtt`, `qa.json`) is missing or empty. QA findings are printed as warnings; `--strict` makes them fail the run. The temporary episode is deleted on success (`--keep` keeps it, a failed run is always kept for inspection). It needs the local LLM (Ollama) and takes about 2 minutes on the 8-core Mac (draft 65 s, voice 14 s, preview 29 s).

## Golden frames (`npm run qa:golden`)
One 480x270 still per scene type (title, talk, talk with quote, big_number, chart, compare, list, timeline, before_after) from a pinned fixture (`scripts/qa/golden/episode.json`, silent voice, pinned accent/background), compared by SSIM with `scripts/qa/golden/*.jpg` (threshold 0.985; an accent change scores 0.93 to 0.98, an identical render 1.0000). Exit 1 and `FAIL-*.jpg` (git-ignored) on a visible change. After an intended visual change run `npm run qa:golden -- --update` and commit the new references (about 160 KB in total). Not part of `npm test` (about 40 s, needs Chromium).
