# Visual bar: what a professional (AI-made) explainer looks like

2026-11-28. Research summary + diagnosis of our current Shorts (wr-lightning3 contact sheet). Owner: agent A.

## What pro channels do (Vox / Johnny Harris / Kurzgesagt / zackdfilms-style 3D Shorts)
- **One visual language per video.** Either real footage + documentary graphics (Vox/Harris) or one consistent illustrated/3D world (Kurzgesagt, zackdfilms). Never both stacked in one frame.
- **The picture IS the sentence.** Each beat shows the actual thing named (the real place, object, person type, event), not a symbol for a word in it. Random/generic stock that does not match the narration is the #1 "cheap / AI slop" tell.
- **Evidence beats.** Real photos, maps, headlines, documents, archival images make it feel grounded (Harris: maps + documents + footage).
- **Full-frame hero shots**, a consistent colour grade, calm camera (slow push), cuts every 2–5 s on Shorts.
- **Kinetic typography** as the one text layer: few words, already in motion, big. Not two competing captions.
- **Motion graphics only for data** (a chart only when the line states a comparison/trend).

## What our Shorts do now (wr-lightning3)
- **Clip-art over blurred stock**: Fluent-3D emoji icons (house, cloud, lightbulb, calendar, map pin) pasted on top of a stock backdrop. Two styles per frame = template look.
- **Literal word-picking**: "250 bolts daily" -> lightbulb, "a year" -> calendar, "a catch" -> map pin, "is wild" -> monocle emoji, "costs thousands" -> cartoon cloud.
- **The real subject is missing**: Lake Maracaibo / Catatumbo lightning exists on Wikimedia Commons as real CC photos, but we show a landscape emoji. "This building, 23 hits" (Empire State) shows generic cartoon towers.
- **Charts on non-data lines** ("other tall buildings" -> bar chart, "lightning strikes" -> line chart).
- **Two text layers** (headline + keyword caption) say similar words.

## Direction (free only)
1. **Real subject first**: for every named thing (place, building, animal, event, person, object) fetch a real photo/footage: Wikimedia Commons (CC0/CC-BY/CC-BY-SA, record attribution), Pexels, Pixabay, NASA/NOAA public domain. Full-frame, slow push, graded.
2. **Drop the emoji/clip-art layer on top of photos/footage.** Drawn icons only in a fully drawn beat with its own consistent background, never pasted onto a photo.
3. **Abstract lines get a concrete scene**, not a symbol: storyboard writes a filmable shot ("storm clouds over a city skyline at night"), footage search uses it; if nothing scores >= 7, reuse the previous strong shot with a new crop instead of an icon.
4. **One text layer**: kinetic caption; headline only on hook/number reveals.
5. **Charts only when the narration has a comparison/trend with >= 2 numbers.**
6. **One grade + one style per video** (pick footage-led or drawn-led per topic, never mixed in a frame).
7. QA: semantic judge asks "does this frame show the thing the sentence is about?" and penalises symbol-for-word and overlaid icons.

## Reference set 2 (user, 2026-11-29): measured
Measured with ffmpeg (scene > 0.12 / 0.3, loudnorm, 1 frame / 2 s contact sheets) and whisper-cli base.en.

| | A: "Wrapped his cabin in foil" (Mildly Elsewhere, 3.4M) | B: "Zero-waste farm under $80" (Quantloop, 11.5M) | C: "Nail becomes a rivet" (Aviontra, 21.3M) |
|---|---|---|---|
| Look | one stylised 3D world (game-engine render: low-poly people, real-scale forest, volumetric smoke, day -> sunset -> night fire -> grey morning) | someone else's real phone footage, one location, one family | one clean 3D world (CAD-like parts, cross-section cutaways, plane over clouds) |
| Length / wpm | 72 s / 185 wpm | 34 s / 222 wpm | 62 s / 177 wpm |
| Cuts | few hard cuts (~15 in 72 s); shots linked by fast whip-pans with heavy motion blur; camera always moving | hard cut every ~1.3 s (26 in 34 s), one clip per sentence chunk | **no cuts**: one continuous camera that glides between set-ups; the object changes, not the shot |
| Caption | white sentence case, 2 lines, 3-5 words, thin shadow, at ~68% height, centred | ONE word at a time, bold condensed white uppercase with black outline, centred ~78% | 2-3 words, white uppercase condensed (DIN-like), ~78% height |
| Story | character story -> laugh -> danger -> "You see, ..." fact -> payoff image | "This guy discovered..." -> why it's genius (3 facts) -> "Rate this 1-10" CTA | problem -> fix -> new problem -> fix ... ("So you... But..."), names the term ("This is a rivet") |
| Audio | -14.0 LUFS, -1.1 dBTP, voice + bed, no silent gaps > 0.3 s | -14.0 LUFS, -0.7 dBTP | -14.2 LUFS, -1.7 dBTP |
| Picture = sentence | every line shows the exact action (staple gun, butter on porch, sprinklers stop) | every chunk shows the thing said (trench, fish, dye drop) | every line shows the exact part in the exact state |

More from the user (same day):
- **D: "Norwegian roof keeps homes warm"** (MR.GOODDAY, 3.1M, 24 s, 180 wpm): = B. Reposted creators' clips with "Source: @handle" top-left, ~7 shots of 3-5 s (drone + ground), ONE word per caption (bold condensed white, black outline, ~70%), hook = two questions ("Why do people in Norway grow grass on roofs? Wouldn't that make them too heavy?"), then "Surprisingly, ..." + 2-3 facts + soft closer, end quote text. Overloud (-6 LUFS): do not copy.
- **E: "Hole in a mountain becomes a nuclear bunker"** (Mildly Elsewhere, 73 s, 192 wpm): = C's script shape ("If you X, you have Y. But ... So you ... You see, ..."), A's look (one 3D world, camera always flying, whip-pan blur between set-ups, sentence captions 2 lines at ~68%). -14 LUFS.
- A, C, E are 3D-engine renders (one modelled world per video), not AI text-to-video: consistent geometry, scale and lighting across 70 s.

Built: footage-led Shorts now caption ONE word per cue, white only (src/fx/punch.tsx buildPunchPhrases maxWords, Episode.tsx).
Built (refs B/D look, 9:16 footage): a hard cut every <= 2.4 s (`subShots`): each sub-shot is a tighter crop on another part of the picture
(`FOOTAGE_CROPS`, scale 1.14-1.3, varied transform-origin) and a clip jumps to a later segment (`clipFrom`, inside the 20 s prepared clip); "Source: <author>"
top-left (~22 px, 70% white, from stock.json via scene.stockCredit; a re-cropped beat credits the clip it shows); no Versus cards or callout pills over footage
(the big_number counter stays: number reveal). QA: `cut rhythm (footage)` median shot <= 2.5 s; footage crop cuts are new shots, not camera zooms.
| episode | median shot (s) before -> after | scene cuts (ffmpeg > 0.12) | semantic median (mean) before -> after |
|---|---|---|---|
| sc-moon2 | 3.27 (one shot per beat) -> 1.83 | 19 in 38 s | 9 (8.8) -> 9 (8.2): list #6 lost its pills (5) |
| wr-lightning3 | 3.05 -> 1.62 | 18 in 38 s | 9 (8.3) -> 8.5 (8.4): #7 "a year" re-crops the Dubai skyline clip (5) |
QA both 20/21: the only fail is speaking pace (173 / 154 wpm) against the new Shorts range 175-225; they need a re-voice at the faster pace (agent B).
Refs B: 26 cuts in 34 s. Ours count fewer at scene > 0.12 because a crop of the same photo is a softer change than a new clip; next lever: a second strong clip of the same subject per long beat.

### Targets (QA-checkable)
- Loudness -14 LUFS +-1, true peak <= -1 dBTP (already in qa). No silence > 0.3 s inside the voice track.
- wpm 175-225 (Shorts). Footage-commentary (B) 200+, story/explainer (A, C) ~180.
- Caption: one layer, uppercase or sentence case, 1-5 words per cue, centre at 65-80% height, never two text layers.
- Cut rhythm by style: footage-commentary 1-2 s per cut; 3D world: continuous camera, cut only on scene change.
- Script shapes to add to the drafter: (1) "story with a twist + You see, fact", (2) "This guy discovered... why it's genius... rate it", (3) "problem -> fix chain -> name the term".
- One world per video: same location / same objects through the whole Short (A, B, C all keep ONE place).

### What it takes (free)
- **Built 2026-11-30: B/D commentary format** = `npm run commentary` (docs/COMMENTARY.md): one CC BY YouTube video, vision shot list, lines anchored to shots, one-word captions, "Source: <channel>" top-left. Re-measured: B 220 wpm, median shot ~1.2 s; D 178 wpm, ~3.5 s.
- **B (commentary on real footage)** is our footage-led pipeline: needs one-word caption style, 1.3 s cut rhythm, the "This guy..." script shape, and ONE long source video cut into chunks instead of many stock clips. Source must be licensed: Wikimedia Commons / Internet Archive CC video, Pexels/Pixabay videos, or footage the creator gave permission for. Reposting other YouTubers' clips without permission = Content ID / strikes.
- **C (3D mechanical explainer)**: Blender (free) driven headless by Python: primitives + bevels, cross-section boolean, keyframed parts, one camera path, Eevee render 1080x1920. Fits topics about how objects work. Biggest new build.
- **A (3D story with characters)**: Blender + CC0 assets (Quaternius/Kenney characters, Poly Haven HDRIs/textures) or a paid AI-video API (Veo/Kling/Runway). Hardest; character animation is the cost.

## Reference F (user, 2026-11-29): "PhoneBox" tool reveal (Instagram frames.explains, 24k likes)
52 s, 60 fps, 176 words = 205 wpm, -14.2 LUFS / -1.2 dBTP, 4 hard cuts only (camera glides inside one dark 3D desk world).
- **Three fixed zones**: caption top (~15-20% height), 3D product stage middle (~25-70%), a 2D cartoon presenter bottom (~70-100%, cropped at the chest) on a dark background. The presenter swaps one of ~10 gesture poses per phrase to match the line (thumbs up on a benefit, finger up on a number, shrug on "the catch", hands on cheeks on a shock, raised hand on "deny", peace sign on lists).
- **Real evidence on devices**: real UI screenshots (GitHub repo page with the star counter counting 6,810 -> 7,205, the app's dashboard, Play Store search, the .apk file, OS settings "Android version 5") mapped onto a 3D phone/monitor screen; every claim shown as the real screen.
- **Visual jokes as props**: "bouncer" -> velvet rope + stanchions in front of the phone; "size of a Pop-Tart" -> a Pop-Tart next to it; "dig it out of your drawer" -> a drawer of tangled cables.
- **Caption**: word-by-word reveal (words appear as spoken, the line builds), sentence case, active word bold white, numbers/names get a thin highlight box; previous words dim grey.
- **Script shape "tool reveal"**: question hook about an odd sight -> name + social proof (free, GitHub, 7,000 stars) -> feature list with numbers -> a concrete use-case scene -> compatibility list -> "The catch?" -> CTA "Comment <KEYWORD> and I'll send you the link". Casual, joking voice (the profanity is not needed).

What we need (free): presenter character with a pose library + per-phrase pose pick (MascotEngine mascot system); three-zone layout; screenshot capture (Playwright) of the real thing (repo page, site, app) composited onto a 3D/2.5D device with a counter animation; prop jokes from the storyboard; word-reveal caption style; "tool reveal" script shape + comment-keyword CTA.

Sources: faceless.so b-roll guide, reap.video "AI slop in video", overseeros "AI slop vs AI-assisted", easyviral "AI videos that don't feel like slop", Medium "How Johnny Harris mastered visual storytelling", PremiumBeat "replicating Vox motion graphic", bestproductivityresources trending faceless channels (zackdfilms 3D Shorts).
