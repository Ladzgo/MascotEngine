# Reference G — absurd escalation comedy (3D cartoon story)

Source: instagram.com/reel/DgKcdLUM4oy (63 s, 1080x1920, 30 fps). User (2026-11-30): "it's funny, brutal events follow each other — learn it, be able to make this".
Re-download: `yt-dlp -o g.mp4 <url>`; transcript: `whisper-cli -m data/models/ggml-base.en.bin`.

## Measured
- 63 s, 35 narration lines, ~250 spoken wpm (very fast, no pauses), ~45 hard cuts (≈1.4 s per shot).
- One protagonist (bald stylised mannequin, blue t-shirt), ~12 sets: kitchen, bathroom/toilet, shower, street club, sauna, thermometer macro, airliner over sea, volcano/lava, island, cruise ship deck, laptop video call, aerial ship/island.
- Captions: one word at a time, centred mid-frame, white with dark outline; key nouns in yellow (INTERVIEW, SHOWER, VOLCANO, CAPTAIN, ISLAND). Onomatopoeia stickers in another colour, tilted: GULP!, TSSS!, WHEEE!, SOBER!, Z.
- Visual gags carry state: spiral (hypno) eyes = drunk, headband added after the run and kept to the end, phone lock screen "2:00 / JOB INTERVIEW 8:00" as the stakes, thermometer dial macro, "2,000 °F" label on lava.
- Shot grammar: medium on the character for every "you do X", an insert/macro for every number or object (phone, gauge, lava), a wide/aerial for every location jump, close-up face for the reaction. Never the same framing twice in a row.

## Script shape: "fix chain that backfires"
1. Hook (≤3 s): relatable problem + hard deadline. "You're drunk, and in six hours you have a job interview."
2. Attempt → side effect, repeated 6-8 times, each one bigger and more absurd ("Easy, you drink ten glasses of water. Now you pee every five minutes, and you're still drunk.").
3. Every attempt follows logically from the last side effect (cause → effect), the scale escalates (kitchen → town → Hawaii volcano → sea).
4. Fake win ("It works, you're finally sober") → immediate reversal (volcano erupts) → loop back to the start state (drunk again, far from the interview).
5. Payoff twist that resolves the original stakes in an unexpected way (boss sees the party, wants to come; new job + sunburn + drunk boss). Callback to the hook.
Language: second person, present tense, short spoken sentences, "So you…", "Now you're…", "But…", "Then…". The original swears a lot; ours stays clean (monetisation) — the comedy is in the escalation, not the swearing.

## What we need to make this (gap list)
- Lane A (script/edit): a `backfire_chain` shape in src/draft (premise + deadline → N attempt/side-effect pairs with escalating scale → fake win → reversal → twist callback), comedic-logic check (each attempt answers the previous side effect), word-by-word captions with highlighted nouns ('reveal' exists) + onomatopoeia stickers, SFX per action (gulp, splash, sizzle, whoosh, crowd), ~250 wpm punchy voice.
- Lane C gag types (2026-11-30, src/blender/plan.ts): per hero line `"gag": squash | spin | launch | shiver | boom | dizzy` (pancake that
  pops back, whirl, shot out of the top of the frame, shaking + shake marks, spark blast that knocks him over, spark "stars" circling his head),
  besides splash / fall / crowd / sign / gauge / phone insert / vehicle leaving. The narration verb fills a missing gag ("flattened" -> squash,
  "explodes" -> boom, "dizzy/bonk" -> dizzy, "freezing" -> shiver, "catapults" -> launch); `lintPlan` rejects the same gag within 4 lines.
- Lane C (3D): a stylised recurring character with poses/expressions and persistent state props (spiral eyes, headband), inserts (phone screen, gauge), crowd of simple people, big events (eruption, splash).
- **Changed 2026-11-30 (user on cg-flight: "chaos", 16 sets in 4 places):** we do NOT copy the ref's location hopping. The whole gag chain
  happens in ONE place (one street corner / kitchen / workshop = one `world`, 1-3 sets as its corners, one light mood); the hero stays,
  the camera and the gag change every line. Planner example: `EXAMPLE_COMEDY` in src/blender/plan.ts (bus stop corner). No text-card beats
  (`card` / `sign` never the focus), no plain mannequin.
