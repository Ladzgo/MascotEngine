# Handoff: continue the work

Read docs/HANDOFF-PROMPT.md (rules), docs/ENGINE.md, docs/ROADMAP-V2.md (Status section) and docs/BLENDER.md, then continue. Answer in Hungarian, briefly; save tokens. Do not generate videos unless the user asks (the user tests video generation by hand on localhost:4177).

## State (2026-12-02)
- Workers: the user opens extra Claude Code sessions as workers (ListAgents + SendMessage). Current rule: ONE worker besides main. Worker ytautomation-73 owns src/blender/** + scripts/blender/** (action-delta vision check, file-rasp action, bus framing done).
- Waiting on the user: voice A/B (~/Desktop/hang-AB: A current qwen magnetic, B qwen VoiceDesign storyteller, C chatterbox magnetic) -> make the winner the default.
- Done today (main): Advanced > Tone (funny/dramatic/calm, DRAFT_TONE) for every writer + the Angle now reaches 3d/commentary (DRAFT_ANGLE, src/draft/tone.ts); voice pace self-heal (src/pipeline/pace.ts, re-voices once when the measured pace misses qa's range); shape drafts no longer ship sentence halves (question_bust had 9 slots for a 12-line minimum); script3d sends back camera-only `see` lines.
- REAL e2e (scripts/qa/e2e-runs.ts, own Studio :4188, data/e2e-report.json): stock Shorts 0/2 -> 2/2 after the stock visuals gate fix (4669987); 3d 1/1 (airplane windows, 100 min). QA on them: ep021 only "longest scene 5.4 s"; ep022 pace 164 (pace heal now calibrated), script score 48, mute 4/10; s3-why-airplane-windows-are mute 4/10 (frame notes sent to lane C). Commentary 0/1 ("How gold is mined": two beats on the same source moment) -> fixed in the cutter (avoidUsed) + heal; the re-cut episode renders and passes qa 21/21. Every final now runs qa (13a7b60). Lane C fixed the airplane visuals (a111712, 890a1ce): apply with `npx tsx src/blender/cli.ts s3-why-airplane-windows-are --recompile` + re-render only when the user agrees.
- QA across recent finals: the mute test is the top failure (all 3d episodes 1-3/10): the 3d shots do not show the line's action. Pace failures (255/235 wpm) should be gone with the pace heal.
- Stock Short drafts are weak when Wikipedia has no facts (e.g. "why cats knock things off tables": 0 facts, story judge 15); shapes skip improveStory on purpose (person rewrites).

## To do (ranked, 12-02 evening)
1. Re-measure with today's fixes: `npm run e2e:runs -- --only short --limit 3` (Eiffel was sent to Blender, fixed f097b6a), then 3d and commentary; the report now lists failing qa checks per run.
2. DONE (3752861): ep023 had no qa.json - the loop-end frame probe crashed qa when the audio ran past the last video frame.
3. Mute test (3d 4/10): apply lane C's airplane fixes (`blender/cli.ts s3-why-airplane-windows-are --recompile` + re-render, ask the user) and re-measure; lines with no physical verb still get only camera moves.
4. Stock script quality: flat lines (rhythm 1.4-1.9/15). A "talk to the viewer" prompt raised the score but wrote nonsense (reverted): fix with better facts/writer, not by chasing the score.
5. Camera zoom (frames) on photo beats: ep024 beat 9 reads 6.6 % (limit 4.5 %) but the real frames show a gentle push; punch-ins are now excluded (ef6a9a8); suspect the arrow overlay on the stage layer. Low priority.
6. Waiting on the user: voice A/B choice (~/Desktop/hang-AB); open decisions (PBR comedy, 9-word hook, 3-word captions); YouTube OAuth setup.
7. Planned, NOT now (user 12-02: "keep these plans in mind", start only when asked):
   - Clipper from a link: user pastes a URL -> download (yt-dlp) -> pick the most engaging parts -> edited 9:16 Shorts. Half-done code saved in docs/patches/clipper-link-input.patch (fetch.ts with urlName/fetchUrl, cli + server `url` field, Clipper.tsx link input; api.ts startClip type still needs `url`).
   - Top 5: (1) real e2e for every kind (Clipper, decks, deck->video, quiz); (2) 3d shots show the line's action (mute test); (3) stock Shorts on the 3d writer pipeline (research + punch + judge); (4) results screen after one click (video + qa in plain words + fix buttons + progress/ETA); (5) Clipper face tracking instead of motion centroid.
8. Clean up test episodes ep021-ep025, cm-how-gold-is-mined, s3-why-airplane-windows-are when the user has seen them.

## Known weak spots
- 3d: abstract lines with no physical verb (debasement, money supply) get only camera moves; perfume-type topics now route away from 3d (fit3d checks buildable objects).
- Open decisions for the user: PBR instead of toon for comedy (ref G), 9-word hook limit, 3-word captions on 3d Shorts.
- All old finals fail the new assemble gate; re-run them through `npm run make` only when the user agrees.

## Rules (short)
Edit files only with Edit/Write (no sed -i / python / heredoc); no Grep/Glob tools (rtk grep/find); never git stash; commit each step with "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>", then `git pull --rebase --autostash origin main` + push, no `git add -A`; CI = `npm test` + `npx tsc --noEmit -p .`; never touch data/history.json; free only, LLM_PROVIDER=groq, no ANTHROPIC key; Ollama only under withOllamaLock; never kill the Studio on 4177 while a job runs (tests use 4188); Studio restart: `nohup npm run app > <scratchpad>/studio.log &`; no renders while a worker runs Blender; remind about /compact after big tasks.
