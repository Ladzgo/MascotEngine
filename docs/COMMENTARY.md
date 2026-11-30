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
1. **Source** (`source.ts`): `search.list videoLicense=creativeCommon` (100 units) + `videos.list` + `channels.list` (1 unit each), cached 30 days in `data/commentary-search.json`. Keeps `status.license === creativeCommon` (YouTube's only CC licence = CC BY 3.0), flat (no 360/VR), 20 s - 15 min. Rank: views (log) + **outlier** (views/subscribers, log, -0.5..+1) + raw-footage words (time lapse, in action...) + striking words (molten, giant, machine, pour, drone...) - narrated/talking words (#shorts, explained, podcast, interview...) - long - search position.
   **Discovery** (`discoverSources`, the default without `--query`): an LLM (Groq `STAGE_MODELS.check`) turns the topic into 6 varied raw-footage searches (in action, most extreme, rare/old-school, close-up/slow-mo, surprising place, the machine), all CC results are pooled (~700 quota units of 10 000/day), hard rejects (`rejectReason`: talking head/slideshow/compilation/reaction titles, SD), then one call scores each title 0-10 "would a scroller stop for this?" with the topic in the prompt: < 3 (off topic, games, LEGO, CGI, talking heads) is dropped, the rest add (stop - 5) x 0.6. Without the topic + drop, a 67M-view Chaplin clip topped "building movers". Before vision, `tooStatic` samples motion at 4 points (median YDIF < 6 = tripod/slideshow: next candidate).
2. **Download**: the video page's licence is checked again with `yt-dlp -J` (must say Creative Commons) before anything is downloaded; video only, first 8 min, into its own dir `assets/stock-cache/commentary/<videoId>/` (git-ignored, untrusted, never executed).
3. **Shot list** (`shots.ts`): ffmpeg cuts (scene > 0.3), flashes < 1 s merged, long takes split into ~3.5 s pieces, max 36; qwen3-vl describes each from 2 frames: `desc`, subject centre `x` (for the 9:16 crop), burned-in `text`, `quality` 0-10, plus a deterministic `motion` (mean ffmpeg YDIF at 6 fps, 160 px: static wide ~5, a pour ~25-35; qwen3-vl's `quality` was 7 on every shot of two videos and `x` always 0.5). `episodes/<id>/shotlist.json`, resumable (old lists get `motion` back-filled). A source with < 8 usable shots (no text, quality >= 4) is skipped for the next candidate (top 3).
4. **Script** (`src/draft/commentary.ts`): Wikipedia facts (script3d's `researchFacts` + `moreFacts`), lines anchored to 1-3 shots each. Gates per round (max 3, the best draft is fixed): script3d `localErrors` (9-15 lines, hook question, 90-140 words, numbers from the cited fact), `quoteErrors` (verbatim quotes), `claimErrors` (names), `shotErrors` (shots exist, usable, used once, footage >= half the spoken time), one-sentence takeaway, and the **mute test at script time**: the anchored shots' vision descriptions vs the lines (`muteJudge`, >= 7). Prompt (2026-11-30): story arc hook -> setup -> escalation -> twist/payoff -> answer, each line following from the last; line 1 on the most striking shot (from anywhere, motion shown to the writer), then shots in source order (`shotErrors`: max one step back), 2 shots a line, a twist line from a fact, friend-pointing-at-the-screen voice, no definition lines, never invent how it works; 3 hook variants (curiosity / callout / visual-first, all questions) -> `lines.json hooks`, shown as buttons under line 1 in the Studio lines editor.
5. **Voice**: normal `tts` (Kokoro am_fenrir, Short pace x1.2), `direct --final`.
6. **Clips** (`cli.ts cutClips`): per beat, its shots play dur/k each; a share longer than `style.cutSec` (1.2, ref B) is split into jump cuts (`segmentsFor`), each placed on the busiest window of the shot (`bestStarts` on a 6 fps YDIF profile: cut on motion, no dead frames), alternating wide and a 1.25x punch-in (`crop916` zoom); cropped 9:16 around `x`, 1080x1920 30 fps, no audio -> `assets/stock-cache/cm-<id>-NN.mp4`; `stock.json` records provider `youtube-cc` with channel, licence, URL.
7. **Render**: `cm-` clips take the own-clip path (`is3d` in FullBleedScene: full frame, hard cuts, nothing drawn over) plus "Source: <channel>" top-left like ref D. Captions `word` (refs B/D). The publish pack's description lists the stock.json credit line (CC BY attribution: title, channel, licence, URL).
8. **QA**: `qa.ts` measures cuts on the render (ffmpeg scene > 0.3, like the refs): `cut rhythm (commentary)` median shot <= 2.5 s; frame zoom check skipped (source camera only).

## First episode: cm-canallock (2026-11-30)
Source: "English canal narrowboat going through a lock in Oxford." by Myles Zhang (CC BY, 120 s, has a 3D-model inset bottom-right: `source.json cropX 0.43` keeps it out). The first pick (a 9.5 min night vlog) was static and slow to describe, hence the short-clip preference. Shot list: 34 pieces, ~20-40 s each on qwen3-vl while Blender rendered (its `quality` is always 7 and `text` missed the map/title cards: not trustworthy yet).
Script: Groq's day quota was spent, the local fallback (qwen2.5:7b) wrote disjointed scripts twice (one-sentence FAIL, mute 4), so the 12 lines were written by hand against the frames and passed `--check` (0 issues, one-sentence PASS; mute 5-7 from the local judge, which scores near-identical scripts 4 to 7).
Render: 29.5 s, 202 wpm, -14.4 LUFS, 15 cuts / median shot 1.6 s, QA 19/21 pass: `script score` 47 (the generic heuristic wanted numbers/"you" in most lines; fixed: 3d/commentary scripts now get `scoreVisualScript`, cm-canallock 96), mute test skipped (Groq quota).

## LLM writer vs hand script (cm-canallock shots, Groq gpt-oss-120b, 2026-11-30)
- Old prompt: 9 lines, score 100 by `scoreVisualScript` (the heuristic cannot see truth), but wrong physics ("water pressure pushes the chamber upward", "opening the LOWER gate lets water rush in"), a caisson-lock tangent, a definition line, shots out of order; one-sentence FAIL.
- New prompt (story arc, source order, spoken voice): mute 8, one-sentence PASS, punchy lines ("Watch them push the heavy gate open.") but 78 words and a false twist ("The lock wastes no water during the lift"). The hand-written script stays better: free models still invent a twist when the facts lack one. A human reads every script; `--check` catches length/quotes/order, not a false unquoted claim.
- cm-sandcasting: Groq's day quota ran out mid-run, the local fallback wrote 3-line scripts (refused), so the script was hand-written against the frames.

## Second episode: cm-sandcasting (2026-11-30)
Source: "Pouring Molten Aluminum into a 3D Printed Sand Casting Mold" by RamG360 (CC BY, 313 s, 57k views), found by the literal query "molten metal casting". Shot list: 36 pieces, ~2.5 min each on qwen3-vl while Blender rendered (GPU shared): 90 min. Script: hook on the tilted-crucible pour (S28, motion 31), setup, glowing crucible, twist "this sand mold was 3D-printed", pour, "only has to survive 650 degrees", the shiny parts, answer. `--check`: 0 issues, one-sentence PASS, mute 7 (local fallback judge). Made **from the Studio queue** (test server 4188): voice -> direct -> clips -> final -> qa all automatic. Render `episodes/cm-sandcasting/build/cm-sandcasting-final.mp4`: 36.4 s, 191 wpm, -14.3 LUFS, TP -1.9, 21 cuts / median shot 1.45 s (cm-canallock 1.6 s, ref B ~1.0-1.2 s), pre-roll 0.18 s (ref B 0.18 s), QA 21/21 (script score 98).

## Open
- Median shot 1.45 s vs ref B ~1.1 s: cutSec 1.0, or more shots per line.
- Vision `text` flag and `x` (always 0.5) are weak: subject centre from the motion/saliency of the frame would be cheap.
- Reupload channels ("The Invention Lab", "Amazing Tech Inventions") mark other people's footage CC: the licence is then not theirs to give. Prefer original makers; a channel blocklist / "original footage?" LLM check is the next step.
- Vision is the bottleneck while Blender renders (2.5 min a shot): describe only the top ~20 motion pieces.
- Studio: done 2026-11-30. New video -> "Commentary 9:16" runs `npm run commentary -- "<topic>" --id cm-<slug> --script-only` (source -> shot list -> script, DRAFT_PROGRESS lines), then the queue runs voice -> direct -> `clips` (`src/pipeline/cli.ts clips` = `clipsStep`) -> preview; "Make final" adds clips -> final -> qa (`withFormatStages`). Script step: line editor (say / see / quote / shots, local checks from `src/commentary/lineChecks.ts`; `--check` still needed for quotes vs the article and mute). Queue part run end to end on cm-sandcasting (2026-11-30); the Studio draft step itself not yet on a real topic.

## Rules
- Only YouTube CC BY sources; credit on screen and in the description. Never a standard-licence video, never another platform's repost.
- The source audio is never used.
