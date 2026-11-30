Folytasd a /Users/laci/ytAutomation (MascotEngine: Remotion + Blender + helyi Studio, http://localhost:4177) fejlesztését. VÉGCÉL: univerzális videókészítő engine, ami profi AI-videókat készít. Most Shortok (CSAK ANGOL, 9:16). A formátumok (3D valósághű, commentary, vígjáték 3D) egy engine sávjai: közös szkriptformák, hang, felirat, SFX, QA, Studio; új formátum = konfig / új lépés, nem külön kódág. Minden INGYENES (ingyenes tier-ek, helyi modellek, CC0/CC-BY assetek; fizetős API/asset/VM tilos; ANTHROPIC_API_KEY soha, LLM_PROVIDER=groq). Long form (16:9) csak ha a Shortok stabilan jók.

HÁROM SÁV: 1) 3D Blender Shortok (refs A/C/E/F), valósághű; 2) Commentary (különleges CC BY felvétel + narráció, profi vágás; refs B/D); 3) vígjáték 3D (ref G, docs/REF-G-COMEDY.md), stilizált, káromkodás nincs.

Olvasd el: ezt a fájlt, docs/TTS.md, docs/BLENDER.md ("loosen", "Comedy track"), docs/COMMENTARY.md (`--mix N`), docs/QA.md, docs/REF-G-COMEDY.md, `git log --oneline -30`.
Refek (yt-dlp a scratchpadba): A youtube.com/shorts/8RoN7jxYNJM, C LuIEW21RW0Q, E PzUvbU43vns, F instagram.com/reel/DgQf9EcoOE5, G instagram.com/reel/DgKcdLUM4oy; B pst5rTwkLkQ, D uhR6uoHBttM. Transzkript: whisper-cli -m data/models/ggml-base.en.bin.

Szabályok:
- Magyarul, röviden. CLAUDE.md: rtk parancsok, Grep/Glob tilos; Read csak Edit előtt; hookot nem kerülni.
- Minden lépés után commit ("Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>") + `git pull --rebase --autostash origin main` + push. CI: `npm test` (444 pass), `npx tsc --noEmit -p .`.
- Ne kérj engedélyt visszafordítható lépéshez; törlés előtt nézd meg a célt.
- Ügynökök: max 2 (Opus 5.5) + a main saját sávval; a gép (M1 Pro 16 GB) a korlát – 2026-11-30-án Blender + Ollama (6.5 GB) + chatterbox mellett 7% szabad RAM, a chatterbox 25 perc alatt egy mintát sem adott. "Állj le" = azonnal mindent. Az előző session ügynökei az 5 órás limiten álltak le: folytatás SendMessage-dzsel nem megy új sessionben – új ügynököt indíts ugyanazzal a sávval.
- VIDEÓGENERÁLÁS: ügynökök leállítva, `ps` (nincs Blender/Remotion/nagy Ollama/chatterbox/mlx), utána a main EGYEDÜL generál; útvonal + idő + QA a usernek; utána ügynökök újra.
- Ügynök-promptba KÖTELEZŐ: fájl CSAK Edit/Write (SOHA sed -i/python/perl/heredoc); data/history.json soha; idegen fájlt nem checkoutol; nincs `git add -A`; nincs run_in_background + várakozás (előtér, max 600000 ms, Blender részletekben); ~30 percenként commit csak saját fájl, render nem gitbe; 4177-es Studiót nem lövi le (teszt: 4188); két Blender soha párhuzamosan; Ollama csak withOllamaLock; final rendert csak a main.
- Sávok: C (3D + vígjáték 3D): scripts/blender/, src/blender/, docs/BLENDER.md, episodes/bl-*/blender, episodes/cg-*/blender. A (szkript/commentary/QA/Studio): src/draft, src/director, src/commentary, src/schema.ts, src/llm, src/Episode.tsx, src/fx, scripts/qa, studio/, channels/, package.json, többi doc, episodes/*/{episode.json,lines.json}, episodes/cm-*. HANG (main): src/pipeline/neural.ts, src/pipeline/tts.ts, scripts/tts/, docs/TTS.md, data/voices/.

# MESTERTERV – lépésről lépésre
Sorrendben haladj. Minden lépés: megcsinálod → `npx tsc --noEmit -p .` + `npm test` → commit + push → 1-2 mondat a usernek (mi változott, hol nézze meg). Egy lépés = egy commit. A "Kész, ha" feltétel nélkül a lépés nincs kész. A háttér-részletek a lenti 1-3. fejezetekben.
Párhuzamosítás: a main viszi a HANG + Studio-bug + redesign vezetését; A ügynök: commentary + Studio funkciók (studio/); C ügynök: 3D + vígjáték. Redesign alatt A NEM nyúl studio/web-hez (ütközés), csak a szerverhez.

## FÁZIS 2 – Studio Queue bug (main, kicsi)
2.1 `studio/web/src/Queue.tsx`: a drafting munka (ugyanaz a forrás, mint `TopBar.tsx:27` `api.running().drafting`) külön "Writing script" sorként a Running blokkban: cím, lépés ("part 1 of 3"), Open gomb. Üres állapot csak ha se render, se drafting.
2.2 Recent duplikátum (ep017 kétszer): nézd meg a szerver queue-history forrását (`studio/server.ts`), episode+mód szerint egyet mutasson (a legutóbbit).
Kész, ha: szkriptírás közben a Queue oldal mutatja a munkát; teszt a server.test.ts-ben a duplikátum-szűrésre.

## FÁZIS 3 – Csatornánkénti hang (main, HANG sáv)
3.1 A/B: q3 (hype) és q4 (deadpan) mp3 -14 LUFS-ra → feltenni az 5. kör oldalára (Artifact `read` az URL-re, aztán publish ugyanoda), user jóváhagyja a 4 hang ↔ csatorna párosítást (lenti tábla). Ha valamelyik nem jó: `scripts/tts/voiceDesign.py` új leírással, 2-3 jelölt.
3.2 Qwen3 Base klón próba (scratchpad): `mlx-community/Qwen3-TTS-12Hz-1.7B-Base-bf16`, ref_audio = `data/voices/designs/q1.wav`, ref_text = `ref_text.txt`, másik szöveggel (pl. cm-forge 3 sora). Ellenőrizd: ugyanaz a hang 3 külön hívásban? Ha nem elég stabil: 0.6B Base vagy VoxCPM2/Chatterbox klón ugyanazzal a reffel; user dönt fülre.
3.3 `scripts/tts/bridge.py`: `qwen` ág (mlx-venv python, modell egyszer betöltve, szegmensenként generate ref_audio+ref_text-tel; sebesség ≠1 → ffmpeg `atempo`).
3.4 `src/pipeline/neural.ts`: `NeuralName` += 'qwen'; `qwenPy()` (data/models/mlx-venv/bin/python); `neuralStatus('qwen')`; `styleVoice` regex `qwen:[a-z0-9-]+`; `qwenVoice()` olvassa `data/voices/<név>.json` {ref, ref_text, design}; `VOICE_RATE.qwen`; a `voiceTogether` minden "egészben generáló" engine-re (chatterbox, qwen) – nevezd át/általánosítsd, a cache-kulcs tartalmazza a ref-et.
3.5 `src/pipeline/tts.ts` `getEngine`: `case 'qwen'`; `src/pipeline/cli.ts:65`: engine = `--engine` ?? hang-id előtag (`qwen:`/`chatterbox:`) ?? 'auto'. Studio ugyanígy (keresd, hol hívja a szerver a tts-t).
3.6 `data/voices/{storyteller,magnetic,hype,deadpan}.json` + a wav-ok áthelyezése/hivatkozása; `channels/<id>/channel.json` `style.voice` beállítása (how-it-works=qwen:storyteller, curious+default=qwen:magnetic, commentary epizódok=qwen:hype, comedy=qwen:deadpan). Ellenőrizd, hogy a draft/új videó a csatorna `style.voice`-t az epizódba viszi (src/draft, studio/server.ts) – ha nem, ott pótold (A sáv fájl → egyeztess, vagy a main csinálja amikor A nem fut).
3.7 Próba: bl-window újragenerálása qwen:storyteller-rel (ügynökök leállítva!), `npm run render -- bl-window --final`, `npm run qa -- bl-window`, user meghallgatja. Utána egy commentary (cm-forge, qwen:hype).
3.8 `docs/TTS.md`: mlx-audio, qwen engine, egészben-generálás tanulsága, hang ↔ csatorna tábla. Teszt: `qwenVoice` json-olvasás + engine-választás a hang-id-ből (unit).
Kész, ha: két különböző csatorna videója két különböző, stabil hanggal szól, a user jóváhagyta.

## FÁZIS 4 – Függő renderek (main egyedül, ügynökök leállítva)
4.1 bl-window final (új hang + 6/11 újrarender), 4.2 cm-forge final, 4.3 bl-rivet (beatek ellenőrzése a loosen után, hiányzók renderelése, final; `old-nohands.frames` törlése ha kész), 4.4 cg-flight Blender beatek befejezése + final. Mindegyiknél QA + útvonal + idő a usernek.

## FÁZIS 5 – Frontend redesign (main vezeti; részletek: 2c fejezet)
5.1 Kutatás: impeccable + design-taste-frontend SKILL.md; arcmarumo.com és flowai.studio élőben (claude-in-chrome/playwright-cli): képernyőkép, a loading screen felvétele GIF-ben, mikro-interakciók listája. Kérdezd meg a usert, ha a loading screen forrása kétséges.
5.2a Új elrendezés: a mostani oldalak + funkciók leltára (studio/web/src/*.tsx, router.ts), új oldaltérkép és navigáció, wireframe-ek a fő folyamatokra (új videó → generálás → ellenőrzés → közzététel; csatorna kezelés; sor/munkák) → user jóváhagyja.
5.2b A két ref lemásolandó elemeinek listája (képernyőkép + CSS értékek: színek, fontméretek, térközök, animáció-időzítések a DevTools-ból) → `docs/DESIGN.md`: színtokenek (sötét alap + 1 akcent), betűk (display serif / sans / mono / pixel – ingyenes Google/open fontok), térközök, mozgás-szabályok (időtartamok, easing, `prefers-reduced-motion`), komponens-lista. 1 statikus prototípus-képernyő (pl. Queue) → user jóváhagyja, CSAK utána tovább.
5.3 Tokenek + alap: `studio/web/src/styles.css`, `data.css`, `ws.css`, `theme.ts` átírása tokenekre (régi kék/aláhúzott link stílusok törlése).
5.4 Loading screen: `studio/web/src/Loading.tsx` (VHS/CRT: timecode, szemcse, statikus zaj, "Loading" – a ref alapján, saját kivitelben), reduced-motion változat.
5.5 Váz: `Rail.tsx`, `TopBar.tsx` (timecode óra, Jobs chip új stílusban), `App.tsx` layout.
5.6 Oldalanként (mindegyik külön commit + képernyőkép a usernek): Queue → Library → NewVideo → Player/Workspace/Storyboard → Pipeline → Ideas/Calendar → Channels → Settings/Onboarding → Analytics/Clipper/Publish.
5.7 Ellenőrzés: playwright-cli képernyőképek 4188-on (világos+sötét, 1440 px + mobil szélesség), `web-design-guidelines` audit (fókusz, kontraszt, billentyűzet), régi CSS-maradványok törlése.
Kész, ha: a user minden fő oldalt látott és elfogadta; nincs régi stílus.

## FÁZIS 6 – Tartalom-minőség (ügynökök, a fázisokkal párhuzamosan)
C ügynök (3D + vígjáték), sorrendben: 6.1 bl-rivet/cg-flight beatek befejezése; 6.2 minden beat más shot/fény/környezet (a planner ellenőrizze és tiltsa az ismétlést); 6.3 animáció a sor jelentéséhez kötve (ige → akció táblázat bővítése, stills-szel ellenőrizve); 6.4 több PBR anyag/prop variáció; 6.5 vígjáték: több különböző gag-típus a backfire-láncban; 6.6 bl-bunker/foilcabin/manhole/bridgejoint planjei.
A ügynök (commentary), sorrendben: 6.7 `--mix` éles próba egy erős témán (pl. extrém időjárás, gyári megaszerkezetek, állati szuperképességek – CC BY, harmadik fél nélkül), hook az 1. mp-ben, ~1.2 s vágás mozgásra; 6.8 szkriptig, final rendert a main; 6.9 néma QA Groq-on (`qa:meaning --mute-only`); 6.10 a vision peek pontszámába "scroll-stop" erősség súlyozása.

## FÁZIS 7 – App-funkciók (A ügynök a szerver/logika, a main a UI-t a redesign stílusában; részletek: 3. fejezet)
7.1 Hangválasztó + előhallgatás csatornánként (Channels oldal), "új hang leírásból" (voiceDesign → 3 jelölt → mentés data/voices).
7.2 Erőforrás-őr + egységes munkasor: Blender/Remotion/TTS/Ollama sorban, szabad RAM-küszöb, haladás + ETA a Queue-n; Ollama `keep_alive: 0`.
7.3 Egygombos "Make video" csatornánként (ötlet→szkript→hang→kép→render→QA), lépésenként megállítható, a végén QA-riport + lejátszó.
7.4 Beat-szintű javítás a lejátszóban: "nem jó" + megjegyzés → csak az a beat (szöveg/hang/kép) generálódik újra.
7.5 Commentary forrásböngésző: peek képkockák rácsban, jóváhagy/eldob, mix összeállítás, licenc + jóváírás.
7.6 Zene + SFX formátumonként (CC0) ducking-gal; thumbnail a legjobb képkockából + cím.
7.7 YouTube feltöltés ütemezve (Data API, ingyenes) + analitika vissza (hook-megtartás).
Mindegyik: user-teszt a Studióban, utána a következő.

## FÁZIS 8 – Később
Long form 16:9 csak ha a Shortok stabilan jók; más nyelv csak ha a user kéri.

## 1. HANG – állapot (2026-11-30)
- A user ítélete: chatterbox egyben generált bekezdés (M1, exaggeration 0.5 / cfg 0.5) "jó", de a referencia-felolvasó "túl öreges"; "sokkal attraktívabb, karakteresebb hang kell". Utána: "most már jó a hang" + **"mivel több csatorna, több hang kell, és videótípusonként változzon a hang"**.
- Tanulság: mondatonkénti/tagmondatonkénti generálás = AI-hangzás (minden mondat újrakezdi a dallamot). Egy bekezdés egyben = jó. Kész: `d22cd5e` a chatterbox 300 karakteres jelenetcsoportokat egyben mond fel és a whisper szóidőknél vágja szét (`voiceTogether`, `sceneGroups` + teszt). Valós epizódon még NEM futott.
- 5. kör A/B oldal: https://claude.ai/artifact/Lm5BDKX7C9dJSjmLYfTT9e (M1, Q1, Q2, V1). Új eszköz: **mlx-audio 0.6.8** (Mac-natív, MIT) a `data/models/mlx-venv`-ben (+ soundfile). Benne: Qwen3-TTS (Apache), VibeVoice, Dia, Higgs v2, Chatterbox(+Turbo), VoxCPM2, IndexTTS stb. Sebesség Blender mellett: Qwen3 1.7B VoiceDesign ~2 perc / 22 s minta.
- **Tervezett hangok** (Qwen3-TTS VoiceDesign, írott leírásból – nem klónoz valós embert), wav + szöveg: `data/voices/designs/` (q1-q4.wav, ref_text.txt = a bl-window 7 mondata; generátor: `scripts/tts/voiceDesign.py text.txt outdir tag="leírás"`, a leírások a lenti táblában):
  | id | leírás röviden | csatorna/formátum javaslat |
  |---|---|---|
  | q1 storyteller | magabiztos, 20-as évei végén, enyhén rekedtes, pörgős | how-it-works (3D tények) |
  | q2 magnetic | vonzó, mély, ~30, kicsit huncut, dokumentum-YouTuber | curious, default (Money Myths) |
  | q3 hype | 25 körüli, energikus, ámuló, viral Shorts narrátor | commentary |
  | q4 deadpan | száraz, gyors, szarkasztikus, kicsit orrhangú sitcom-narrátor | comedy (Backfire) |
  q3/q4-et a user még NEM hallotta – tedd fel az A/B oldalra (Artifact publish ugyanarra az URL-re: előbb `read`), és kérdezd meg.
- **Teendő (HANG sáv, sorrendben):**
  1. `qwen` engine: `bridge.py` ág (mlx-venv python; Qwen3-TTS **Base** modell ref_audio + ref_text klónnal → minden jelenetben UGYANAZ a hang; a VoiceDesign minden hívásnál más hangot húzna), sebesség ffmpeg atempo-val; `neural.ts`: NeuralName + státusz + `qwen:<név>` → `data/voices/<név>.json` {ref, ref_text, design}; a `voiceTogether` egyben-generálás a qwenre is (általánosítsd: "whole-take" engine-ek).
  2. Engine a hang-id-ből: `src/pipeline/cli.ts:65` `flag('engine') ?? (ep.style.voice prefix: qwen|chatterbox) ?? 'auto'`.
  3. Csatornánkénti hang: `channels/<id>/channel.json` `style.voice` (a séma már tudja) – fenti tábla szerint; az epizód `style.voice` felülírja. Ellenőrizd, hogy a draft a csatorna style-t átmásolja-e az epizódba.
  4. Próba valós epizódon (bl-window), QA (`npm run qa -- bl-window`), user meghallgatja.
  5. docs/TTS.md frissítés (mlx-audio, qwen, tanulság az egyben-generálásról).

## 2. Többi sáv – állapot
- C (3D): `1fb0758` bl-window 6/11 újrarenderelve a loosen-nel (+ shakelines/panels), cg-flight phone close + cart wide; `abdb843` driving/flying fókusz keretezés. A cg-flight Blender render félbe maradt (limit). bl-rivet: a beatek újrarenderelése a loosen után ellenőrizendő; `old-nohands.frames` törölhető ha az új kész. User-prioritás: **jobb grafika, a szöveghez jobban illő animáció, változatosabb elemek** (minden beat más shot/fény/környezet, PBR, vígjátékban több különböző gag).
- A (commentary): `1e77fb1` **cm-forge szkript kész, final renderre vár** (TrentonForging, CC BY); `e6c24ad` `--mix N` (több forrás egy téma köré); harmadik fél felvételét jóváíró leírású videó nem töltődik le (`thirdParty`, ebben a commitban). User-prioritás: **sokkal érdekesebb, figyelemfelkeltő felvételek, profi vágás, pörgős kommentár**.
- Kész videók: bl-window (QA 19/19, de 6/11 újrarender után final render kell), cm-sandcasting (21/21), cm-canallock, bl-rivet (régi).

## 2b. Studio bug (user screenshot 2026-11-30)
A Queue oldal "Nothing is running or waiting"-et ír, miközben a felső Jobs chip "Writing script 1/3"-at mutat: `studio/web/src/Queue.tsx:30` csak a render-sort nézi (`q.running`/`q.queued`), a szkriptírás (`drafting`, `api.running().drafting`, `TopBar.tsx:27`) kimarad. Javítás: a Queue a drafting munkát is mutassa (név, lépés "part 1 of 3", haladás), és az üres állapot csak akkor, ha az sincs. Ugyanakkor a Recent lista ismétlődő tételei (ep017 kétszer) is nézendők.

## 2c. TELJES FRONTEND REDESIGN (user: "az egész frontend design egy nagy AI slop, totál át kell alakítani") – még NEM kezdődött el
- A design skilleket használd (impeccable / design-taste-frontend / frontend-design – előbb a SKILL.md), és a user referenciáit:
  - **https://www.arcmarumo.com/** – a user: "ennek a weboldalnak a loading screenjét és még más apró dolgot használd fel" (a mondat a két link között áll: valószínűleg az arcmarumo loading screenje – ha kétséges, kérdezd meg). Amit a CSS-ből látni: fekete/majdnem fekete (#000, #050505, #111, #131313) + fehér, törtfehér #f6f5ee; fontok: display serif (`--font-display`, Georgia fallback), Neue Montreal sans, mono (`--font-mono`), pixel/bit font (`--font-bit`); retro VHS/CRT/timecode hangulat: "Year2000" + `00:00:00` óra a fejlécben, "Loading" állapot, `crt-roll`, `crt-flicker`, `grain-shift` (filmszemcse), `media-tracking`, `nf-static-flare` / `nf-bars-in` / `nf-tear` / `nf-jolt` (statikus zaj, színsávok, képtörés), `swap-in/out`, `vhs-cert`, `channel-snow`, `nw-ticker` (hírszalag), billentyűvel (←/→, Enter) léptethető középre igazított projekt-karusszel, vékony vonal (logo-rule) elválasztók.
  - **https://flowai.studio/** – sötét felület (#0b0b0d, #0e0e10, #121317, #282828), neon zöld akcent #74ff52, sárga #f2cf67 / #ffe000; Noto Sans Mono / Noto Serif / saját sans; animációk: `flow-reveal`, `flow-scale-in`, `shimmer-sweep`, `cta-pulse-glow`, `flow-marquee` (vízszintesen futó videó-poszter sávok), `flow-drift-y`; generátor-kártya tabokkal + prompt mező karakterszámlálóval + modell/arány dropdown sor.
  - A pontos loading screent és mikro-interakciókat statikus fetch nem mutatja: nézd meg élőben (claude-in-chrome vagy playwright-cli, képernyőkép/GIF), a 4188-as porton tesztelj.
- **Cél (user, 2026-11-30): a két weboldal designjának LEMÁSOLÁSA és beépítése a mi appunkba** – az arcmarumo loading screenje és apró részletei (VHS/CRT, timecode, szemcse, zaj, karusszel, hírszalag) + a flowai.studio sötét/neon kinézete, kártyái, animációi; a lehető legközelebb a referenciákhoz (elrendezés, színek, tipográfia-hangulat, mozgás, időzítés). Megvalósítás: saját kód (a mi React komponenseinkben újraírva, nem az ő minified JS/CSS-ük bemásolva), az ő logójuk/márkanevük/szövegeik/képeik NEM kerülnek be; fizetős fontok (pl. Neue Montreal) helyett a leghasonlóbb ingyenes font (pl. Inter Tight / Switzer / Space Grotesk – vizuálisan összevetve). Minden képernyőnél képernyőkép egymás mellett: ref vs. mienk. Teljes Studio: rail, top bar, Queue, Library, New video, Player, Channels, Settings, loading screen.
- **NEM csak reskin – az EGÉSZ app ELRENDEZÉSE (layout, navigáció, információs architektúra) is újratervezendő** (user, 2026-11-30). A mostani bal oldali menü + felső sáv + kártyalistás oldalak szerkezete nem kötelező: a referenciák szerint újragondolni, mi hol van, milyen oldalak kellenek, mi vonható össze (pl. Today/Pipeline/Queue/Library egy nézetbe?), hogyan jut el a user a legkevesebb kattintással ötlettől kész videóig. Előbb oldaltérkép + wireframe (5.2), a user jóváhagyja, csak utána kód. A jelenlegi kék gombos, aláhúzott linkes, kártyalistás kinézet megy.

## 3. App-funkciók – roadmap (lassan, lépésenként, mindegyik után commit + rövid user-jelentés)
A user kérése: "gondold át, milyen funkció kell még az appba, és szépen lassan implementáld".1. **Hang a Studióban**: csatornánkénti hangválasztó előhallgatással (a meglévő voice-preview-ra építve), "új hang tervezése leírásból" gomb (voiceDesign → 3 jelölt → kiválaszt → data/voices/<név>.json).
2. **Erőforrás-őr + render-sor**: egy sor a Studióban, ami sorba állítja a Blender/Remotion/TTS/Ollama munkákat (sosem párhuzamosan), mutatja a haladást + becsült időt, és szabad RAM alatt vár; Ollama `keep_alive: 0` a hívások után (6.5 GB-ot foglal tétlenül).
3. **Egygombos "Make video" csatornánként**: ötlet → szkript → hang → vizuál → render → QA egy folyamatban, minden lépés után megállítható/visszaléptethető, a végén QA-riport + lejátszó.
4. **Beat-szintű javítás**: a lejátszóban jelenetenként "nem jó" + megjegyzés → csak az a beat generálódik újra (szöveg, hang vagy kép), nem az egész videó.
5. **Commentary forrásböngésző**: a peek képkockák rácsban, a user jóváhagyja/eldobja a klipeket, `--mix` összeállítás drag-and-droppal; licenc + jóváírás látható.
6. **Zene + SFX formátumonként** (CC0), ducking a hang alá; borítókép (thumbnail) generálás a legjobb képkockából + cím.
7. **Közzététel**: YouTube Data API (ingyenes) feltöltés ütemezve, cím/leírás/tagek/jóváírások automatikusan; utána analitika vissza a Studióba (melyik hook tartja meg a nézőt).
8. Később: long form 16:9, több nyelv csak ha a user kéri (most CSAK angol).

Hasznos: npm run make3d / commentary [--mix N] / backfire / script3d / render -- <id> [--final] / qa -- <id> / qa:meaning / voice-test, scripts/qa/stills.ts <id>. Videót QuickTime-mal nézni.

## ROADMAP (user approved 2026-11-30 evening) – sorban, lépésenként, mindegyik után commit + rövid user-jelentés
Kész: Render box chip (PC állapot a felső sávban, `b7702a0`), PC remote render (docs/REMOTE-RENDER.md, BLENDER_REMOTE=pc), formátum-szűrő (3D-re alkalmatlan téma → commentary), hangválasztó előhallgatással, nav egyszerűsítés.
Funkciók, sorrendben:
1. Közös munkasor Mac+PC: Blender a PC-n, hang/Remotion/QA a Macen párhuzamosan, ETA a Queue-n, RAM-őr, Ollama keep_alive 0.
2. Egygombos "Make video" csatornánként (ötlet→szkript→hang→kép→render→QA), lépésenként megállítható, a végén QA-riport + lejátszó.
3. Beat-szintű javítás a lejátszóban ("nem jó" + megjegyzés → csak az a jelenet újra).
4. Commentary forrásböngésző UI (szerver kész: GET/POST /api/episodes/:id/sources).
5. Zene + SFX formátumonként (CC0) + thumbnail a legjobb képkockából.
6. YouTube feltöltés ütemezve + analitika vissza.
7. Ötlet-radar csatornánként formátum-javaslattal.
8. PRO CLIPPER (user kérés): videó feltöltés vagy YouTube-link → a legkiemelkedőbb jelenetek automatikusan → profi 9:16 vágás (követő keretezés, animált feliratok, hook-cím, csend/töltelékszó-vágás, -14 LUFS). A ügynök: logika + API (src/clipper, /api/clipper/runs); main: Studio UI.
9. Weboldalas használat, a SAJÁT gépen számolva (user 2026-11-30): statikus web-UI (pl. GitHub Pages, ingyenes) + a látogató gépére egykattintásos telepítővel (Pinokio launcher) feltett helyi motor; a UI a látogató localhost-motorjához beszél (CORS + Chrome Local Network Access engedély). Mindenki a saját ingyenes Groq kulcsát adja meg (vagy Ollama). Windowson a qwen/mlx helyett torch-os TTS (Kokoro/Chatterbox). Böngészőben futó (WebGPU) mód csak commentary/egyszerű formátumra; Blender 3D csak telepített motorral. Előtte: tailnetes elérés saját eszközökről (Tailscale Serve + engedélyezett host).
Design, sorrendben: valódi borítóképek mindenhol · csatornaváltás glitch-átmenet oldalváltáskor (reduced-motion ki) · poszter-szalag a Start mögött · filmszalag a lejátszó alatt QA-jelöléssel · élő munkaszámláló a felső sávban · hover videó-előnézet a kazettákon · megtervezett üres állapotok.
Tartalom (ügynökök folyamatosan): C = 3D egy világ/egy hangulat, jobb anyagok/fény, vígjáték figura + gegek; A = commentary (spice commentary-ként, egytémás mix), utána a pro clipper.
Final renderek a mainnek (ügynökök szüneteltetve): cm-wildweather, cg-flight, bl-window, cm-forge.
