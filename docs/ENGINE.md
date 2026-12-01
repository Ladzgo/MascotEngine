# Engine v2 – one pipeline, hard gates, only forward (2026-11-30)

## Why
cg-flight came out as chaos while the morning bl-window was good. Causes found in code:
- each format had its own path (make3d, commentary cli, backfire, draft, Studio stages); rules added to one path (one world) were skipped by another (comedy);
- checks were advice, not gates: lint notes shipped, a stale spec was re-rendered, blank/text-card beats reached the final cut, nobody looked before the render;
- agents re-ran old artefacts with new code and called it progress.

## Rules of v2
1. **One run model for every format.** `npm run make -- <id>` = the same stages for every track:
   `script → voice → storyboard (a still per beat, human approval) → visuals (track: blender | clips | stock) → assemble (direct + render) → qa`.
   A track only supplies its `visuals` step and its gate. make3d / commentary / backfire become thin aliases.
2. **Every stage ends in a gate.** The gate writes `build/gates.json` `{stage: {ok, at, inputsHash, problems[]}}`.
   The next stage refuses to start when the previous gate failed or its inputs changed since (stale). No "with notes" pass.
   `--force` exists but is recorded in gates.json and shown in the Studio as forced.
3. **Gates (first version):**
   - script: one-sentence verdict + slop/unsourced-number checks (exist in src/draft).
   - voice: timings exist, every scene voiced, total length 20-60 s.
   - visuals: every beat clip exists, covers its beat, is not blank/flat (signalstats), not a still frame, and (3d) the plan passes lintPlan (one world, hero, variety).
   - assemble/qa: the existing qa.ts (mute test, pace, variety) must pass.
4. **Only forward.** A change counts as progress only if a gate or the QA score shows it. Old renders are never re-cut with new code without passing today's gates.
5. **Studio = the same engine.** The Queue/Make video run the same stages, show each gate (ok / failed / forced) and the problems.

## How it runs (src/engine)
`npm run make -- <id> [--topic "<text>"] [--engine <tts>] [--from script|voice|storyboard|visuals|assemble|qa] [--plan] [--force]`
(`npm run make3d` = the same run for 3d episodes; old `--from` names map: draft=script, tts/direct=voice, blender=visuals, render=assemble.)

| stage | runs | gate (src/engine/checks.ts) |
|---|---|---|
| script | drafter when episode.json is missing (track), `scripts/qa/meaning.ts --sentence-only` | verdict for this exact script (hash) passed; no stock phrases; every line with a number has a source (lines.json source/quote, else episode sources); truth checks (arithmetic, pronoun). Comedy (backfire_chain): no verdict needed, no number sources. A2: with facts.json a number must be backed by its facts (unsourcedNumbers) unless lines.json gives the line a source; hook <= 9 words and no slow intro (story.ts SETUP); every line has a visual intent (3d lines.json `see`, commentary lines.json `shots`, stock a stock query / visual / non-talk scene); Shorts pace before TTS = spoken words / (planned wpm squeezed into 20-60 s) inside the format's `wps` (formats/*.json: 2.6-3.2 w/s, commentary 3.0-3.6, comedy 3.6-4.4). Warnings only: hook with no question/number/conflict/"you", last line that neither echoes the hook nor pays off |
| voice | `tts`, `direct --final` | timings + decisions for every scene, every scene has words, total 20-60 s (wide: 45 s - 20 min, qa's duration range); A3: a voiced engine (not silent) has a take per scene, none clipped (peak >= -0.1 dBFS) or too quiet (mean < -40 dB); warnings: a pause > 1.2 s inside a take, a scene > 8 dB off the median level (`voiceCheck`, `VOICE_LIMITS`) |
| storyboard | 3d: `src/blender/cli.ts --plan-only` (only when spec.json is missing), then `src/engine/storyboard.ts` = one Blender `--preview --still` call, a PNG at the middle of every beat (~10 s). commentary/stock: `cli.ts clips` / `cli.ts stock` (the clips are chosen here), then a frame of each beat's clip | `build/storyboard/storyboard.json` has a card for every beat of decisions.json, each still exists, every card `approved: true` |
| visuals | 3d `src/blender/cli.ts`; commentary/stock: check only (clips were chosen in storyboard) | every beat clip in stock.json exists, covers its beat (3d/commentary), not blank/flat (signalstats YHIGH-YLOW < 12 in > 50 % of frames), not frozen (YDIF < 0.15 for >= 1.5 s); 3d: plan.json passes lintPlan. A5 commentary (`commentaryProblems`): no shot (lines.json `shots`) or source moment (stock.json `cuts`, > 0.3 s overlap) used twice; every beat clip CC BY / CC0 (SA/NC/ND refused) with author + URL; every source in source.json passed the download licence + third-party check (`assets/stock-cache/commentary/<videoId>/checked`); average cut <= 1.5x formats/commentary.json `cutSec` (1.2 s). Warnings: average cut > 25 % off cutSec, a cut whose motion (mean YDIF, stored by `cutClips`) is under half the shot's busiest window, cuts with no motion profile, no cut data (clips cut before A5), a source not downloaded on this machine |
| assemble | `render --final` (refuses a failed visuals gate) | final render exists and is newer than decisions.json/stock.json; A6: `build/<id>.srt` (= the on-screen cues, `episodeCaptions` in src/fx/punch.tsx) passes the caption-styling checker (Shorts: <= 3 words per cue, min 0.2 s, 25 chars/s; wide: 0.5 s, 42 chars); Shorts: a pattern interrupt (scene cut, punch-in or SFX in decisions.json) at least every 5 s (`src/director/interrupts.ts`; the director fills longer gaps with punch-ins) |
| qa | `scripts/qa/qa.ts` | qa.json measured on this final, after it, every check passes (loudness by ffmpeg ebur128: -14 LUFS +-1.5 LU, true peak <= -1 dBTP; speaking pace `paceWpm`: Shorts 175-225 wpm, top widened to the format's wps max, comedy 264; wide 140-180); then the ledger row (below the channel median = warning, > 20 % below = problem). Warning only: Shorts loop ending (last vs first frame, mean gray diff > 40/255) |

Direct sits in voice (not assemble): it fixes the beat timeline that the visuals are cut to.
Voice (A3): chatterbox/qwen voice ~300-char scene groups in one take cut at whisper word times (kokoro/piper/edge/say opt in with `TTS_WHOLE=1`);
only groups with no cached scene are taken whole, so an edited line re-records alone. The voice is `style.voice` (episode > format > channel);
strong emotion tags (excited, shocked, angry, sad, worried) nudge the line's pace and chatterbox's exaggeration. The director puts a 0.4 s beat
before the payoff line (scene `payoff: true`, else the last). The mix normalises the voice stem (-20 dBFS speech RMS), finishes it (high-pass 80 Hz,
de-ess, light compression, -9 dBFS peak catch) and lands the mix at -14 LUFS with a -1.7 dBFS limiter (measured gain, corrected up to twice).
A stage is skipped when its outputs are newer than its inputs (script: when the verdict hash matches) and its gate is ok and fresh.
Stock track: storyboard's output is storyboard.json only and visuals is check-only (no output): stock.json is not written when no beat asks
for stock, and as an output it re-ran storyboard -> qa (a full render) on every make. The drafters (script3d, commentary, backfire, shape)
cap line 1 at the format's `hookMaxWords` and the backfire drafter at 250 words (60 s at 250 wpm), so a fresh draft can pass the script/voice gates.
`make(id, {exec, ledger})`: an absolute `id` is an episode dir outside episodes/, `exec` replaces the command runner, `ledger` the ledger file
(used by `src/engine/make.e2e.test.ts`: the whole run on a 4-beat fixture with stubbed tools, < 1 s).
A gate stores the files it read (`inputs`, relative to the episode dir); a changed file makes it stale. Failed + `--force` = `forced: true`.

## How to get a video through all gates
The run stops at the first gate that fails and tells you why. You fix that one thing and run again; it resumes at the stage that failed
(stages before it are skipped when nothing they read changed). Nothing is ever shipped past a failed gate unless you pass `--force`
(recorded as `forced` and shown in the Studio).

1. **Make.** Studio → episode → Render step → Engine panel → **Make video**, or `npm run make -- <id>`.
   `npm run make -- <id> --plan` first shows which stages would run and which gate blocks, without running or writing anything.
2. **Approve the storyboard.** The first run always stops at the storyboard gate ("beat N: not reviewed"). In the same Engine panel look at
   each still: ✓ approve, ✕ reject with a note (what is wrong), or **Approve all**. CLI: `npm run storyboard -- <id> approve all`.
3. **Make again.** It re-checks the storyboard (no new stills), renders the visuals, assembles and runs qa.
4. **Fix what the gate says, make again.** Repeat until `[make] <id>: all gates passed`. Each failure lists its problems in the Engine
   panel and in `build/gates.json`.

What the typical failures mean and how to fix them:

| gate | message | meaning | fix |
|---|---|---|---|
| script | `no one-sentence verdict` / `verdict is for an older script` | the takeaway judge (LLM) has not judged this exact text | run make online (Groq/Ollama up); it runs `scripts/qa/meaning.ts` itself |
| script | `one-sentence check failed` | the script has no single takeaway | rewrite so the hook's question is answered in one sentence |
| script | `hook: N words, max 9` / `slow intro` | line 1 too long or opens with a setup ("Today we…") | cut line 1 to <= 9 words, open on the question/claim |
| script | `number with no source` / `not in facts.json` | a line with a number has no source | add the line's `source`/`quote` in lines.json (or episode `sources`), or drop the number |
| script | `stock phrase "…"` / `truth: …` | AI filler, or arithmetic/pronoun check failed | reword that line |
| script | `no visual intent` | the line says nothing about what is on screen | 3d: lines.json `see`; commentary: `shots`; stock: a stock query or non-talk scene |
| script | `pace: … words/s` | too many/few words for the length | cut or add words (Shorts end up 20-60 s) |
| voice | `voice is X s, must be 20-60 s` | the spoken track is too long/short (wide: 45 s-20 min) | shorten/lengthen the script, make again |
| voice | `voice clips` / `too quiet` / `take missing` | a bad or missing TTS take | make again with `--from voice` (or another `--engine`) |
| storyboard | `not reviewed` / `rejected` | a human has not passed every beat | approve in the Engine panel; after a reject fix the plan/clip (3d: edit plan.json + `blender --recompile`; clips: swap) and make again |
| storyboard | `storyboard has N beats, decisions M` | the timeline changed after the stills | make again (rebuilds the stills; unchanged stills keep their verdict) |
| visuals | `clip missing` / `does not cover the beat` | no or too short clip for a beat | 3d: make again (renders it); stock: give the beat another query; commentary: re-run storyboard |
| visuals | `blank/flat picture` / `frozen still` | a beat clip is a text card, black or a still frame | change that beat's shot/clip, make again |
| visuals | `plan: …` (3d) | plan.json breaks the 3D rules (one world, hero, a card is not a shot…) | fix plan.json (`--replan` or edit + `--recompile`) |
| visuals | `licence … not CC BY` / `no credit` / `never passed the licence check` / `shot N reused` / `cuts too slow` (commentary) | footage rules | pick another source/shot, download it again, re-run storyboard |
| assemble | `final render is older than …` | the timeline or clips changed after the render | make again (re-renders) |
| assemble | `captions: cue N has K words` / `reading-speed` | captions over 3 words per cue (Shorts) or too fast | re-render with today's renderer (old finals show this); else shorten the line |
| assemble | `pattern interrupt: nothing changes for X s` | > 5 s with no cut, punch-in or SFX | make again `--from voice` (the director fills the gaps) or split the scene |
| qa | `loudness` / `true peak` | the mix is off -14 LUFS / over -1 dBTP | make again `--from assemble` (the mix is re-measured) |
| qa | `speaking pace` / `longest pause` / `longest scene` | delivery too slow/fast, a gap, a beat > 5 s | adjust the script or `style.wpm`, make again `--from voice` |
| qa | `mute test` | with the sound off the pictures do not tell the story | make the beats show the action (3d `see`, other shots), make again |
| qa | `below channel median … (-N %)` | the score card dropped > 20 % under the channel | look at the ledger scores in the Engine panel, fix the weakest |

`gate … stale` is not a failure: an input changed since the check, make re-checks it. `built with an older engine` is only a note.

## Format settings (A1.6, src/engine/formats.ts)
One file per picture format, `formats/<format>.json` (3d, commentary, footage, drawn), zod-validated at load (an invalid file throws):
`wpm`, `captions`, `cutSec` (defaults for `autoStyle`, src/draft/style.ts), `wps` [min, max] (script gate pace), `hookMaxWords` (script gate),
`captionMaxWords` (assemble gate, Shorts cues), `voice` (tts `episodeVoice` when the episode names its format and neither it nor the channel
names a voice; null = channel), `musicMood` (director; null = picked from the emotion arc), `loopCheck` (qa loop-ending warning).
`formats/comedy.json` is a partial overlay applied on top of the episode's format for `shape: backfire_chain` (`wpm` 250, `wps`).
Every format's `wpm` must sit inside its own `wps` and the qa pace range (`formats.test.ts`): comedy kept 3d's 185 wpm under a 3.6-4.4 w/s gate.
`formatFor(style)` returns the merged settings (no format = footage). Not in the files: the end card (decided inside the Remotion composition).

## Overlays on footage (A6.26, src/director/overlay.ts, src/fullbleed/ClipOverlay.tsx)
The director gives each fullbleed beat at most one `decision.overlay = {kind, text?, unit?, at}` (at = seconds from scene start, so it lives in
its beat's decision and the render cache stays per beat). Priority: `scene.overlay` (editor: kind/text, `off`) > `scene.pop.text` (word) > a spoken
number (`stat`: count-up card, "35,000 FEET", "$4.8M", "3.1%"; bare counts < 10 and years skipped) > "this/here/look" (`arrow`: circle + arrow
draw-on, never two beats in a row) > the emphasis word (`word`, every 3rd beat at most, never with one-word `pop` captions). `scene.overlay.off` /
`scene.pop.off` hide it, none on beat 1 when the hookOverlay shows. Drawn only over footage (3d, commentary, stock), in the top band (13-45 %
of a tall frame) clear of the captions; not on drawn beats (they have their own headline) nor stock beats with callouts/versus/big_number.
Takes effect after `npm run direct` (old decisions have no overlay).

## API for the Studio
```ts
import {engineState, make} from '../src/engine/make.js';
engineState(id: string, o?: {from?: StageName}): {id: string; track: '3d' | 'commentary' | 'stock'; stages: StageState[]}
type StageState = {name: 'script' | 'voice' | 'visuals' | 'assemble' | 'qa'; run: boolean /* would run now */; gate: Gate | null; block: string | null /* null = ok or forced and fresh */; older: string | null /* A1.3 warning */}
type Gate = {ok: boolean; at: string; inputsHash: string; forced?: boolean; problems: string[]; warnings?: string[]; inputs?: string[]; code?: string /* engine git short hash */}
```
Provenance (A1.3, light): `writeGate` stores the engine's git short hash (`code`). When it differs from the running checkout, `engineState`
gives `older: "built with an older engine (<old>, now <new>)"` and `make` / `make --plan` print it as a warning. Never a block, never a re-run:
a stage is redone only by its inputs, a failed gate or `--from`. Gates written before A1.3 carry no hash and get no warning.
Read-only and cheap (no ffmpeg, no LLM). To run: spawn `npm run make -- <id> [--from <stage>] [--force]` (stdout lines `[make] <stage>: ...`).

### Partial re-render (B1b, render path)
`render` (src/pipeline/render.ts) renders one segment per beat (+ end card) into `build/chunks/<mode>/<key>.mp4` and joins them with
ffmpeg concat (`-c copy`); audio is mixed for the whole track afterwards. The key (src/pipeline/renderCache.ts `chunkKeys`) covers the
beat and its neighbours: scene, decisions (overlays, transitions), word timings (captions), the beat clip / extra shots / art files
(size + mtime, `sceneFilesSig`: a re-rendered Blender clip keeps its name), the shift-invariant frame layout, and code + assets.
So an edit re-renders the touched beat and its neighbours only. `RENDER_CACHE=0` renders in one piece.

### Storyboard (approval before the expensive visuals)
`make` stops at the storyboard gate until a human has looked at every beat. Files: `build/storyboard/beat-NN.png` + `storyboard.json`:
```ts
import {listStoryboard, approveBeat, rejectBeat} from '../src/engine/storyboard.js';
type Card = {beat: number /* 1-based */; still: string | null /* rel. to the episode dir; null = beat has no clip (stock: procedural), still needs a verdict */; approved: boolean | null; note: string; hash?: string};
listStoryboard(id): {beats: Card[]} | null
approveBeat(id, beat: number | 'all', note?): {beats: Card[]}
rejectBeat(id, beat, note /* required */): {beats: Card[]}
```
CLI: `npm run storyboard -- <id>` (build stills) · `<id> list` · `<id> approve <n|all> [note]` · `<id> reject <n> <note>`.
A verdict changes storyboard.json, so the gate goes stale and `make` re-checks it (no re-render). After a reject: fix the plan/clip
(edit plan.json + `blender --recompile`, or swap the clip) and run `make` again; a rebuilt still keeps its verdict only when its hash
is unchanged (3d: hash of the timed spec + second, since Cycles noise differs per run; clips: the PNG). `--force` passes unreviewed beats, recorded as forced.

### Quality ledger (A1.5, src/engine/ledger.ts)
The qa gate scores the final from existing files (no ffmpeg, no LLM): hook (first line <= 9 words + question/claim), pace (qa wpm vs
175-225 Shorts / 140-180 wide), cut rate (qa median shot, else average beat vs 3 s / 6 s), variety (3d: plan shot kinds, else
camera|transition|layout per beat), mute test (qa score; skipped = not counted), loudness (-14 LUFS +-1, true peak), one-world (3d: today's
lintPlan world/stage/kit errors). Each 0-10, `total` = mean of the measured ones x 10. One row per qa run is appended to `data/ledger.json`
`{id, at, track, channel, scores, total, qaAt, flag}`; `flag = {median, drop}` when the total is below the median of the channel's other
finals (>= 3). The gate stores it in `warnings` (never blocks) or, when the drop is > 20 %, in `problems`.
```ts
import {ledgerFor, ledgerSummary} from '../src/engine/ledger.js';
ledgerFor(id): Entry[] /* oldest first */ · ledgerSummary(): {channels: Record<string, {median: number; finals: Entry[] /* newest per id */}>}
```
`npm run qa:golden [-- --update]`: re-scores the episodes in `data/golden.json` (no rendering), prints a table, exit 1 when a score is lower
than the stored one (a missing final is reported, not a drop: build/ is not in git). The old golden frames check is `npm run qa:frames`.

## Lanes (agents)
- A (engine core): `src/engine/**` (make.ts, tracks.ts, gates.ts + tests), `src/pipeline/cli.ts`, `src/pipeline/make3d.ts`, `scripts/qa/**`, `package.json` scripts.
- C (3D quality under the gates): `src/blender/**`, `scripts/blender/**`, `docs/BLENDER*.md`.
- main: `studio/**` (queue lanes Mac+PC, gates in the Queue/player), docs.

## Done
- `6140be9` blender gates: one world for comedy too, lint errors never rendered, kept plan must pass today's lint.
- lane A: src/engine (gates.ts, checks.ts, tracks.ts, make.ts), `npm run make`, make3d alias, `render --final` checks the visuals gate live (cg-flight is refused: 3 flat beats + plan lint).
- `837e53a` studio/lanes.ts: Mac/PC lane lock, RAM guard, stage ETA (to be wired into the queue).
