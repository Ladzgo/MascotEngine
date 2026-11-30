# Engine v2 – one pipeline, hard gates, only forward (2026-11-30)

## Why
cg-flight came out as chaos while the morning bl-window was good. Causes found in code:
- each format had its own path (make3d, commentary cli, backfire, draft, Studio stages); rules added to one path (one world) were skipped by another (comedy);
- checks were advice, not gates: lint notes shipped, a stale spec was re-rendered, blank/text-card beats reached the final cut, nobody looked before the render;
- agents re-ran old artefacts with new code and called it progress.

## Rules of v2
1. **One run model for every format.** `npm run make -- <id>` = the same stages for every track:
   `script → voice → visuals (track: blender | clips | stock) → assemble (direct + render) → qa`.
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

## Lanes (agents)
- A (engine core): `src/engine/**` (make.ts, tracks.ts, gates.ts + tests), `src/pipeline/cli.ts`, `src/pipeline/make3d.ts`, `scripts/qa/**`, `package.json` scripts.
- C (3D quality under the gates): `src/blender/**`, `scripts/blender/**`, `docs/BLENDER*.md`.
- main: `studio/**` (queue lanes Mac+PC, gates in the Queue/player), docs.

## Done
- `6140be9` blender gates: one world for comedy too, lint errors never rendered, kept plan must pass today's lint.
- `837e53a` studio/lanes.ts: Mac/PC lane lock, RAM guard, stage ETA (to be wired into the queue).
