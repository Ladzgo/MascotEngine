# Handoff: continue the work

Read docs/HANDOFF-PROMPT.md (rules), docs/ENGINE.md, docs/ROADMAP-V2.md (Status section) and docs/BLENDER.md, then continue. Answer in Hungarian, briefly; save tokens. Do not generate videos unless the user asks (the user tests video generation by hand on localhost:4177).

## Continue
- First ask the user what they saw when testing on localhost, and fix that in the engine (only forward: a change counts when a gate/QA shows it).
- Done 12-01 (82bead1): commentary with no usable CC BY footage ("first person to discover alcohol": only 3 candidates, 2 static) now falls back to a stock draft in studio/server.ts startDraft. The Studio on 4177 needs a restart to load it (ask first, the user may be generating). Follow-up idea: commentary discovery finds too few candidates for history topics; fit3d could route those straight to stock.
- Agents were stopped before doing anything (nothing committed); restart them (2 lanes: A = src/blender/*.ts camera grammar + recompiles, C = scripts/blender/*.py bunker beats) only when the user is not generating.
- Known weak spots: bunker beats 3/9/11 weak (section is a striped wall, spring macro nearly empty, door low shot blurry); bl-window wide shots cut the plane tail, beats 8 and 12 identical; comedy bus too small overhead; focus check ignores absolute `move to`.
- Open decisions for the user: PBR instead of toon for comedy (ref G), 9-word hook limit, 3-word captions on 3d Shorts.
- All old finals fail the new assemble gate; re-run them through `npm run make` only when the user agrees.
- Up to 2 agents with disjoint lanes (e.g. A = engine/studio, C = src/blender + scripts/blender); stop them before any final render.

## Rules (short)
Edit files only with Edit/Write (no sed -i / python / heredoc); no Grep/Glob tools (rtk grep/find); never git stash; commit each step with "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>", then `git pull --rebase --autostash origin main` + push, no `git add -A`; CI = `npm test` + `npx tsc --noEmit -p .`; never touch data/history.json; free only, LLM_PROVIDER=groq, no ANTHROPIC key; Ollama only under withOllamaLock; never kill the Studio on 4177 (tests use 4188); Studio restart: `nohup npm run app > <scratchpad>/studio.log &`; remind about /compact after big tasks.
