# Handoff: first 3D video with the new engine, then keep working

Read docs/HANDOFF-PROMPT.md (rules), docs/ENGINE.md ("How to get a video through all gates"), docs/ROADMAP-V2.md (Status section) and docs/BLENDER.md, then do this in order. Answer in Hungarian, briefly; save tokens.

## 1. One 3D Short with the new engine (main only, no agents running)
1. Before any render: no agents running, `ps aux | grep -iE "blender|remotion" | grep -v grep` is empty, never two Blenders at once.
2. Episode: **bl-bunker** (its plan passes the current lint; world = bunker). If its script gate fails (hook > 9 words etc.), fix the lines with the Hook lab / by hand in episode.json; don't touch data/history.json.
3. Run `npm run make -- bl-bunker` (engine v2, every stage gated). It stops at the storyboard: tell the user to open Studio → bl-bunker → Render → Engine panel and approve/reject the beat stills (or, if the user says so, approve with `npm run storyboard -- bl-bunker approve all`).
4. Run `npm run make -- bl-bunker` again. On a failed gate: read gates.json, fix the cause (never `--force` unless the user says so), re-run. Report the quality score (Engine panel / data/ledger.json).
5. Tell the user where the final is (episodes/bl-bunker/build/bl-bunker-final.mp4) and that it is in Studio → Render. Ask for feedback; remind about the video editor (change/hide pop-ups, per-beat AI fix, "Re-render changed" re-renders only the touched beats).

## 2. Then continue the work
- Fix what the user (or the gates/ledger) says about that video first — in the engine, not by hand in the episode (only forward: a change counts when a gate/QA shows it).
- Known weak spots (docs/ROADMAP-V2.md Status + last agent reports): bunker beats 3/9/11 weak (section is just a striped wall, spring macro nearly empty, door low shot blurry); bl-window wide shots cut the plane tail, beats 8 and 12 identical; comedy bus too small overhead; focus check ignores absolute `move to`.
- Open decisions for the user: PBR instead of toon for comedy (ref G), 9-word hook limit, 3-word captions on 3d Shorts.
- Then: re-run the other finals through `make` one by one (all old finals fail the new assemble gate), only when the user agrees.
- Up to 2 agents with disjoint lanes (e.g. A = engine/studio, C = src/blender + scripts/blender); stop them before any final render.

## Rules (short)
Edit files only with Edit/Write (no sed -i / python / heredoc); no Grep/Glob tools (rtk grep/find); never git stash; commit each step with "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>", then `git pull --rebase --autostash origin main` + push, no `git add -A`; CI = `npm test` + `npx tsc --noEmit -p .`; free only, LLM_PROVIDER=groq, no ANTHROPIC key; Ollama only under withOllamaLock; never kill the Studio on 4177 (tests use 4188); Studio restart: `nohup npm run app > <scratchpad>/studio.log &`; remind about /compact after big tasks.
