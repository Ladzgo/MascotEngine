# Stock footage and the visual system

Order of truth for a beat's picture: real stock photo/video (Pixabay, else Openverse/Wikimedia) -> drawn full-bleed subject (src/fullbleed) as overlay or fallback.

## Flow
1. **Storyboard** (`src/draft/storyboard.ts`): per beat the model writes `shot` (subject, action, setting, label, mood, camera) and `stock {query, kind}` (English, 2-4 words). Code (`pickStock`) keeps 40-55% of beats on stock, never the same query within 8 beats, data beats (`big_number`, `chart`) stay drawn, and fills gaps with `setting + subject` queries.
2. **Fetch** (`npm run direct` runs it first; `npm run stock -- <id>` alone): `STOCK_PROGRESS i/n query` lines, cache in `assets/stock-cache/`, API answers cached 24 h, idempotent (unchanged query + file present = kept), never fatal. `STOCK=0` disables. No key / no hit = the beat stays procedural, silently.
3. **Render**: `render.ts` injects `scene.stockFile`; `StockLayer` does Ken Burns (photo), looped/cropped clip (video, `prepVideo`), palette tint. Layout `broll`/`pip` for stock beats.
4. **Credits**: `stock.json` -> `publish` description ("Images and footage").
5. **Swap image** backend: `searchStock()` (ranked candidates) + `chooseStock()` (rewrites one beat's record). Studio grid is a UI task.

## Theme packs
`src/fullbleed/objects5.tsx`: shoe, dumbbell, stopwatch, medal, heart, apple, pill, drop, plane, globe, suitcase, mountain, laptop, chip, book, flask, atom, sprout, sun, burger. Groups in `catalog.ts` (sport, health, travel, tech, food, science); English keyword rules in `shots.ts`. The variety fallback tries the topic's own groups before any money subject.

## Measuring
`npm run qa:semantic -- <id>` -> median/mean + weakest beats; `--fix` re-chooses beats below `--below 6` (drops stock or swaps the subject), then `npm run direct` + `npm run render`.
`npm run qa:restoryboard -- <id> <new-id>` re-runs the storyboard on a copy (same script and voice) for before/after numbers.

## Note for the stock/visuals owner: off-topic backgrounds (ep010, 2026-11-26)
`ep010-why-the-minimum-credit` (EN Short, credit-card minimum payments): the hook beat got a photo of a cozy living room
(`stock.query` = "living room debt counter"). Cause: the query is built as `<setting> <subject>` and the setting ("Living room",
copied into every beat) dominates the search, so the photo matches the room, not the idea. Same pattern in beats 3 and 7
("living room percent", "living room gauge"): none of those pictures say "debt" or "interest".
Suggested fix: build `stock.query` from the sentence's concrete noun + the topic keyword (e.g. "credit card bill", "interest rate"),
never from `setting`; drop hits whose title/tags share no word with the topic; keep the procedural object when no hit overlaps.

## B2 notes (ep011, 2026-11-26, Groq draft, 52.5 s)

QA: 16/18 pass. Fails: visual change rate 3.8 s (cap 3 s, 14 changes) and longest scene 7.9 s. The scene length is fixed on the B2 side (de6dad5: spoken word counting, Short data scenes > 14 spoken words go back to the drafter). The change rate is planShots: most beats get one shot. Owner: A2.

Visual, from a contact sheet (every 4 s):
- Hook mug shows "$6" while the voice says $5: the label number should come from the narration.
- Off-topic stock: a child watching TV for "the average American", empty goal posts for "habit quietly eats", a grey splash for "days".
- The lower ~35% of the frame is a dark empty band under the captions.
- Captions read "ONE THOUSAND EIGHT HUNDRED": the drafter writes numbers as words, so captions lose the numerals. The prompt should ask for numerals ($1,825); TTS spells them out anyway.
- Script: $1,825 is said four times in the 12 beats. Story variety (A2: story.ts/outline).

### B2 notes (ep012-steps: fresh Groq draft, health topic, 55.8 s)

QA 15/18. Fails: pace 176 wpm (cap 175), visual change rate 3.5 s, longest scene 6.6 s. The scene length is fixed on the B2 side in 49c8ca9: a long data scene is split into a talk beat. Captions now show numerals and break on sense units ("ADVERTISED AS OPTIMAL HEALTH").

For A2:
- Gauge bug: the label reads "7497.9%" and "8104.4%". A step count (7,500 / 10,000) is fed to the gauge as a percent; a gauge should show only real percentages, or the raw number without %.
- The CTA says "Follow Money Myths" on a health video. The series/channel name comes from the default channel; the outro should use the channel name or none.
- An orange-robed monk stock photo for "around 7,500 steps": an off-topic person. Prefer a walking/feet/sneakers query.
- Change rate: most talk beats show a single shot.

## Measurements (2026-11-26, EN, qwen2.5vl:7b semantic QA; the 7B scorer is coarse and noisy: the same picture moved 7 -> 5 between runs)
| episode | stock | semantic median | mean | picture-change gap (ffmpeg scene > 0.06) |
|---|---|---|---|---|
| ep011 coffee, before (old queries, no topic gate) | 6/12, mostly off-topic (calendar, cuckoo clock, family TV, clothing tag) | 5 | 5.7 | mean 4.25 s, max 11.7 s |
| ep011-v2 coffee, after (topic in storyboard prompt, topic gate, dedupe, sub-shots) | 6/12, all coffee photos | 6 | 6.1-6.3 | mean 1.97 s, max 4.73 s |
| en-sleep, baseline (keyless) | 6/13 | 5 | 4.0 | - |
| en-sleep-v3 (Pixabay, old queries) | 6/13, hands/dictionary/rocket | 5 | 4.23 | - |
| en-sleep-v4 (topic gate, sleep b-roll) | 7/13 sleep photos | 5 | 4.0-4.8 | - |
Abstract science sentences ("slow-wave sleep cements facts") score 0 with any drawn object; on-topic footage scores 5-8. Target median >= 7 is not reached yet.

## Episode-mode stock rules (src/stock/index.ts)
Every hit must carry a title word of the episode (topic gate); text/logo/fashion hits and animals/babies (unless asked) are dropped; the match must come
from the query's non-topic words; tries narrow: full query -> woman/man for "person" -> topic + 2 words -> topic + last word -> topic + woman/man -> topic alone
(topic must lead the tags); one picture once per video; keyless archives are skipped when Pixabay is keyed.

## Vision check of candidates (2026-11-27, src/stock/index.ts `vlmScore`)
The top 4 ranked hits of every try are scored by the local qwen2.5vl:7b (free, Ollama) on their preview image cropped to what the frame shows
(centre 9:16 of a landscape clip in a Short), against the beat's sentence; best score wins, below 5 ("unrelated") is rejected, at most 10 checks per beat,
then the drawn subject stays. Scores are cached in assets/stock-cache/vlm/. On for `npm run stock` / direct when the model is pulled (STOCK_VLM=0 turns it off);
callers that pass their own env (tests) opt in with STOCK_VLM=1. Shorts take Pixabay's large (1920) file so the 9:16 crop is not a 405 px upscale;
`isLowQuality` clips are skipped, clips >= 8 s rank up, < 5 s down; prepared clips start 1 s in (fade-ins, slates). Timeline beats get no stock (their dated
callouts need the drawn growth picture). The 7B model is coarse: it answers 0 or 5 for most thumbnails, so it mainly removes the clearly wrong ones
(a CPU socket for "put the phone in your pocket", a corridor for "five dollars times 365").
| episode | stock before -> after | semantic median |
|---|---|---|
| ep011-v3 coffee | 6 beats (incl. cash clip on "if you invested", corridor man) -> 4 (coffee mug, coffee clip, espresso, jar; corridor kept at 5) | 5 -> 6 |

## Reference gaps (2026-11-27, ep015 + ep016 contact sheets vs docs/REFERENCE-ANALYSIS.md)
1. **Data callouts read as a slide** (9:16): label pills stacked above a small object, not tied to it; the reference puts callouts with leader lines on the object.
   Fixed first: the stack now ends in ONE short leader down to the part of the object it names (a line per pill crossed the other pills and read as debug pins).
   Still open: pills beside their anchors (needs a side-column layout; the hero is ~500 px wide in callout beats, too little room at 48 px type).
2. **Generic symbols on abstract sentences**: a shield grid for "the real reason", a brain for the hook, a crossed cart for "$6 extra". The semantic weak beats are
   these; the drawn set needs more concrete, sentence-named objects (more Fluent assets as heroes when the storyboard subject is a WEAK symbol).
3. **Empty floor band under the captions** on drawn beats (lower ~25%): the reference keeps picture to the frame edge. Partly YouTube's own UI zone on Shorts,
   but footage-loop beats look fuller than procedural floors; more loop/photo backdrops or a richer floor would close it.

## 16:9 long-form gaps (2026-11-28, lf-inflation as full-bleed 16:9: 90 beats, 460 s, QA 20/20, semantic median 5 / mean 5.4)
By beat type: talk 52 beats median 5, stock 31 median 5 (mean 5.7), big_number 4 median 5, the hook title 2.
1. **Homographs and idioms picked literal pictures**: "prices rose" got a rose, "a camel train" a dumbbell, "at its best" a trophy. Fixed: those words never
   name a library object or a drawn subject (assetPick STOP, shots word lists).
2. **Specific facts get generic money pictures**: Venezuela's 833,997%, "$100 buys $50 of goods", "a king with a camel train" all show coins/bills/cities.
   Long-form needs a data/scene vocabulary (map pin + flag, before/after price card, people) chosen from the sentence's named things.
3. **The hook title beat scores 2**: an arrow and text over a savings account. A long-form cold open needs a picture that states the claim (e.g. a $10,000
   counter draining to $7,000), not the title card.
Also done this round: 16:9 heroes at 0.98h (0.86h read as small props), headline never a bare verb or hedge word ("IMAGINE", "UNDERSTAND").

## 16:9 stock search for matches (2026-11-28, src/stock/index.ts)
16:9 drops a clip the vision check calls 5 ("loosely related") and plays a >= 7 full-frame, so in 16:9 (`format: 'wide'`, vision model on):
- `fetchStock({want: 7, budget: 16})`: a 5 no longer ends the search; the first >= 7 wins, else the best checked hit.
- a kept record under 7 is looked for again on the next `npm run stock` (old record kept when nothing better comes).
- a talk beat with no storyboard query searches its own sentence (`autoQuery`: first 3 content words, only when 2 concrete words remain;
  homographs scored 7-10 otherwise: "extreme" -> motorbike stunt, "50% loss" -> weight loss, "real terms" -> real estate); only a >= 7 is kept.
- the sentence's own query skips the title-topic gate (only the vision match counts): "flat tire car" never carries "savings".
| episode | stock >= 7 | semantic median (mean) | by type |
|---|---|---|---|
| lf-inflation-fb before (re-render, current code) | 4 of 90 | 5 (5.6) | talk 78 beats median 5; stock 4 median 8 (7.8); big_number 5 |
| lf-inflation-fb after | 14 of 90 | 5 (5.6) | talk 69 median 5 (5.3); stock 14 median 7 (7.2); big_number 5 (5.5) |
| fbw-ep014 after | 3 of 16 | 5 (5.3 / 5.7, two runs of the same render) | talk median 5 |
| sc-moon2 (9:16, re-render) | 5 of 12 | 5 (6.0) | talk 6 (6.3), stock 5-8, big_number 6 |
Footage that the model calls a match stays a match in the frame (7.2 mean); the drawn beats are the 5s: the 7B judge answers 5 for nearly every
drawn hero ("loosely related"), 7+ only for a person/hand with money, a jar/piggy/shield or a literal noun. Run-to-run noise on one render is ~0.4 mean.
The 16:9 median >= 7 is NOT reached: it needs ~45 of 90 beats at >= 7; footage yield is ~15% of searched beats at want 7.
Next levers: more storyboard stock queries written as concrete scenes (the LLM storyboard, not the sentence words), a bigger/better judge model
for both the stock check and qa:semantic (the 7B one is coarse: 0/5/7), and people (Open Peeps/Fluent persons) acting the sentence on drawn beats.
Match cut verified: lf-inflation-fb 72.6 s, hourglass ("over 150 years") hard-cuts to a thermometer ("Inflation is a long-term reality") in the same
column and height, backdrop changes (episodes/lf-inflation-fb frames, scripts/qa/stills.ts). The squat jar/cup left the 'tall' class (jar -> thermometer read as a plain cut).

## Cuts, judge model, scene queries (2026-11-28, second session)
**Cuts** (src/fullbleed/cuts.ts): a hard cut on the first spoken word is the main cut (the previous beat keeps playing until then, its footage not
restarted); a camera move only on hook -> body (whip), a new chapter (push-through) or a reveal (big_number/chart/compare: tilt, >= 4 beats after the
last move); never the same move twice in a row; match cuts stay hard cuts. sc-moon2: 2 moves on 11 boundaries; fbw-ep014: 1 on 15 (it has no chapter or reveal).
SFX: the director still puts a whoosh on every non-'cut' director transition (agent B: should follow fbCuts).

**Judge**: qwen3-vl:8b-instruct (Ollama, free, 6.2 GB) replaces qwen2.5vl:7b for the stock check and qa:semantic when pulled (`ollama pull qwen3-vl:8b-instruct`;
the plain `qwen3-vl:8b` tag thinks for 140-1700 tokens per frame even with think:false, don't use it). Same speed (~10 s per new image, M1 Pro).
| fbw-ep014, same render | median | mean | per beat |
|---|---|---|---|
| qwen2.5vl:7b | 5 | 5.3 | 5 on 14 of 16 beats (no signal) |
| qwen3-vl:8b-instruct run 1 / run 2 | 8.5 / 8 | 7.8 / 7.8 | 2 of 16 beats moved, by <= 2 (judge noise ~0.1 mean) |
It describes frames correctly ("bees swarming near wooden surface" for honey-in-the-fridge = 5, "ice cubes burning in flames" for "cold drains faster
than heat" = 5) but is generous to drawn icons with an on-screen number ("balance scale" for "27.3 times 3600" = 10). Read its medians as "the picture
fits", not as "a viewer would call it exactly right".

**Scene queries** (src/stock/sceneQueries.ts): 16:9 talk beats first search 2 concrete scenes an LLM names for the sentence ("woman empty wallet winter",
"phone in freezer"; free provider chain, cached in build/scene-queries.json), then the sentence's own words; a storyboard query without a match tries them too.
| episode (qwen3-vl judge) | stock >= 7 | semantic median (mean) | by type |
|---|---|---|---|
| fbw-ep014 before (old stock, new judge) | 3 of 16 | 8.5 (7.8) | - |
| fbw-ep014 after | 8 of 16 | 8 (7.5) | stock(talk) 8 beats median 6 (6.5); drawn talk 6 median 9 (8.2); title 9; big_number 10 |
| sc-moon2 (9:16, shots fix: no brain for "So remember, it's not the Moon") | 5 of 12 | 9 (9.0) | weakest #12 7 |
| wr-lightning3 (9:16, re-storyboarded) | 6 of 12 | 9 (7.9) | weakest: "Lake Maracaibo" landscape icon 3 |
Footage the thumbnail check scores 7 often lands as a 5-6 frame (a coffee mug for "phone on table warm"): the check sees the preview, the judge a mid-clip frame.
Next levers: check a mid-clip frame instead of the preview, want 8 with this judge, and a fairer Ollama lock (agent B's text jobs held it ~85% of the time:
~1 vision check per minute instead of 6).
lf-inflation-fb with scene queries: 71 of 90 beats have a >= 7 clip (before 14); its semantic run is still open.

## Visual bar (docs/VISUAL-BAR.md), 2026-11-28
- **One style per video**: footage-led when >= 1/3 of beats have a >= 7 clip. Footage plays full-frame alone (no icon, character or headline on it, whatever
  layout the storyboard asked); a weaker clip is dropped; talk/title/number beats without footage re-crop the nearest strong clip (static 1.25x, never the
  clip the previous beat showed when another exists). Drawn beats never stand on footage loops. List/compare/chart beats stay drawn (their pills/cards are data).
- **Real named subject first**: the scene-query LLM also names the real thing (with the episode's facts.json): "Lake Maracaibo", "Catatumbo lightning";
  searched Commons-first, photos first, no topic gate. Commons CC BY-SA is allowed (attribution in stock.json credits; NC/ND never).
- **Text**: the headline layout left the talk rotation (hook + number reveals only); the moving glint is off on footage.
- **Charts** only when the line has >= 2 numbers (else the concept/library object, else dropped).
- **qa:semantic** asks "does this frame show the thing the sentence is about" and caps clip-art-for-a-word and icons on photos at 4.
| episode (qwen3-vl, new prompt) | before median (mean) | after median (mean) | weakest after |
|---|---|---|---|
| wr-lightning3 | 6.5 (6.2) | 8.5 (7.6) | #11 0: a storm clip is black at mid-frame (the check saw its preview) |
| sc-moon2 | 7 (6.2) | 8.5 (8.0) | #7 4 ("1.5 times as fast" over a moon photo), #6 5 (drawn list: balance scale) |
Contact sheets: episodes/<id>/build/stills/sheet.png (after); before/after copies were kept outside the repo.
Open: the check scores the clip's preview, not a mid-clip frame (#11 above); the building in "This building, 23 hits" is unnamed in facts.json
(Empire State); data-list beats are still drawn in a footage video.
