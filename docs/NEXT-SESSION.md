Folytasd a /Users/laci/ytAutomation (MascotEngine: Remotion + Blender + helyi Studio, http://localhost:4177) fejlesztését. Cél: a user referenciavideóihoz hasonló, profi, CSAK ANGOL Shortok (9:16). Minden INGYENES (ingyenes tier-ek, helyi modellek, CC0/MIT/Apache/CC-BY(-SA) assetek; fizetős API/asset tilos; ANTHROPIC_API_KEY soha).

FŐ IRÁNY (user döntés, 2026-11-29): 3D grafikus Shortok Blenderben (refs A/C/E/F). A stock-fotós videó a user szerint rossz (vágás, összerakás, unalmas) → most NEM fókusz. Később: "commentary" formátum (CC BY netes videó narrálva).

Olvasd el először: docs/VISUAL-BAR.md ("Reference set 2" A-E + "Reference F": mért célok), docs/BLENDER.md, scripts/blender/README.md + ASSETS.md, docs/TTS.md, `git log --oneline -30`, és ezt a fájlt. A referenciavideók egy session-scratchpadban voltak (elveszhettek); újra letölthetők yt-dlp-vel:
- A youtube.com/shorts/8RoN7jxYNJM (fóliázott faház, 3D történet), C LuIEW21RW0Q (szög→szegecs, 3D fix-chain), E PzUvbU43vns (hegyi bunker, 3D), F instagram.com/reel/DgQf9EcoOE5 (PhoneBox: 3 sáv, rajzolt prezentáló pózokkal, valódi képernyőkép 3D telefonon, szavanként épülő felirat)
- B pst5rTwkLkQ, D uhR6uoHBttM: valódi felvétel + kommentár (később).
Transzkript: whisper-cli -m data/models/ggml-base.en.bin.

Szabályok:
- Magyarul válaszolj, röviden.
- CLAUDE.md: rtk parancsok, Grep/Glob tilos (rtk grep / rtk find). Read csak Edit előtt, csak a szükséges sorokra. A hookot ne kerüld meg.
- Minden lépés után commit ("Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>") és push (`git pull --rebase --autostash origin main` előtte). CI (ubuntu, nincs Blender) zöld maradjon: `npm test`, `npx tsc --noEmit -p .`.
- Ne kérj engedélyt projekten belüli, visszafordítható lépéshez. Törlés előtt nézd meg a célt.
- Tokent spórol: PONTOSAN 2 ügynök egyszerre (Opus 5.5). Ha a user azt mondja „állj le”, azonnal állíts le mindent.
- Közös fájlra vonatkozó kérést az ügynökök a main-en keresztül kérnek a sáv gazdájától (egy `git add` a másik ügynök félkész munkáját is commitolná).

Ügynökök (MAX 2, diszjunkt sávok):
- C (3D): scripts/blender/, src/blender/, docs/BLENDER.md, episodes/bl-*/blender.
- A (videó + szkript + hang): src/fullbleed, src/fx, src/visuals, src/stock, src/Episode.tsx, scripts/qa, src/director, src/pipeline, src/draft, src/schema.ts, studio/, channels/, package.json, docs/VISUAL-BAR.md, docs/TTS.md.
- KÖTELEZŐ az ügynök-promptba: fájlt CSAK Edit/Write eszközzel, SOHA python/sed/perl heredoc-kal; nincs run_in_background + várakozás (hosszú parancs előtérben, nagy timeouttal, max 600000 ms; hosszú Blender render részletekben, a build.py folytatni tud); ~30 percenként commit; csak a saját fájljait add-olja (data/history.json soha; nagy renderek nem kerülnek gitbe).
- Ollama közös: withOllamaLock (src/llm/ollamaLock.ts), keep_alive 30s. Vision bíró: qwen3-vl:8b-instruct.

Állapot (2026-11-29 este):
- 3D pipeline működik: scripts/blender/build.py (JSON spec → egy világ, egy kamera glide/whip mozgással, metszet, PBR, ég+nap, DOF, motion blur, 1080x1920/24fps, preview mód, folytatható). src/blender/ (LLM spec-tervező fix szókinccsel, decisions.json időzítés, klipek: episodes/<id>/blender/beat-NN.mp4 + assets/stock-cache/blender-<id>-NN.mp4, stock.json provider "blender"). CC0 assetek: scripts/blender/assets.json (Quaternius animált emberek poly.pizza-ról; Kenney blokkol; Sketchfab tokent kér — a user tud ingyenes fiókot csinálni, ha kell).
- Renderer: stock-cache/blender-* klip teljes képen, overlay nélkül; Episode.style (format '3d'|'commentary'|'footage'|'drawn', shape, voice, wpm, captions 'word'|'phrase'|'sentence'|'reveal', cutSec). 3D: mondatos felirat sötét körvonallal; SFX whoosh csak spec move:"whip"-en; QA 3D-n kihagyja a footage-vágás checkeket (18 check).
- Hang: Kokoro am_fenrir x1.2, jelenetrés ~0.08 s (pauza-arány 25% → ~2%, mint a refek). scripts/tts/measure.py méri.
- Első teljes 3D Short: episodes/bl-rivet (kézzel írt fix_chain szkript, gitben nincs a klipek mérete miatt) → build/bl-rivet-final.mp4, 37.5 s, QA 18/18, 2. kinézet-kör kész (távolabbi kamera, olajzöld törzsfal lyukakkal, bézs metszet, whip-ek). Render: ~17 perc / 37.5 s (27 s/videó-mp, M1 Pro 16 GB).
- Demók: episodes/_blender-demos/build/phone.mp4 (user: „egész jó, meg kell hagyni” — ez a kívánt stílus), cabin.mp4, bunker.mp4 (régi szkript, a kamera átmegy a hegyen → újrarenderelni).
- Szkriptíró: shape-ek (fix_chain, question_bust, story_you_see) src/draft/shape.ts — DE az ingyenes gpt-oss-120b még nem ír használható fix_chain láncot (összefüggéstelen). Most kézzel írt szkript a megbízható.
- Kulcsok (.env): PIXABAY, GROQ, YOUTUBE_API_KEY (működik, még nincs bekötve). GEMINI: projekt prepaid 0 kredit → nem használható. Pexels: új kulcsot nem adnak ki.
- Lemez: ~32 GB szabad (93%); Blender-cache ~25 MB; régi renderek törölhetők, ha kell (előbb nézd meg).

Következő lépések (prioritás):
0. ÉRTELEM ELŐSZÖR (user, 2026-11-29: „végignéztem a tesztvideókat, semmi értelmük”). Minden tesztvideó egy közzétehető, értelmes Short legyen, ne pipeline-próba:
   - Egy világos kérdés → egy világos válasz; a néző egy mondatban vissza tudja mondani, mit tanult. Szkript render ELŐTT: logika + igazság ellenőrzés (minden állítás forrással), a „So you… But…” lánc minden lépése okkal következzen az előzőből.
   - A kép magában is elmondja a történetet (néma teszt): nyitó helyzetkép (hol vagyunk: repülőgép szárnya/törzse közelről, utána rázoom a lemezre), és minden mondatban a cselekvés LÁTHATÓAN megtörténik (a szög kicsúszik a rázkódástól, az anya lecsavarodik, a varrat megreped, a szegecs vége szétlapul). Lebegő, kontextus nélküli alkatrész = rossz.
   - Új QA-check „néma teszt”: a vision modell csak a képkockákból (hang/felirat nélkül) írja le a történetet; az LLM összeveti a szkripttel; < 7/10 → nem kész. Plusz „egy mondat” check: LLM a szkriptből egy mondatban összefoglalja a tanulságot, ha nem megy → szkript újra.
   - A bl-rivet szkript logikus, de a képei nem mutatják a cselekvést és a kontextust: ezt kell először javítani (helyzetkép, látható mozgás, rázkódás jelzése).
1. bl-rivet minőség a ref C szintjére: a végső hátrahúzásnál a felhőpadló még lapos textúra, a kis pad lebeg a repülő mellett; a tárgyak játékszerűek (több bevel, kopás/roughness-variáció, kontakt-árnyék/AO), a refekkel képkockánként összevetve, állóképeken iterálva. A user nézze meg és mondja meg, mi zavarja leginkább.
2. Szkriptíró 3D-re: jobb fix_chain/story_you_see szkript ingyenes modellel (pl. lépésenkénti generálás + ellenőrzés, vagy erősebb ingyenes Groq modell), minden sor renderelhető 3D cselekvés, tények forrással. Addig 5 kézzel írt, forrásolt téma (miért kerek a repülőablak, hegyi bunker, fóliázott faház, ...).
3. Pipeline egy parancsra: 3d formátumnál draft → tts → direct → `tsx src/blender/cli.ts <id>` → render --final → qa (package.json: "blender", "blender:assets" scriptek), Studióban is.
4. 3D történet (ref A): animált emberfigurák jelenetben (Quaternius), füst, erdő, napszak-váltás.
5. Ref F: prezentáló figura alul pózokkal, valódi képernyőkép 3D telefonon (a phone.mp4 stílus), szavanként épülő felirat ('reveal' már kész).
6. Később: commentary formátum (YouTube videoLicense=creativeCommon, letöltés, vision shot-lista, szkript a shot-listából), YouTube téma-jel.

Hasznos: npm run render -- <id> [--final], npm run qa -- <id>, qa:semantic, scripts/qa/stills.ts <id> (contact sheet). Videót Finderből / QuickTime-mal nézni (VS Code nem játssza az AAC-t). Studio szerverkód változás után a Studiót újra kell indítani.
