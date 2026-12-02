# 3D Shorts with Blender (refs A, C, E, F)

One modelled world per video, one camera that flies between set-ups (glide, or a motion-blurred whip-pan), the exact object in the exact state
for every sentence. Free: Blender 5.3 (Eevee) headless + CC0 assets + the local LLM. Lane: `scripts/blender/`, `src/blender/`.

## Install
- `brew install --cask blender` (CLI: `/Applications/Blender.app/Contents/MacOS/Blender`; override with `BLENDER_BIN`).
- Assets: `npx tsx src/blender/assets.ts` (CC0, ~25 MB, into `scripts/blender/cache/`, gitignored). List + licenses: `scripts/blender/ASSETS.md`.
- Asset previews (Studio asset browser): `npm run blender:thumbs [-- out_dir name ...]` renders `assets/lib/3d-thumbs/<name>.png` (256 px,
  Eevee, one Blender process, ~15 s for 65 assets; models on a grey studio floor, HDRIs as chrome + matte ball, textures on a ball; up-to-date
  PNGs are skipped). Local only like the rest of `assets/lib` (gitignored): run it after downloading assets.
- CI has no Blender: `src/blender/blender.test.ts` never calls it.

## Run
| What | Command |
|---|---|
| render a spec | `Blender -b -P scripts/blender/build.py -- spec.json out.mp4` |
| fast look (50 %, 8 samples) | add `--preview` |
| stills at seconds | `--still 1.5,9,30` -> `out-001.5.png ...` |
| part of the frames | `--frames 1-240` (frames go to `out.mp4.frames/`, existing ones are skipped, the mp4 is encoded when all exist: run again to resume) |
| episode -> clips | `npx tsx src/blender/cli.ts <episode-id> [--preview] [--replan] [--plan-only] [--force]` |

Suggested package.json scripts (owned by agent B): `"blender": "tsx src/blender/cli.ts"`, `"blender:assets": "tsx src/blender/assets.ts"`.

`cli.ts` runs for episodes with `style.format === "3d"` (Episode.style, src/schema.ts); `--force` for any episode. `style.shape` picks the scene
style (`fix_chain` = object parts + cutaways, `story_you_see` = characters in a place, `question_bust`); `style.cutSec === 0` = one gliding camera, else
the camera whip-pans when the subject changes.

## Episode pipeline (src/blender/index.ts)
1. `episodeBeats(dir)`: beat i = scene i. Times from the director timeline `build/decisions.json`: beat i = `[startSec, startSec + durSec]`
   (they tile; clip i is exactly durSec_i long and starts on the scene's first frame). Fallbacks: `build/timings.json` (beat i runs from scene i's
   start to scene i+1's start), then a ~2.9 words/s estimate.
2. `planSpec()`: the configured LLM (src/llm `chat`; cli.ts loads `.env`, so `LLM_PROVIDER=groq` plans on gpt-oss-120b in ~10 s; without it local Ollama
   7B, ~2 min and much worse) answers a plan in a fixed vocabulary (src/blender/plan.ts, few-shot from the bl-rivet/bl-window hand specs):
   - `sets`: places, each on a **stage** preset (studio, workshop, hangar, runway, street, mountain, cave, or sky = in flight, no floor);
   - `props`: kind from PROPS (real sizes in metres, small parts oversize), `set`, `place` row | `on:<id>` | `in:<id>` | `under:<id>` (springs under a
     building: sized to it, the building rides on top), `shape` round|square (panel holes, manholes, shafts);
   - per line `{focus, shot (8 presets), action, target, actor: hand|person, also: [{id, action}]}`. Actions with effects: `hit` (tool swings onto
     `target` twice, a nail sinks), `crack` (dark surface crack grows; on a panel out of the hole corner), `flow` (blue force lines with arrowheads
     bend around the panel hole), `arrows` (4 block arrows push out), `shake` (+ shakelines + camera shake), `sparks`, `swap` (focus -> target),
     `pulse`, `swell`, `fall`, `roll`, `tilt`, `walk`, ... `actor: "hand"` puts a glove hand on the focus tool, `"person"` a Quaternius worker on the
     set (clip per action: hit = Man_SwordSlash with the set's tool in his hand, lift = PickUp, walk = Man_Walk).
   zod-validated, then `lintPlan()` (props in unknown sets, on:/in:/swap/hit across sets, unused sets, missing targets) -> one retry with the
   errors (a compiled plan with lint notes beats a third call). `compilePlan()` does all geometry: every set is an island far from the others
   (15 x stage widths apart along -Y) on its stage, props in a row or stacked, a covered manhole gets its shaft and a hole in the stage floor,
   camera distance from the subject size and the shot's lens/fill (wide frames the whole stage), never below the floor, whip between sets (a glide
   would fly through empty sky), `framingRepeats` fixed by swinging the yaw/distance. -> `episodes/<id>/blender/plan.json`, `spec.json`.
   A kept `spec.json` is reused (hand edits survive) and re-timed to the current voice. `--replan` asks the LLM again; `--recompile` rebuilds
   spec.json from a (hand-edited) plan.json without the LLM.
3. `renderSpec()`: one continuous Blender render -> `episodes/<id>/build/blender-final.mp4` (frames in `...mp4.frames/`, resumable).
4. `cutClips()`: one clip per beat, frame-exact re-encode (24 fps, 1080x1920, no audio):
   - `episodes/<id>/blender/beat-01.mp4`, `beat-02.mp4`, ... (beat number = scene index + 1)
   - a copy in the stock cache: `assets/stock-cache/blender-<id>-01.mp4` ...
5. `writeStock()`: merges one record per beat into `episodes/<id>/stock.json` (replacing that scene's stock record, other scenes untouched):
   ```json
   {"scene": 0, "query": "3d:<first 60 chars of the line>", "file": "stock-cache/blender-<id>-01.mp4", "provider": "blender",
    "pageUrl": "", "author": "own 3D render", "license": "own work", "title": "", "kind": "video", "score": 10}
   ```
   Credits: own renders add none (CC0 assets need none).

## What agent A must change to play the clips (not done here: A's files)
1. **src/stock/index.ts `stockForEpisode`**: keep records with `provider === "blender"` untouched (skip the search for that scene; today a re-run of
   stock drops any record whose query is not in the scene's query list). One line at the top of the scene loop:
   `const own = prev.find(x => x.scene === i && x.provider === 'blender'); if (own) { items.push(own); continue; }`.
   Also skip the vision check (`vlmScore`/`clipScore`) for them (score is 10).
2. **`creditLines`**: skip `provider === "blender"` (no "by own 3D render" line in the description).
3. **src/fullbleed/FullBleedScene.tsx / src/Episode.tsx**: a blender record plays like a stock video (`kind: "video"`, `OffthreadVideo`) but:
   - full-frame, no Ken Burns / zoom / crop / grade / brightness filter (the 3D grade and camera move are in the clip);
   - no `trimBefore` offset (the clip starts exactly at the beat start) and no looping assumptions: the clip is exactly the beat length
     (durSec from decisions.json), 24 fps, so it ends on the next beat's first frame;
   - no transition between consecutive blender beats (the camera move between set-ups is rendered into the clips; a cross-fade or slide would double it);
   - no drawn hero / data card over it unless the beat type asks (3D videos tell with the picture). Captions stay (the clip has none).
4. **Pipeline order** (B: src/pipeline): for `style.format === "3d"` run `tsx src/blender/cli.ts <id>` after `direct` (needs decisions.json) and before render;
   skip the stock search for those scenes. Re-voicing an episode re-times the kept spec; run the CLI again to re-render.

## Spec format (scripts/blender/build.py; zod mirror: src/blender/spec.ts)
Units are free (metres for worlds, cm-scale for small mechanisms: the rivet demo uses 1 unit = 1 cm); z is up, the default camera looks along +Y.
```jsonc
{
  "fps": 24, "size": [1080, 1920], "samples": 16, "fstop": 2.8, "motion_blur": true,
  "world": {"sun_elevation": 35, "sun_rotation": 150, "sun_strength": 4.5, "sky_strength": 0.3, "haze": 0.6, "look": "AgX - Punchy",
            "ground": "grass|clouds|dirt|rock|concrete|water|none", "cloud_scale": 0.4, "hdri": "<catalog name or path>",
            "color": [r,g,b] /* plain studio backdrop instead of the sky */, "fog": 0.002, "bloom": true, "exposure": 0},
  "section": {"y": -20},   // a cut plane (id "section"): objects with "cut": true lose everything at y < plane; move it in a beat to reveal
  "objects": [{"id": "nail", "part": "nail", "radius": 0.28, "length": 2.4, "loc": [x,y,z], "rot": [deg,deg,deg], "scale": 1,
               "material": "steel", "color": [r,g,b], "bevel": 0.04, "cut": true, "hidden": true, "parent": "<id>",
               "holes": [[x,y],[x,y,1]], "hole_radius": 0.3, "array": {"count": 6, "offset": [4,0,0]},
               "scatter": {"count": 300, "area": [x0,y0,x1,y1], "avoid": [[x,y,r]], "scale": [0.7,1.4]}, "carve": "<id to cut a hole into>"}],
  "beats": [{"start": 0, "end": 5.2, "text": "...", "move": "glide|whip|cut", "glide": 0.9,
             "shot": {"preset": "wide|medium|close|macro|overhead|low|section|dutch", "target": [x,y,z], "dist": 30, "yaw": -38, "pitch": 20,
                      "lens": 50, "orbit": 10, "drift": 0.08, "rise": 0, "roll": 0, "shake": 0.005},
             "intro": {/* a wide shot */}, "until": 0.4,
             "light": {"sun_elevation": 14, "sun_rotation": 120, "sun_strength": 2.2, "sun_color": [1, 0.72, 0.48]},
             "actions": [{"id": "nail", "do": "move", "to": [x,y,z], "at": [0.15, 0.85]}]}],
  "wear": 1, "wear_dist": 0.6, "wear_scale": 3
}
```
- **Variety** (user rule: no two consecutive beats look alike): `shot.preset` fills pitch/lens/orbit/roll defaults (SHOT_PRESETS in build.py and
  src/blender/spec.ts; the shot's own keys win, `dist` stays explicit because it carries the unit scale). `framingRepeats(spec)` (spec.ts) lists
  beats that repeat the previous framing; the bl-rivet test asserts none. `light` per beat switches the sun (time of day / mood) on the beat's first
  frame. `shake` jitters the camera (vibration reads on mute). `intro` = establishing move inside the beat: the camera starts on the intro shot and
  log-zooms into `shot` by fraction `until` (bl-rivet: whole airliner -> the wing panel in 1.7 s).
  Planner variety rule (2026-11-30): `lintPlan` rejects a line that repeats the previous line's shot (two `section` lines in a row are allowed)
  and a third line in a row in the same set (sent back to the LLM on the retry); `compilePlan` still swaps a repeated shot (`SHOT_ALT`: close ->
  macro, wide -> low, ...) and gives every beat a key light from `LIGHTS` (warm afternoon / white noon / low back light / cool side, strength x
  the world sun; toon skips the back light), cycled so no two beats in a row share one.
- **Wear pass** (anti toy look, on by default): every opaque PBR material gets ambient occlusion in creases/contacts (AO distance `wear_dist`, world
  units), roughness noise (+-0.12, `wear_scale`) and low-frequency grime (colour x 0.78..1). Emissive, glass, crack and sky materials are skipped.
  `"wear": 0` turns it off (measured on bl-rivet beat 1: RMSE 2.5 % between wear 0 and 1 - subtle; bevels and the reflection HDRI matter more).
- **Realism pass** (2026-11-30, all default on): photo PBR textures (CC0 Poly Haven `tex_*`, `npx tsx src/blender/assets.ts`) box-mapped
  in object space on asphalt/concrete/rock/wood/dark_wood (`tex_scale` = scene units per metre, `textures: false` = procedural look; a floor's
  `color` sets its brightness, never its hue); every metal's roughness is driven by a scanned scratched plate (smudges, scratches) instead of
  noise; handheld camera drift (`handheld`, fraction of dist, default 0.003); film look at encode (`film`: soft vignette + fine moving grain);
  outdoor plans get a low warm sun (elevation 24, warm colour) and AgX Punchy.
- **Reflections**: `world.reflect: "aircraft_workshop"` (any catalog HDRI or path; `reflect_rotation`, `reflect_strength`) lights and reflects in
  materials while camera rays still see the gradient sky / cloud deck (Light Path "Is Camera Ray"). Chrome, steel and aluminium stop looking like
  grey plastic. Use it in every metal-parts video.
- **Light preset per world** (A4.16, `LOOK` in plan.ts; AgX view transform always on): bunker = `foundry` HDRI + AgX High Contrast + exposure
  -0.5 (dark, hard cave), studio = `studio_small` softbox HDRI + Base Contrast + exposure 0.3, workshop = `workshop_warm` HDRI; the street's golden
  hour (`venice_sunset`) stays in compilePlan. A reflection HDRI swap alone looked the same as the default on stills, so hangar and kitchen
  got real light changes (2026-12-01, stills c4/light-ab2.png, light-ab3.png): hangar = cold, high windows: a row of cool emissive
  clerestory windows high on the back wall, cool sun (0.78, 0.87, 1) x4 with a sharp angle (crisp truss shadows), cool key/rim, AgX High
  Contrast, exposure -0.3 (world fog for light shafts went black with speckles: dropped); kitchen = warm hearth: key 30 -> 12, rim 16 -> 5
  (they drowned the fire), fire light 150 -> 260, `interior_warm` reflections, AgX High Contrast, exposure -0.4 (dark corners, the hearth
  glows). Mountain is still the default. New HDRIs: `npx tsx src/blender/assets.ts studio_small workshop_warm foundry interior_warm` (CC0 Poly Haven, 1k).
- **Framing gates** (compilePlan): a line that names the hero frames him with the focus prop (`project()` in spec.ts mirrors build.py's camera;
  feet + head at the beat's start and end inside the frame, else the distance grows, else a compile error the LLM retries on; a phone focus is an
  insert and exempt); a wide aims at the set centre with the focus on a vertical third and, since 2026-12-01, below the centre: pitch 12
  (horizon near the upper third) and the aim lifted by `WIDE_LIFT[world]` of the half view height (1/3 = lower third line; workshop / hangar
  0.2, bunker 0.15, studio 0; kitchen / cave camera clamped under the ceiling) - aimed at the prop from 18 deg the lower half of every wide
  was empty floor / road (stills c4/wide-before.png vs wide-after.png); prop `shake` lines are 0.3 % of the view thick, shrunk to
  fit, dropped on a close-up.
- **Readable in single frames** (the mute test samples 3 stills per beat at 15/50/85 %): vibration = `shakelines` marks + a big `shake` on the
  parts + camera `shake`; state changes must already be visible at 15 % and finished by 85 % (crack grows in 0.12-0.45); the subject must be
  >= 15 % of the frame width (432 px wide stills).
- **Camera**: per beat one shot (orbit around `target`: yaw 0 = from -Y, pitch up, `dist`). Inside a beat it keeps moving (`drift` dolly-in fraction,
  `orbit` degrees, `rise`). Between beats it flies over the boundary: `glide` (0.9 s smootherstep, ref C) or `whip` (0.32 s, motion-blurred, refs A/E).
  Depth of field follows the target (`fstop`). Clip range follows the shot scale.
- **Parts**: box (`rivets: <pitch>` = a rivet row along the top face's edges, painted like the box: skin panels), plane, cylinder, cone, sphere, torus, hex, nail (diamond point, grip grooves, chamfered head), screw, nut (hex with threaded
  hole, `hole`), washer, rivet (`head` round|flush), hammer (claw hammer: oval hickory handle, forged head, polished face +X, split claw -X),
  torch (MIG: copper nozzle, chrome gooseneck, ribbed grip, hose), rivet_gun (pneumatic, tip at origin pointing -Z, `material` = body colour),
  sparks (`count` glowing streaks, `radius`; spin it for flicker), shakelines (vibration marks ")))" in XZ, `radius`, `thickness`),
  bead (rippled weld seam from the origin along +X), crack (`thickness`, `branches`, `anchor: "start"` = grows out of its origin along +X,
  `depth` vertical stretch, default 4; use `depth: 1` with its centre on the surface = a dark line in the skin, not a standing black wall),
  flowlines (force/stress lines along X in the XY plane bending around a hole of half-size `radius`: `shape` square|round, `count`, `spacing`,
  arrowheads at +X unless `heads: false`; use matte `paint_blue` + `color`, NOT emissive: with bloom they read as "neon" to the mute judge), spring, tube (hollow tunnel lining + floor; `windows: n` = cabin windows down both sides: a fuselage section), rails, door (round vault door, hinge at origin), frame, building
  (window bands), mountain (displaced rock massif), airplane (framed cabin windows on the skin normal, panel seams every 2.4 m with rivet rings, rivet rows along the window belt; `split` front|back at `split_x` = a jet breaking apart), tree (pine), cabin (log cabin), lamp (emissive box), light (`kind` point|area|spot|sun, `energy`),
  smoke (volumetric column: `radius`, `length`, `density`, `color`), asset (`asset`: catalog name, `height`, `anim`: clip name),
  device (`device` phone|monitor|laptop, `screen`: PNG path shown emissive on the screen), desk (top at z=0), stanchion (`length`), rope (velvet,
  `length` span, `radius`), drawer, cable (tangle in `size`), pastry,
  **stage** (somewhere to stand, see Stages), **hand** (stylised work glove gripping a handle of `radius` along local Z; fingers = three tapered phalanges with knuckle bumps, middle
  finger longest, a knuckle ridge on the back (one fat tube per finger read as "sausage fingers"): palm +Y, fingers wrap round
  the front -Y, thumb on top, cuff + sleeve forearm along +X of `length`; `color` glove, `sleeve`; with `holds: "<tool id>"` it is sized to the
  tool's handle, parented at its grip point (hammer, rivet_gun, torch, wrench, cylinder/nail/screw) and shown/hidden with it: the tool must come
  first in `objects`), wrench (open-end spanner along X), arrow (flat block arrow along +X in XY: `length`, `radius` = width, `thickness`),
  manhole (cast-iron cover, top at z = 0, `shape` round|square, `thickness`), shaft (open concrete shaft down from z = 0 with ladder rungs,
  `radius` inner, `length` depth, `shape`), caliper (minimal beam + jaw).
  An `asset` character takes `hold: hammer|torch|rivet_gun|wrench`: a real-size tool on its right hand bone (Palm.R / Fist.R / RightHand) that
  rides through every clip (`hold_rot` degrees, `hold_scale` default 1.5 so it reads on a phone). man + `Man_SwordSlash` = hammering.
- **Stages** (`part: "stage"`, `preset`, `size: [w, d]` = acting area, floor top at z = 0, backdrop towards +Y, dressing scales with w; each
  adds its own key (warm, front-left high), rim (cool, back-right) and fill area lights scaled by w^2, `light` multiplies them):
  studio (seamless cyclorama, `color`), workshop (wooden bench, pegboard wall with holes, shelf with bins), hangar (concrete floor, safety
  lines, corrugated back wall at 1.6 d with side walls, four pallet racks of parts boxes in real metres, trusses, lamp strips; the wide frames
  0.3 of the stage like kitchen / street - at 2.5 d with an open end and 0.45 the wide was half empty floor and sea, stills c5/hangar-wide.mp4-001.0.png), runway (asphalt strip, dashes, edge lights, grass), street (deep asphalt road, lane dashes,
  kerbs, sidewalks, a row of `building` children with window grids, street lamps), mountain (fractal terrain rising to a rocky ridge, pines), cave (rock floor under a rock arch open
  towards the camera, ceiling lamps). `holes: [[x, y, r, square]]` cut the floor slab (a separate clean box: a boolean on the whole set mesh
  deletes the road). A stage with `cut: true` is cut by the section in the shader (cutaway of a shaft in the street).
- **Materials**: aluminium, steel, chrome, dark_metal, brass, copper, paint_white, paint_blue, primer (green zinc chromate), section (beige cut),
  plastic_yellow, rubber, rock, concrete, dirt, wood, dark_wood, grass, glass, dark_glass, water, hot (glowing orange), lamp (emissive), crack,
  facade, velvet, foil, pastry, hickory (tool-handle wood, grain along Z), forged (dark mottled steel), matte_alu (bead-blasted: rivet heads
  read by shading, not mirror highlights), asphalt (fine dark grain), rust / brick / corrugated / painted_steel (photo PBR sets tex_rust,
  tex_brick, tex_corrugated, tex_paint_metal; procedural colour without them), galvanized (zinc spangle cells), cast_iron (near-black pitted).
  `color` overrides the base colour. The planner picks a variant per kind when the plan names no material (`MAT_VARIANTS`, by prop id: pipe
  steel/galvanized/rust/copper, cylinder, sheet, door, spring, box, manhole = cast_iron) and has props barrel, beam (girder), wall.
- **Actions** (window `at` = fraction of the beat, default [0.15, 0.85], eased): show, hide (instant), move (`to` or `by`), rotate (`to`/`by` degrees),
  scale (`to`), spin (`turns`, `axis`, optional `by` travel = unscrew), squash (`amount`: shorter in Z, fatter in XY), grow (from nothing along `axis`),
  appear / vanish (scale pop), open (door swing, `amount` degrees), shake (`amount`, `axis`; ends where it started),
  loosen (a nail/screw/nut working loose: stick-slip creep along `by` (holds, then slips, faster towards the end), `turns` about `axis` tied to
  the creep like a thread backing out, buzz of `amount` and a precessing tilt of `wobble` degrees that both grow; ends at rest exactly at `by`;
  curve in `scripts/blender/motion.py`, self-check `python3 scripts/blender/motion.py`; the planner's slide_out / unscrew compile to it), glow / cool / color (per-object
  material keys), play (character clip `anim`, e.g. Man_Walk, Man_Punch, Idle). A plain action keys only its own channels (move = location,
  rotate/open = rotation, spin = rotation (+ location with `by`), scale/squash/grow/appear/vanish = scale), so two actions in one window
  combine (roll = rotate + move + spin; before 2026-11-30 the second one re-keyed the first's end state at its start: a rolling barrel jumped
  out of frame on the first frame).
- **Verb -> action** (`VERB_ACTIONS` / `VERB_POSES` in plan.ts): a line the LLM left static (`action: none`, hero pose idle) gets the action
  of its narration verb (+ MUST SHOW note): works loose -> slide_out, cracks -> crack, vibrates -> shake, flattens -> squash, expands ->
  swell, falls -> fall, rolls -> roll, pressure -> arrows, stress flows -> flow, heats -> glow, ...; "you sprint" -> run, "you jump" -> jump.
  Negated verbs ("it can't fall in", "nothing snaps") and hook questions count nothing; a hero line only gets a pose. Verified with stills
  (scratch plan, all lines `none`): girder crack grows, barrel rolls across the frame, pipe shakes with marks, tank swells, cover spins.
- **Cross-sections**: big parts (box/plane/mountain/tube/building) are cut in the shader (free per frame: the inside back faces are drawn as one flat
  cap); small parts get a live Manifold boolean (a true solid cap face in front of hole walls).

## One world per video (2026-11-30, user: "elements make no sense, no unified mood")
- Root causes of the s3-spices "boxes on a grey void" render: the vocabulary had no food / trade / kitchen props (the planner could only say
  box / device / sheet), the lint did not check that every line has a beat (9 beats for 11 lines), `studio` = a grey cyclorama, a new place +
  a new light every beat, and the planner could silently fall back to the local 7B (the log line "local LLM" was hardcoded, so which model
  planned it is unknown). Now `planEnv()` requires a cloud provider and sets `LLM_NO_LOCAL=1` (`BLENDER_PLAN_LOCAL=1` forces local).
- `plan.world` (WORLDS in plan.ts): `medieval_kitchen`, `workshop`, `hangar`, `street`, `mountain`, `bunker`, `studio`. A world = one stage for
  every set (sets are corners of the same place), a prop kit (the only kinds allowed), one light mood (MOOD) for the whole video. Beats differ
  by camera only; the per-beat light switch is gone; the "3rd line in one set" rule is comedy-only. Comedy (hero) plans are exempt.
- `lintPlan(plan, lines)`: no world / a 2nd stage / a prop outside the kit / a MUST SHOW noun (NOUNS: "scale" -> balance, "coins", "map"...)
  that is not the line's focus/also/target / a beat of only primitive shapes = errors sent back to the LLM. Action `still` = static on purpose
  (a `none` gets the narration verb: "lifts a cloth" lifted the meat, "open book" spun the book).
- `medieval_kitchen`: closed stone `kitchen` stage (flagstone floor, castle-stone walls on three sides, plank ceiling + beams, hearth with a
  fire and a flickering point light, window, shelf of clay jars; camera distance capped to stay inside); props meat / ham (spoiled = id
  "spoiled"), bread, coins, pile (pepper / salt / cinnamon by id), sack (id "pepper" = full), jar, map (dotted route India -> Europe, grows
  sideways = unrolls), balance (first prop "on:" it sits in the sinking pan), book, fire + Poly Haven pot, goblet, candle(abra), lantern,
  chest, cask, basket, bowl, plate, board, jug, bucket, stool, apple, onion, books, ship, table, long_table (two tables). Stacks nest
  (sack on balance) and things on one table stand side by side by width.
- s3-spices stills (preview, hand plan `episodes/s3-spices-were-not-used/blender/plan.json`): one warm stone kitchen in every beat; chest,
  goblets, cask, coins, brass scale, hearth read well. Weak: meat cuts look like smooth stones, the map is pale and simple, the salt heap looks
  like beads, the pepper jar is a plain clay pot (nothing says "pepper"), the wide hall shot makes the table tiny, no people (the low-poly
  Quaternius figures clash with the PBR room, so the cook / noble / physician lines are told with objects only).

## Street world (bl-manhole, 2026-11-30 late)
- `street` stage is real size in metres: worn asphalt (patches, hairline cracks, far-lane puddles, `worn_paint` markings), granite kerbs,
  `paving` sidewalks, procedural `facade` buildings (brick / tinted `plaster` photo PBR, plinth, string courses, cornice, framed windows with
  sills and reflective glass, shopfront with door, awning, sign), metre lamps. Toon specs skip the cracks.
- Golden-hour mood: sun 11 deg from the left (rotation 195), strength 16, warm; AgX High Contrast; `venice_sunset` HDRI for light and
  reflections (the default hangar HDRI lit the street evenly = flat); the stage fill is cool, the key weak.
- A `person` "in" a shaft in a realistic world is implied (hard hat, glove on a rung, work lamp); measuring arrows "on" a shaft run side vs
  diagonal from its corner; catalog `keep` picks objects of a glTF by name (one of Poly Haven's two hydrants).
- Comedy gags added: `bounce`, `tumble`, `stretch` (verbs boing / somersault / yanked).

## Comedy track (ref G, docs/REF-G-COMEDY.md): same planner, same renderer
A plan with `"hero": {"asset": "human"}` (style.shape `backfire_chain` tells the LLM; hand-written: `episodes/cg-flight/blender/plan.json`,
then `npx tsx src/blender/cli.ts cg-flight --recompile`) compiles to a `toon` spec:
- **one recurring character** (Quaternius `human` mannequin) moved between sets with `place` (instant jump on the line's first frame, while the
  camera whips; vector/constant keys so the hold before it does not drift). Per line `hero: {pose, near, how, go, arc, turn, state}`:
  pose idle|run|walk|jump|fall|punch|work (clips of the rig), how beside|front|on|in|hang|swim, `go` = travel in metres, `arc` = jump height,
  a hero on/in/under a vehicle that `drive`s / `fly`s rides along. `focus: "hero"` frames him.
- **state props** on the head bone (`props: [...]` on the asset, object ids `hero_<prop>`, hidden until shown, kept to the end):
  `spiral_eyes`, `headband`, `wet` (drops).
- **props**: car, boat, ferry, port, bed, helicopter, suitcase (CC0 assets), bike (procedural `bicycle`), crowd (CC0 Quaternius `man` / `woman`
  figures on a jittered grid, each with its own height, shirt / trousers / skin / hair (never the hero's blue), +-30 deg facing,
  Man_Clapping / Jump / Idle at its own phase and tempo; asset `recolor` on an object overrides the catalog's),
  splash (droplets on ballistic arcs from the rim, stretched along their flight, plus mist; glass drops render as dark dots in Eevee,
  matte pale-blue reads as spray; action `splash`, on a hero line it splashes where he lands), gauge (+ `<id>_needle`, action `needle`), sign (3D text),
  phone / card (upright slab with `text`: lock screen, passport). `place: "air"` hangs a prop above the set's tallest prop.
- **stages** `room` (interior corner with a window) and `water` (sea/river surface + quay); a hero plan gives every stage >= 6 m.
- **toon look** (`"toon": true`): no photo textures / wear / grain / handheld; ink outline = inverted hull (solidify, flipped normals, black
  back-face-culled material) on every non-stage mesh. Freestyle was tried: minutes per frame on the airliner; the skinned character and
  bone-riding props get no hull (split normals burst into black shards).
- cg-flight stills (preview, 2026-11-30): phone lock screen reads, swim with spiral eyes + wet drops, hang under the crane hook, heli over the
  city, fall onto the luggage cart. Open: the rig has no sit / wave / arms-up clip (bike = standing on it), no pose for "knees to chin";
  wide aerials make the hero tiny; the ferry/port models are plain; no captions/stickers checked over the render yet.
- 2026-11-30 pm: phone inserts are `close` (line 20 was macro), the cart line (15) is `wide`; a `wide` shot with `focus: "hero"` now frames
  ~4 m around him (hero + what is behind) instead of 45 % of the stage width (on the runway stage that was 125 m away: a dot).
- Gates after the cg-flight "chaos" verdict (lane C, 2026-11-30 late). The clips had the plain white `human` mannequin (rendered before the
  `man` switch), two `card` beats ("LIGHTS ON", "PASS PORT" filling the frame) and grey blank frames: every whip between far-apart islands
  flew through empty sky (signalstats: 9 frames with Y range < 10). Now lint errors (the planner retries; a kept plan / `--recompile` refuses):
  `hero.asset` other than `man`, any prop on the `human` model, a model not in assets.json (the planner no longer swaps it silently), a
  `card` / `sign` as a line's focus, a phone in macro or without `text`. Compile: the hero is always `man`; a jump to another set is a hard
  `cut` (no whip through the void). build.py stops when a catalog `recolor` matches no material (white figure). `hero.near` counts as shown
  for MUST SHOW.
- Comedy prompt: one place for the whole chain (`EXAMPLE_COMEDY`, bus-stop corner in the street world); the multi-stage advice is gone.
- Comedy look: a hero plan with a `world` compiles like any world plan (MOOD + the world's extras: golden-hour street = sun 11 deg x16,
  `venice_sunset` reflections, AgX High Contrast, PBR textures and wear); `toon` + flat cartoon daylight only for a legacy plan without a
  world (lint rejects it). Stills (preview, EXAMPLE_COMEDY compiled with 7 dummy lines): textured brick street with long warm shadows, the
  blue-shirt `man` hero, spiral eyes + spark stars read. Weak: the splash crown is matte white tubes, the crowd is grey capsules pressed
  against the hero.
- A hero `near` a crowd without `how` stands in front of it (the close shot now shows him clear with the cheering people behind, before a
  crowd member cut into him). Tried and dropped (not visibly better): splash as glass (read as chrome) or half-transmissive spray (noisy,
  same white tubes): the crown geometry (18 thick jets) is the problem, not the material.
- Quality pass 2026-12-01 (c8/g0-comedy-grid.png -> g2-comedy-grid.png): the launch line's beat middle was an empty street (he shot up at
  0.4 and was gone for the second half). Now crouch 0.42-0.6, stretch, shoot up 0.66-0.86: he leaves the frame just before the cut. A launch
  beat carries no `focus_id` (leaving the frame is the gag); a hero-focus beat's box rides with `hero` (mid-beat check). Still weak: the
  overhead bus line (line 6) shows the bus small from 44 m.

## Animation with weight (A4 #18, 2026-11-30)
- Action `ease: "weight"` (move / rotate / scale / squash / appear / grow / open): baked per frame from `motion.weighted`: anticipation
  (backs off by `antic`, default 0.12, in the first 20 %), a fast action overshooting by `over` (0.12) at 65 %, a damped settle onto the
  target. appear / grow skip the anticipation. The planner uses it on lift, tilt, open, appear, swell, squash, drive (the riding hero
  gets the same curve), the gauge needle, and the squash / stretch / launch gags (launch = crouch, then stretched as he shoots up).
- Reaction hold: a hero line's gag actions are squeezed so they end >= 0.4 s before the line ends (he freezes in the payoff).
- Secondary motion: object `follow: <id>` rides on that object's location through a damped spring (`motion.follow`): it trails the
  start, swings past the stop, and leans with the lag (half the lag angle about its origin). The planner sets it on a prop `on:` a prop
  that moves (a barrel on the bus leans back as it pulls off, forward when it stops).
- Stills (EXAMPLE_COMEDY variant, preview): squash = stretched up -> blurred squash -> pancake hold -> pop; the barrel on the bus leans.
  Open: the car still drives through the crowd placed in its path.

## Camera grammar (A4 #17, 2026-11-30)
- A line whose action (or an `also`) reveals something (appear / grow / drop / swap) pushes in: `drift` 0.25 (dolly 25 % closer over
  the line); a wide shot orbits slowly (`orbit` 16 deg); a hero gag line in the same set whips in (sets still hard-cut); every preset keeps
  drift + orbit, so no shot is static.
- Depth of field per shot: `shot.fstop` (blended across glides; spec `fstop` is the default): the planner gives close 1.8, macro 2,
  medium / dutch 4, low / section 5.6, wide / overhead 8 (close shots blur the street, wides stay sharp).
- Motion blur: the shutter opens to 1.0 for +-0.2 s around a whip (0.5 otherwise, `shutter`).
- Stills (EXAMPLE_COMEDY variant): phone pops in + push-in with a soft street behind, wide orbit sharp, whip frame smeared.
- Spec-level check (`cameraGrammar` in spec.ts, 2026-12-01): **error** = a beat static for > 1.5 s (camera under 1.5 deg/s of orbit + rise
  + dolly, 1 % = 1 deg, no `intro`, and a gap no moving prop action covers); **warning** = a beat that opens on a prop action (it starts
  < 0.45 s in, inside the glide) but glides in. compilePlan repairs both: a slow camera gets enough orbit, a line opening on a prop action
  cuts on it (also with cutSec 0; a hero clip switch does not count). planSpec retries on the errors; `cli.ts --recompile` prints both.
  All recompilable episode plans pass (bl-rivet / bl-window plans no longer parse); stills c5/grammar-sheet.png, grammar.mp4-010.5.png.

## The verb happens on screen (2026-12-02, QA mute test: s3-coins 1/10, "a wand hovers above coins, no visible change")
- Vision self-heal (vision.ts) looks at each beat's 15 % and 85 % preview stills side by side. Besides "does it show <MUST SHOW prop>", a line
  with a narration verb or a planned action (`changeLine`: not a hook question, not `still`) is asked "does an object visibly change the way
  the narration says, not only the camera?". A no = `no visible change`. Round 0 gives the beat the verb's action when the plan has another one,
  else one shot closer. Round 1 shoots from the other side. vision.json `asked` shows "...; change: <line>". Twice the stills per beat (~20 s per round on preview).
  The two stills go to the VLM as two images ("image 1 = START, image 2 = END of the SAME shot"). Side by side in one picture, llama-4-scout read
  them as two objects ("two scales, one balanced one tipped" -> changes: false). Office plan re-check: 5/8 pass with correct reasons ("blocks
  grew taller in sequence", "scale tipped right side down", "bundle of money appears on piggy bank"); the 3 failures really are static
  (a calculator glow, a pocket-watch pulse, a tiny paper). selfHeal over 3 rounds took 521 s on the old single-image version (c9/heal.log).
  A line with no verb gets its focus kind's natural change first (`KIND_CHANGE`: a stack grows, a door opens, a spring squashes, a nut
  unscrews, the Moon orbits, a beaker drips...).
- Engine lines that name a stroke (`STROKES`: sucks in / squeezes / fires / exhaust) show only that half turn, slowly (crank `phase`). A
  section on the see-through engine becomes a plain shot.
- `inspect` (check / examine / look closely / "you see"): the CC0 magnifying glass lies on its side (rot Y 90, handle to -X), and its lens
  glides in from the left and holds on the thing's centre, so the rim frames the detail. Upright, its black handle stood in front of the coin.
  s3-coins replan check (groq): every line with a verb passes ("coin tipped over, metal shavings scattered", "right pan of scale rises",
  "stack tipped over, coins scattered"). Stills c9/lens-grid3.png.
- Nothing ends up floating or sunk: a `lift` of anything up to 2 m tall is set down again at 90-99 % of its line. A `fall` drops down a
  shaft / manhole only; off something it slides past the base's edge and lands on the floor (straight down it went through the table); on the
  floor it topples away from the camera (before, a crate on the floor sank 1.5 m into the ground). Stills c9/fall-grid.png.
- s3-why-airplane-windows (first real one-click 3D run, mute 4/10), fixes checked on its plan.json with stills (c9/win0.png -> win6.png):
  - cracks: thick dark line with a red-hot emissive core (crack `glow`), grown over 12-75 % of the line, from the panel's FRONT hole corner
    towards the camera (-45 deg); a panel close / macro on a crack line frames the hole corner and the whole crack (before: a thin black line
    off the panel's edge out of a tiny dark hole);
  - a crack on a rivet / nail / screw `in:` a sheet = three glowing cracks radiating across the sheet from it (before: a crack bar floated
    over a giant rivet head);
  - a crack on an airliner = it breaks apart behind the wing (`split` front / back halves drift apart nose- / tail-down), then is whole again;
  - stress `arrows` on a panel / sheet: four big orange arrows push in from its corners onto the hole's corners; `flow` lines are 2x
    thicker and bright blue;
  - a swap between two of one kind (square -> round panel) happens in place (shown at its own spot it was off screen: an empty floor);
  - an arrow is never a line's focus (repairPlan moves the line to the neighbouring subject with action arrows); no section of things
    with no inside (arrow, sign, coin, paper...); no low shot of flat things (FLAT_KINDS: panel, sheet, map, paper, cover...);
  - no set dressing behind flat things (a green cart filled every overhead of the panel); a panel's focus box is its real 0.7 w depth
    (the square box kept the camera far);
  - an airliner on a wide: 3/4 front view (yaw +-62), no pull-back, fills >= 32 % of the frame height (side-on it was a toy in the hangar);
  - crack effects radiating from a rivet (`_fxN_j`) leave with their prop like the other cracks.
- After any build.py edit, render one still per stage preset (smoke test; a comment once swallowed the workshop and runway light rigs).
  blender.test.ts now asserts every preset has its rig.
- Shaving = a file rasping (repairPlan `SHAVE`: shave / scrape / rasp / clip off / file down, active voice; "was shaved" stays a state). The file
  (added from the kit) lies flat across the coin's top rim, makes 3 strokes along it, then pulls back and up. Silver (or gold) filings grow below,
  and at 60 % the coin swaps to its clipped twin (shaved flat on top). The next line finds the whole coin again. Stills: scratchpad c9/rasp-grid3.png, co-grid.png.
- State change inside the shot (coins): "mints added ridges" (`RIDGED`) = a smooth-rim twin (`count: 0`) until 45 %, then reeded. The first
  DAMAGE line on the clipped coin = whole until 45 %, then clipped. A clipped coin's macro frames the whole coin, not the edge-on rim (the flat is
  on top). The clipped face rims are shaved too, and the facet is exactly the flat's chord (c9/co2-grid.png, co2-top.png).
- Lab verbs (s3-parfume mute test: "abstract shapes"): `drip` (mixes / pours / drips / blends / adds oil) moves the dropper over the beaker
  for the line; three drops fall and a tinted layer grows on the beaker's liquid (the shot frames the dropper tip too). `evaporate` (released /
  evaporates / vapour / diffuses / wafts) grows three wavy tinted wisps with arrowheads up out of the thing's top (flowlines `wave`, standing,
  anchored while they grow). A volumetric column was invisible on the white lab wall. Stills c9/lab-grid3.png, lab-grid5.png.
- Depth of field covers the subject: `dofStop` = the f-stop whose DOF (circle of confusion 0.03 mm) spans half the subject's depth, max f/22
  (a 14 cm beaker close at f/5.4 from 0.5 m had 1 cm sharp, so the whole frame read blurred). Small-object closes now land near f/22.
- Bench engine (`engine` in the workshop / hangar / studio kits, for how-it-works topics) is a one-cylinder 4-stroke model: glass bore, chrome
  piston, rod, crank web + pin, blue intake / red exhaust valves, spark plug, flash. Its lines run one cycle: the `crank` action is baked per frame
  in build.py (slider-crank: piston on the bore axis, rod from pin to piston, valves dip in strokes 1 / 4, the flash shows in the power stroke).
  Still c9/eng-grid2.png.
- World `office` (stage `office`: walnut desk, plaster wall, a window of evening sky, a book shelf, a picture). It is for money / savings / bills /
  paperwork / pencils. Strong words: savings, invest, interest, loan, debt, budget, tax, credit card, piggy bank, retirement, 401k, subscription,
  bills, pencil, desk, inflation; weak: money, dollar, cash, price, bank. New procedural parts: piggy_bank, banknotes, calculator, pencil,
  paper, envelope, plus `chart` (four bars on a card) and the CC0 laptop / desk lamp. Actions: a chart's line raises its bars one after another
  (weighted overshoot); a piggy-bank line drops a gold coin into the slot and the pig swells; a pencil close / macro frames its graphite tip.
  Stills c9/money-grid2.png, office-wide.png.
- Office planner run (groq, compound-interest script, c9/pm-grid3.png): world office on the first answer, lint 0, grammar 0. Fixes from its stills:
  a coin stack that grows again gets taller and stays taller (x 1.4 per line; a seen stack's grow was a pulse). A chart / piggy bank on an
  appear / grow line is never hidden (the pig was gone all video). Things up to 1/4 as tall as wide count as flat for the framing (the camera sat
  inside a 3 cm stack of bills). An arrow prop counts as an occluder (one covered a pocket-watch close). A balance's `tilt` tips its beam
  (twins at +6 / 12 / 18 deg) instead of knocking the whole stand over. The office wall is 2.5 w tall, so no sky shows above it.
- World `space` (stage `space`: no floor, a sphere of 2700 tinted stars with a denser band, one hard white key from the side). It is for moon /
  sun / planet / orbit topics; strong words: moon, the sun, planet, orbit, solar, lunar, galaxy, astronaut, "in space". Props are not to scale:
  a 1 m `earth` (procedural oceans, green / tan continents, polar caps), a 0.3 m `moon` (cratered), a 1.6 m white `sun` (emissive + bloom, white
  on purpose). The Moon rides a hidden pivot at the Earth's centre, so `orbit` (orbits / circles / revolves) turns the pivot a third of a circle and
  the shot frames the orbit. Space shots keep f/11+ so the stars stay points. No wear pass on planets. Still c9/space-grid2.png.
  Planner run on sc-moon2 (12 lines, groq, c9/pmo-grid4.png): the kit is only sun / earth / moon (arrows were the focus of 5 lines, a gold ball sat
  on the Earth). The Moon orbits on the side away from the Sun (in its glow every moon close was a white disc). One orbit is one whole turn, so the
  Moon is back where the next close-up looks. Its loc stays world while compiling and becomes pivot-local at the end. In space, a `none` Moon orbits
  and a `none` Earth spins.
- Lightning (`strike`: lightning / thunderbolt / struck by): a jagged blue-white emissive bolt (crack part, rot [90, 90, 0]) drops onto the
  focus's top, with a point-light flash, at 30-40 % and again at 78-90 %, so the 15 % / 85 % check stills differ. An outdoor video with storm words
  (`STORMY`) gets the `STORM` mood: a dark cool sky, sun x 0.1, exposure -0.4 (never near-black between bolts: mean luma 37-46). Still c9/storm-grid2.png.
- Fetched models with see-through materials (transmission, or alpha-blend with a black base) rendered black in Eevee. The Objaverse
  perfume_bottle was a black box with its insides showing. build.py `load_asset` swaps those for our `glass`; a mostly-opaque "liquid" becomes
  pale amber glass. Lab planner run on the s3-parfume lines (groq, c9/ppf-grid.png): drip, evaporate, swell and glow on real lab things in
  one tiled lab, no abstract shapes.
- Live check on the old s3-coins plan (Groq vision, 3 min for 11 beats): beat 2 (rasp) "knife shaving metal from coin edge" OK. Lines with no
  physical verb (debasement, money supply, Newton) still fail `no visible change`, as in the mute test (honest gap).
- A vehicle that drives / flies off is shot down its path (yaw -78, distance grown until the moving box and the hero fit). Side-on, the comedy bus was a
  dot on an empty road from 63 m (c9/bus-grid3.png vs bus-grid5.png). Its focus box stays on the vehicle and rides with the move.

## What makes a good 3D beat (2026-12-01; `GOOD_BEAT` in plan.ts, the planner prompt carries the same list)
1. **One subject.** The focus is what the line is about and fills the frame on close / macro, never bare floor or a wall.
   Enforced: every compiled beat carries its `focus` box; `cameraGrammar` errors when its centre leaves the frame or a lens >= 85 mm
   shot covers < 5 % (`focusErrors` / `screenCover`); compile first re-aims at the box centre from the preset fill distance (flat: looks down).
   Checked at the start, middle and end: the box rides with `focus_id`'s `move by` actions (`focusAt`), so a focus that hops away and back
   fails mid-beat; compile frames the whole path. A lift of something taller than 2 m rises 0.3 x its height (bl-bunker 6: a 10 m building
   lifted 10 m left a medium shot empty; stills c8/t1-bunker-grid.png vs t2-bunker-grid.png).
   Hero-object framing (`HERO_FILL`): the focus fills >= 35 % of the frame height on medium / dutch, >= 20 % on wide (height = the vertical
   through the box centre; a flat thing: its whole box); the camera moves in and the aim point slides towards the focus by the same ratio.
   On wide only for a focus >= 0.25 of the set width (the airliner, not a nail: wide stays the place); not on comedy hero beats.
   A cutaway of a flat sheet / panel frames its hole edge on the cut line from 42 deg (not a level edge-on sliver), the floor is not cut
   under it, and its `flow` stress lines are cut with it. bl-window: c8/w0-window-grid.png (airliner a sliver, cut panel unreadable) vs
   w3-window-grid.png (airliner fills the medium / wide, beat 5 = cut panel with blue lines bending round the hole; plan line 5 `flow`).
2. **Nothing in front of it.** A tool + gloved hand is on screen only in the lines that use it; a long-lens shot swings round the focus until
   no tool / glove, worker or hero sits on the camera ray (a section keeps yaw 0 and looks down instead); a crack leaves with its prop.
3. **It moves.** Every line has an action on the focus or a reveal a muted viewer reads; something already on screen pulses, it does not
   pop out of nothing again; a sheet flexes and settles, it never ends up on edge.
4. **Read the shape.** Flat things (sheet, panel, map, cover) from >= 42 deg; two sheets laid on each other are painted top over primer
   green (the layer reads); a set rivet's tail bucks under the sheet; big things in close-up are their surface (an airliner close = window belt).
5. **Show the invisible.** Stress = hot spots at a square hole's corners (glow on a sheet / panel), flow lines, cracks; pressure = arrows;
   one hole holds one fastener at a time (nail -> bolt -> rivet take turns); panels carry rivet rows.
6. **One world, varied camera.** One stage and light per video; variety by shot and corner, never the same shot twice in a row; the opening
   line flies in from 3.5x (intro) and is the strongest image. Depth of field scales with subject size (f-stop x 0.3 m / size, max 8x).
Source: old hand-made bl-rivet / bl-window `spec.json.bak` vs the migrated specs (stills scratchpad c7/old-*-grid.png vs s3-*-grid.png).

## Plan quality run (2026-12-01, groq, temp copy c5/plan/, episodes untouched)
- bl-manhole 3 answers: 6 / 14 / 2 lint; bl-bunker 3 answers: 3 / 1 / 6. Recurring: "on:/in: must name a prop of its own set" (6),
  MUST SHOW "mountain" on lines that only mention it as context (6, bunker in world mountain), MUST SHOW person (3), an answer with one beat
  for 13 lines (1), props outside the kit (device caliper, box weight tag).
- Fixes: `repairPlan` (planSpec, before compile + lint) moves a prop placed on / in / under a prop of another set to that set and drops
  sets left empty; in world mountain a shot wider than close counts the terrain as the mountain. Re-lint of the same answers: bl-bunker
  3 / 1 / 6 -> 0 / 0 / 0, bl-manhole 6 -> 5 (person, a set no line focuses), 2 -> 2. Camera grammar: 0 errors / 0 warnings on all.
- Still grids (preview, one beat-middle per beat): c5/bl-bunker-grid.png, c5/bl-manhole-grid.png. Open issues: the planner picked world
  mountain for the bunker (the cave beats play on grass); the `mountain` prop next to a building reads as a sand heap; a section beat in a
  mountain set went dark; manhole beats read well (round cover, hole, worker, crowd).

## Plan fixes after the quality run (2026-12-01, stills in scratchpad c6/)
- World choice is deterministic first: `worldFor(lines)` (plan.ts WORLD_WORDS) scores the narration + MUST SHOW words per world (strong
  word 3: bunker/cave/tunnel, kitchen/cook/bread, plane/jet/fuselage/hangar, street/city/manhole/bridge/road, workshop/tools, lab/studio,
  forest/log cabin/wildfire; weak context word 1: mountain, shelter, rock, car, nail...). A strong winner is passed to the planner as
  FIXED (the prompt lists only that world) and `lintPlan` fails a plan whose world contradicts it. bl-bunker re-plan (groq): world
  bunker on the first answer, every beat in the cave (c6/w1-bunker-grid.png; was grass + mountain in c5/bl-bunker-grid.png).
- The `mountain` prop (a smooth ico massif) read as a tan sand heap next to a building: it is in no kit any more (the mountain stage is
  the terrain; the lint's "wide shot counts the terrain as the mountain" hack is gone with it). Rock on screen = cliff / rocks / boulder
  (CC0 scans), now also in the bunker kit for "a mass of rock". Still c6/w2-rock-grid.png: cabin wide, cliff low, boulder medium.
- The c5 "dark section beat" was beat 4, a macro on an arrow whose camera sat inside the 400 m mountain prop (re-render of that plan:
  c6/w3-oldsection-grid.png); it is gone with the prop. Still, every section beat now gets its own key light (compilePlan: a point light
  up-left of the camera, energy 80 x distance^2, hidden, shown on the beat's first frame, hidden on its last): c6/w3-cut80-grid.png vs
  c6/w3-cut-nokey-grid.png (the cutaway beat lifts, the beats around it are unchanged).
- `repairPlan(plan, lines)` (planSpec and `--recompile`): a line whose MUST SHOW names a person (person, worker, man, people, crew, he,
  she, they) or whose narration does (same words without "they": in narration "they" is mostly the parts) gets the hero (comedy) or a
  worker (`actor: person`, kits with a person), a close/macro opens to medium/low/dutch (not the neighbours' shot); a crowd counts as
  the person; a set no line focuses is dropped with its props. Prompt says both. Re-lint of the c5 bl-manhole answers: 6 -> 2 (only
  props outside the kit left), 2 -> 0. Still c6/w4-manhole-grid.png (answer 3): the worker is in frame on the lift / fall / roll beats.
- `src/blender/migrate.ts` (`npx tsx src/blender/migrate.ts <id>...`): old plan.json -> today's Plan (world from the script words when
  the old one is no world, e.g. bl-window's "sky"; one set on the world's stage; every prop in a set; one beat per line; no shot twice in
  a row; a MUST SHOW kit thing the plan never had joins the line in "also"; then repairPlan), keeps plan.json.bak / spec.json.bak and
  recompiles spec.json when the lint passes. bl-window migrated (world hangar, + arrow prop); bl-rivet never had a plan.json (its spec
  was hand-tuned), so a 12-beat hangar plan was written by hand (lines 11/12 `still`: the verb table read "Sink the heads" as fall and
  dropped the airliner through the floor). Both pass `--recompile` (lint + camera grammar). Stills: c6/w5-window-grid.png,
  c6/w5-rivet-grid.png. compilePlan: a prop driven `in:` a base is aimed above the base (a macro camera sat inside the sheet: black).
  Honest: the recompiled specs are far plainer than the hand-tuned ones (spec.json.bak: cutaway bay in the wing, fuselage section,
  panels with holes); bl-rivet's bench is 1.8 m with every part on it, so the gloved hands of the hit / weld lines stay there and fill
  the later macros (beats 2-4, 7, 9-10). Next: hide an actor hand outside its own line, spread the bench props.

## PBR variation per world kit (A4 #19, 2026-11-30)
- `WORLD_MATS` (plan.ts): each world's palette for its generic kit props, picked by prop id like `MAT_VARIANTS` (which stays the
  fallback): bunker = rust / painted steel / galvanized, studio = clean white / matte alu / chrome, hangar = painted steel / galvanized,
  workshop = wood / brass / copper, street = painted steel / rust / yellow plastic, brick / plaster walls.
- build.py, every textured / worn material: the object-space texture coordinates get a per-object offset (Object Info random) and the
  colour a small per-object hue / saturation / value shift. Stills (bunker, 5 barrels, A/B): before the three rust barrels showed the
  same stain at the same spot; now each has its own pattern and tone.

## Kit depth per world (A4.19, 2026-12-01)
CC0 models each world's kit can place (PROPS kind -> catalog asset; new ones marked +, real sizes measured in Blender; stills
c4/kit-wide.png, kit-medium.png, kit-thumbs.png; the rest of each kit is procedural parts in build.py):
| world | CC0 models |
|---|---|
| medieval_kitchen | table, crate, brass_pot, goblet, candle, candelabra, lantern, chest, cask, basket, bowl, plate, board, jug, bucket, stool, apple, onion, ship, books, + pomegranate, spinning_wheel, hatchet, ceramic_pot |
| workshop | crate, + vice, hand_plane (kind hand_plane), handsaw (saw), oil_can, hand_drill |
| hangar | man (worker), + welding_cart (welder), tool_cart, gas_tank, hand_truck, ladder |
| street | car, hydrant, road_barrier (barrier), helicopter, man / crowd, + street_lamp (lamp_post), utility_box, trash_bag, tyre |
| mountain | man, + boulder, log, mossy_rocks (rocks), tree_stump (stump), rock (cliff) |
| bunker | crate, man, + ammo_box, generator, jerrycan, gas_tank |
| studio | (none before) + multimeter, circuit_board, bulb, pocket_watch |
Download: `npx tsx src/blender/assets.ts` (skips what is cached). Dropped candidates: see scripts/blender/ASSETS.md.
MUST SHOW words (plan.ts NOUNS): each new kind is recognised by its everyday words (drill, clamp/vise, sawdust, weld, trolley, propane,
dolly, street light, trash, tire, ammo, fuel can, circuit/chip, clock...), so the lint wants that prop on screen. Catalog `"rot"`: a rest
pose applied before the height fit; hand_drill `[90, 0, 90]` lies on its side (it stood on its bit tip), height 0.125 (still c5/drill.mp4-001.5.png).

## Demos (scripts/blender/demos/)
| spec | ref | length | render | contact sheet |
|---|---|---|---|---|
| rivet.json | C: nail -> screw -> weld -> rivet -> flush rivet -> plane (22 beats) | 65.6 s | see below | |
| bunker.json | E: tunnel + door, cutaway with side tunnel and blast, building on springs (3 beats) | 15.9 s | | |
| cabin.json | A: log cabin wrapped in foil, worker stapling (Quaternius character), smoke column, forest (3 beats) | 9.6 s | | |
| phone.json | F: phone on a stand with a screenshot, dark desk, lamp, velvet rope, croissant, drawer of cables (4 s glide) | 4 s | | |

End-to-end test episode: `bl-rivet` (12 beats, 37.5 s, hand-written fix_chain script, style.format 3d, cutSec 0): spec in
`episodes/bl-rivet/blender/spec.json` (hand-tuned from rivet.json; mute-story pass: the work panel sits in a cutaway bay carved into the
airliner's left wing (`bay` box with `carve: "plane"`, plane rolled 5.16 deg so the wing top is flat at z = 0.3), so every close-up has the wing,
fuselage windows or sky behind it; opens on the whole plane and zooms in, ends by pulling back out), clips `episodes/bl-rivet/blender/beat-01..12.mp4` + `assets/stock-cache/blender-bl-rivet-NN.mp4`.

Render speed (M1 Pro 16 GB, 1080x1920, 16 samples, motion blur, measured): bl-rivet 37.5 s in ~17 min (~1.1 s/frame = ~27 s per video
second); phone 2.5 s/frame, cabin 1.9 s/frame, bunker 3.1 s/frame (mountain + 320 trees). `--preview` (540x960, 8 samples): bl-rivet in 4.5 min.

## Honest gap to the references
- Assets: refs use detailed game-engine assets (photoscanned pines, crumpled foil sheets, real vault doors, realistic people). Ours are procedural
  primitives + a few CC0 models: clean but toy-like; trees are stylised cones, people are low-poly Quaternius.
- Lighting: Eevee with sky + sun + screen-space GI reads clean but flatter than the refs (no baked GI, weaker contact shadows); volumetric smoke is a
  soft column, not a billowing pyrocumulus.
- Camera: one continuous path with glides/whips works; the refs' hand-tuned framing per shot is better than our per-shot-type defaults.
- LLM-planned scenes (planner v2, 2026-11-30): every set now stands on a stage with its own light rig, tools have a hand or a worker, effects
  (crack, flow, arrows, sparks, shake) are automatic. Tested on bl-manhole / bl-bunker stills: staging and grounding are usable, but the model
  still makes semantic slips (a "ruler" as a phone, a building stacked on a building, a swap that hides the cover it needs later) and cannot
  express multi-step choreography (cover turned on edge over the hole, caliper rotating). Best results: plan, fix plan.json by hand,
  `--recompile`, check `--preview` stills, then edit spec.json for the hero beats.
- Readability lessons from the mute judge (bl-window v1 scored 1/10): emissive lines + bloom read as "neon"; a crack stretched in Z stands up like
  a black figure ("a person runs along neon lines"); white panels floating in the sky read as abstract shapes. Matte coloured lines with
  arrowheads on a lit grey panel on a studio stage, and a surface crack (`depth: 1`), read as what they are.
- bl-window v3 (2026-11-30, 6/10 before): panels lie on a hangar floor with rivet rows, the cabin is a fuselage section with windows
  (3/4 view, not end-on: end-on read as "a spherical chamber"), air arrows point out when it swells and in when it shrinks (sampled at 15/50/85 %),
  pull arrows at the panel ends, the Comet line shows a red-white fuselage roof with a square window and a crack, "no crack" shows the cracked
  square panel above the clean round one. Vision now says "aircraft fuselage with rivets and square window, a crack spreads" (line 9). The judge
  score is still open (Groq free quota ran out mid-run); beats 6 and 11 are still described as "static": bigger shakes / shakelines next.
- 2026-11-30 pm: bl-window beats 6 and 11 re-rendered (only their frames deleted from `blender-final.mp4.frames` and re-rendered with
  `--frames`, then the cli encodes + cuts): the shakelines use `loosen` (buzz + a precessing 9-12 deg tilt: they visibly lean in every still),
  the two panels in 11 a wobble-free `loosen` buzz. A wobble on the panels was tried and dropped: the flow lines / arrows / hot dots are separate
  objects, so a tilting panel swallows half of them. bl-rivet re-rendered to the end with the loosen action + new gloves (clips cut, 12 beats).
- Planner: a prop placed `under:` (giant springs) is framed at its grown size (close on the springs was 0.8 m away from a 1.5 m spring).
  bl-bunker plan rewritten by hand (the LLM stacked a building on a building, put the springs "in" it and a smartphone "ruler" in a studio):
  sets peak / portal (cave arch with the blast door) / cave (bolted building with a crate that falls, sprung building, pipe) / row (three
  buildings) / base (block on a ring of giant springs); ends on an overhead of the mountain instead of repeating the opening wide.
