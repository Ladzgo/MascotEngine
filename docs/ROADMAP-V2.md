# Roadmap v2 – pro engine + new tools (user request 2026-11-30 night)

User: "fix the whole engine so it stops making these mistakes and makes far more professional output; plus e.g. upload data → customize → a brutally pro presentation that I can fix part by part live; think of more useful things and implement them slowly."
Rules stay: free only, English videos, one step = one commit + short report, only forward (docs/ENGINE.md: a change counts when a gate/QA shows it).

## A. Engine fixes (what makes videos amateur today → the fix)

### A1. Process / architecture
1. Each format had its own path → **one run model** `make <id>` for all tracks (ENGINE.md). *(lane A, in progress)*
2. Checks were advice → **hard gate per stage**, `build/gates.json`, forced runs visible. *(lane A, in progress)*
3. Stale artefacts re-cut with new code → **provenance hash** per artefact (inputs + code version); a stale artefact is rebuilt or refused, never silently reused.
4. Nobody looked before the expensive render → **storyboard approval gate**: cheap stills of every beat in a grid, approve / fix per beat, only then the full render (Studio + CLI).
5. Quality could silently drop → **quality ledger**: every final gets a score card (hook, pace, cut rate, variety, mute test, loudness, one-world); a new final scoring below the channel median is flagged; golden episodes re-checked after engine changes (`qa:golden`).
6. One source of truth for format settings (cut length, voice, captions, music, world) → `formats/<track>.json`, read by draft, planner, director and QA.

### A2. Script
7. Hook in the first second: the first line must be a claim/question/conflict ≤ 9 words; gate rejects a slow intro.
8. Every line has a **MUST SHOW** (visual intent), so the visuals can't drift from the words.
9. Retention structure: hook → setup → 2-3 escalating beats → payoff → loop line that leads back to the start.
10. Numbers need a source (unsourcedNumbers exists → gate); slop phrases rejected (slopHits exists → gate).
11. Words/sec per format (2.6-3.2 for Shorts) checked before TTS.

### A3. Voice
12. Whole-take generation (one paragraph at once) for every engine, cut at whisper word times (done for chatterbox → generalise).
13. Loudness −14 LUFS, true peak −1 dB, de-ess, light compression; breaths/pauses at commas, a beat of silence before the payoff.
14. Voice per channel/format (style.voice), emotion tags per line.

### A4. Visuals – 3D
15. One world, hero, no fallbacks (lint gate, done/lane C); missing model = error, not a box.
16. Light presets per world (golden hour street, warm hearth kitchen, cold hangar), HDRI + AgX look, DOF on close shots, motion blur on fast moves.
17. Camera grammar: motivated moves (push-in on reveal, whip on gag, slow orbit on wide), never static for > 1.5 s, cut on action.
18. Animation with weight: anticipation → action → overshoot → settle; reaction hold 0.4 s on gags.
19. Real CC0 model/texture kits per world (Poly Haven, ambientCG, Quaternius, Kenney), previewed in an asset browser.
20. Blank / frozen / text-card beat detection (visuals gate).

### A5. Visuals – commentary / stock
21. Clip scoring for "scroll-stop" strength + motion, licence checked, third-party footage refused (exists → gate).
22. Cuts land on motion peaks; ~1.2 s average; no clip reused.

### A6. Assembly / finish
23. Captions per caption-styling rules (≤ 3 words per cue on Shorts, safe zones, contrast); checked by its script.
24. J/L cuts, cut on music beat, pattern interrupt every 3-5 s (zoom punch, angle change, SFX).
25. Music (CC0) per format with ducking under the voice; SFX synced to actions (whoosh on cut, thud on hit).
26. Kinetic type / infographics / arrows for numbers and key words.
27. Loop ending: the last frame matches the first.

## B. New tools

### B1. Deck Studio – presentations from your data (first new tool)
- **Input:** upload files (CSV, XLSX, JSON, Markdown/TXT, PDF text, images) or paste text/URL.
- **Customise:** audience, goal, length (slides), tone, language, theme (VHS-dark, clean light, bold editorial…), brand colours/logo (from the channel brand kit).
- **Generate:** LLM (free chain) → outline → slides as JSON `{layout, title, body, bullets, stat, chart, image, notes}`; layouts: title, big number, chart (bar/line/donut from the data, computed, never invented), comparison, timeline, quote, image + text, agenda, summary/CTA.
- **Live edit:** click a slide → edit text in place; "rewrite / shorter / punchier / more data" per slide; change layout; reorder by drag; regenerate one slide without touching the others; undo history.
- **Export:** PDF (print CSS), PPTX (pptxgenjs, MIT), and **deck → narrated video** through the engine (voice + Remotion), so a deck also becomes a Short or a 16:9 explainer.
- Facts gate: every number on a slide must come from the uploaded data (marked with its source cell/line).

### B1b. Video editor with partial re-render (user 2026-11-30, every format)
- Timeline in the Studio: beats, captions, pop-up elements (kinetic type, arrows, stickers, lower thirds), SFX, music as layers.
- Select an element → change text/position/timing/style, or delete it; select a beat → swap clip, new prompt, new voice line.
- **Only the touched seconds re-render**: segment cache keyed by the inputs hash of each beat range; the final is spliced from cached segments (ffmpeg concat, cut on keyframes / re-encode just the edge GOPs), audio re-mixed for the whole track (cheap).
- Works for 3d (Blender beat clip + Remotion overlay), commentary and stock alike, because all share the engine's beat timeline.
- Gates re-run only for the changed beats.

### B2. More useful tools (ordered)
1. **Brand kit per channel**: logo, colours, fonts, intro/outro sting, caption style → videos + decks + thumbnails.
2. **Docs → video**: the same upload as decks → an explainer Short (script with sources from your data).
3. **Reference match**: upload a Short you like → pacing, cut rate, caption style, music energy measured → saved as a style profile for a channel.
4. **Hook lab**: 3-5 hook variants (line + first frame) side by side, pick one; later fed by analytics.
5. **Per-beat fix in the player** (roadmap item): "not good" + note → only that beat regenerates.
6. **Asset browser**: CC0 models/textures/HDRIs/music/SFX with previews, licence shown, add to a world kit.
7. **Quality dashboard**: ledger scores per video and channel over time ("only forward" made visible).
8. **Thumbnail lab**: best frames + title variants, side by side.
9. **Pro Clipper** (lane A after the engine): long video → best moments → 9:16 cuts.
10. **Publishing + analytics loop** (YouTube Data API, free): retention per hook → better hooks.

## Status (2026-12-01, night run)
Done (commits on main):
- A1.1/A1.2 `make` + hard gates; A1.4 storyboard approval gate; A1.5 quality ledger + `qa:golden` (old frame check = `qa:frames`).
- A2 script gates (hook ≤ 9 words, visual intent per line, pace, sources, slop; loop line = warning).
- A4 3D: lint gate, one world, no fallbacks, weight/anticipation/overshoot + 0.4 s gag hold, camera grammar + DOF, CC0 crowd, splash, PBR palettes, hero kept in frame, wide frames the set (lane C; light presets in progress).
- A6.23 captions ≤ 3 words/cue, A6.25 loudness measured in qa (lane A; 24/27 in progress).
- B1 Deck Studio: CSV/TSV/XLSX/JSON/text upload, 9 layouts, facts gate, live edit + AI per slide, present, PDF, PPTX (native charts), brand kit, deck -> video, docs -> video.
- B1b video editor v1: beat timeline (beat / pop-up / sticker), edit or hide pop-ups, per-beat AI fix, only touched beats re-render (segment cache), only edited lines re-recorded.
- B2.1 brand kit, B2.3 reference match, B2.4 hook lab, B2.5 per-beat fix, B2.6 asset browser, B2.7 quality dashboard, B2.8 thumbnail lab; Studio shows gates + score.
- A1.6 formats/<format>.json (settings, zod); A5.21-22 commentary visuals gate (reuse, licence, avg cut, motion peaks); A5.21 scroll-stop scoring (shot `stop` 0-10 from ffmpeg signalstats motion/contrast/colour in shotlist.json + stock.json, hook opens on its strongest shot, shotErrors refuses a weak hook, visuals gate warns on a weak beat 1; no face signal); A1.3 light provenance (gate git hash, warning only).
Done since (12-01/12-02): A3 voice finish (-14 LUFS chain) + pace self-heal (src/pipeline/pace.ts); A6.24 pattern interrupts / retention lint (src/director/pacing.ts); A6.26 overlays (src/director/overlay.ts); A6.27 loop end card; PDF upload for decks (src/deck/pdf.ts); Tone option; quiz_reveal shape.
Open: A1.3 full (per-artefact input+code hash, refuse stale artefacts), cut on the music beat, 3D previews in the asset browser, Studio UI for the publish loop, a measured real success rate (scripts/qa/e2e-runs.ts without --dry, data/e2e-report.json). B2.10 built, not used yet (needs the user's one-time OAuth setup, docs/PUBLISH.md): `yt:auth`, `yt:upload` (qa gate, private default), `yt:analytics` -> data/retention.json, hook lab "what worked" hint (`workedFormulas`).

## Order (one commit + report each)
1. Engine gates + `make` (lane A, running) · 3D no-fallback/one-world (lane C, running) · Studio shows gates (main).
2. Storyboard approval gate (A1.4).
3. Deck Studio MVP: upload → customise → generate → live edit → PDF (main).
4. Video editor with partial re-render (B1b) · quality ledger + golden check (A1.5).
5. Script gates A2 · voice finish A3 · assembly A6 (agents, one at a time per lane).
6. Deck: PPTX export, deck → video, brand kit.
7. Docs → video, reference match, hook lab, per-beat fix, asset browser, dashboards, clipper, publishing.
