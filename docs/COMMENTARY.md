# Commentary format (refs B/D: real footage + narrator)

`npm run commentary -- "<topic>" --id cm-<name> [--query "<youtube search>"] [--force]`

One Creative Commons YouTube video, cut into chunks, narrated. Free: YouTube Data API (free key), local qwen3-vl, Groq free tier, Kokoro.

## Measured refs (2026-11-30, ffmpeg scene > 0.3, whisper base.en)
| | B pst5rTwkLkQ "zero-waste farm" | D uhR6uoHBttM "Norwegian grass roofs" |
|---|---|---|
| length / words / pace | 34.3 s / 126 / 220 wpm | 24.3 s / 72 / 178 wpm |
| cuts | 26 (median shot ~1.2 s) | 6 (7 shots, ~3.5 s) |
| caption | ONE word, bold condensed white uppercase, black outline, ~78% | same, ~70% |
| credit | none visible | "Source: @handle" small, top-left |
| narration vs footage | third person, says exactly what the shot shows ("He just dug a simple trench, lined it" over the lining) then why it is clever | question hook over the subject, then facts over drone/ground shots of it |

Both: 1080x1920 source (vertical), no on-screen graphics besides caption and credit.

## Pipeline (src/commentary, src/draft/commentary.ts)
1. **Source** (`source.ts`): `search.list videoLicense=creativeCommon` (100 units) + `videos.list` (1 unit), cached 30 days in `data/commentary-search.json`. Keeps `status.license === creativeCommon` (YouTube's only CC licence = CC BY 3.0), flat (no 360/VR), 20 s - 15 min. Rank: views (log) + raw-footage words (time lapse, in action, tour...) - narrated-explainer words (#shorts, explained, why...) - search position.
2. **Download**: the video page's licence is checked again with `yt-dlp -J` (must say Creative Commons) before anything is downloaded; video only, first 8 min, into its own dir `assets/stock-cache/commentary/<videoId>/` (git-ignored, untrusted, never executed).
3. **Shot list** (`shots.ts`): ffmpeg cuts (scene > 0.3), flashes < 1 s merged, long takes split into ~3.5 s pieces, max 36; qwen3-vl describes each from 2 frames: `desc`, subject centre `x` (for the 9:16 crop), burned-in `text`, `quality` 0-10. `episodes/<id>/shotlist.json`, resumable. A source with < 8 usable shots (no text, quality >= 4) is skipped for the next candidate (top 3).
4. **Script** (`src/draft/commentary.ts`): Wikipedia facts (script3d's `researchFacts` + `moreFacts`), lines anchored to 1-3 shots each. Gates per round (max 3, the best draft is fixed): script3d `localErrors` (9-15 lines, hook question, 90-140 words, numbers from the cited fact), `quoteErrors` (verbatim quotes), `claimErrors` (names), `shotErrors` (shots exist, usable, used once, footage >= half the spoken time), one-sentence takeaway, and the **mute test at script time**: the anchored shots' vision descriptions vs the lines (`muteJudge`, >= 7).
5. **Voice**: normal `tts` (Kokoro am_fenrir, Short pace x1.2), `direct --final`.
6. **Clips** (`cli.ts cutClips`): per beat, its shots play dur/k each from their start, cropped 9:16 around `x`, 1080x1920 30 fps, no audio -> `assets/stock-cache/cm-<id>-NN.mp4`; `stock.json` records provider `youtube-cc` with channel, licence, URL.
7. **Render**: `cm-` clips take the own-clip path (`is3d` in FullBleedScene: full frame, hard cuts, nothing drawn over) plus "Source: <channel>" top-left like ref D. Captions `word` (refs B/D). The publish pack's description lists the stock.json credit line (CC BY attribution: title, channel, licence, URL).
8. **QA**: `qa.ts` measures cuts on the render (ffmpeg scene > 0.3, like the refs): `cut rhythm (commentary)` median shot <= 2.5 s; frame zoom check skipped (source camera only).

## First episode: cm-canallock (2026-11-30)
Source: "English canal narrowboat going through a lock in Oxford." by Myles Zhang (CC BY, 120 s, has a 3D-model inset bottom-right: `source.json cropX 0.43` keeps it out). The first pick (a 9.5 min night vlog) was static and slow to describe, hence the short-clip preference. Shot list: 34 pieces, ~20-40 s each on qwen3-vl while Blender rendered (its `quality` is always 7 and `text` missed the map/title cards: not trustworthy yet).
Script: Groq's day quota was spent, the local fallback (qwen2.5:7b) wrote disjointed scripts twice (one-sentence FAIL, mute 4), so the 12 lines were written by hand against the frames and passed `--check` (0 issues, one-sentence PASS; mute 5-7 from the local judge, which scores near-identical scripts 4 to 7).
Render: 29.5 s, 202 wpm, -14.4 LUFS, 15 cuts / median shot 1.6 s, QA 19/21 pass: `script score` 47 (the generic heuristic wanted numbers/"you" in most lines; fixed: 3d/commentary scripts now get `scoreVisualScript`, cm-canallock 96), mute test skipped (Groq quota).

## Open
- Run the LLM writer on Groq (tomorrow's quota) and compare with the hand script; QA mute test on Groq.
- Vision `quality`/`text` flags are weak: add a cheap static-overlay / OCR-free text check, or ask for one score per frame.
- Studio: done 2026-11-30. New video -> "Commentary 9:16" runs `npm run commentary -- "<topic>" --id cm-<slug> --script-only` (source -> shot list -> script, DRAFT_PROGRESS lines), then the queue runs voice -> direct -> `clips` (`src/pipeline/cli.ts clips` = `clipsStep`) -> preview; "Make final" adds clips -> final -> qa (`withFormatStages`). Script step: line editor (say / see / quote / shots, local checks from `src/commentary/lineChecks.ts`; `--check` still needed for quotes vs the article and mute). Not yet run end to end from the Studio on a real topic (Groq quota).

## Rules
- Only YouTube CC BY sources; credit on screen and in the description. Never a standard-licence video, never another platform's repost.
- The source audio is never used.
