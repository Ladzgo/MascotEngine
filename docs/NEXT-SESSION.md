Folytasd a /Users/laci/ytAutomation (MascotEngine: Remotion + helyi Studio, http://localhost:4177) fejlesztését. Cél: profi, alig AI-nak látszó, CSAK ANGOL videók. Előbb 9:16 Shorts, utána 16:9 hosszú. Működő HU kódot ne törölj, de ne fókuszálj rá. Minden INGYENES (ingyenes tier-ek, helyi modellek, CC0/MIT/Apache/CC-BY(-SA) assetek; fizetős API/asset tilos; ANTHROPIC_API_KEY soha).

Olvasd el először: docs/VISUAL-BAR.md (a profi vizuál mércéje, kutatás alapján), docs/QUALITY-PLAN.md, docs/STOCK.md vége, docs/TTS.md, `git log --oneline -40`, és ezt a fájlt.

Szabályok:
- Magyarul válaszolj, röviden.
- CLAUDE.md: rtk parancsok, Grep/Glob tilos (rtk grep / rtk find). Read csak Edit előtt, csak a szükséges sorokra. A hookot ne kerüld meg.
- Minden lépés után commit ("Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>") és push (`git pull --rebase --autostash origin main` előtte). CI (ubuntu) zöld maradjon.
- Ne kérj engedélyt projekten belüli, visszafordítható lépéshez. Törlés előtt nézd meg a célt.
- A user tokent spórol: ha azt mondja „állj le”, azonnal állíts le minden ügynököt.

Ügynökök (MAX 2, Opus 5.5, diszjunkt sávok):
- A (vizuál): src/fullbleed, src/fx, src/visuals, src/stock, src/draft/storyboard.ts, src/Episode.tsx, scripts/qa, docs/STOCK.md, docs/VISUAL-BAR.md.
- B (szkript/hang/infra/Studio): src/director, src/pipeline, src/draft/* (kivéve storyboard.ts), src/llm, src/assets, src/clipper, scripts/assets, scripts/tts, scripts/still.ts, src/schema.ts, package.json, assets/LICENSES.md, docs/TTS.md, channels/, studio/, scripts/smoke-ui.ts, scripts/draft-measure.ts.
- KÖTELEZŐ az ügynök-promptba: fájlt CSAK Edit/Write eszközzel, SOHA python/sed/perl heredoc-kal; nincs run_in_background + várakozás (hosszú parancs előtérben, nagy timeouttal); ~30 percenként commit; csak a saját fájljait add-olja (data/history.json soha).
- Ollama közös: withOllamaLock (src/llm/ollamaLock.ts), keep_alive 30s.

Állapot (2026-11-29, HEAD 53ff5c3 utáni 137a427, CI zöld, 329 teszt):
- Kész 11-28-án: hard cut a fő vágás (src/fullbleed/cuts.ts, mozgás csak hook→törzs / fejezet / szám-felfedés); footage-led videók (≥1/3 erős klip → teljes képes felvétel, ikon/karakter/headline nélkül; gyenge klip helyett a legközelebbi erős klip új vágással; egy klip egyszer per videó); valódi alany Wikimedia Commonsról (attribúció stock.json-ban); egy szövegréteg; grafikon csak ≥2 számnál; szigorúbb semantic bíró: qwen3-vl:8b-instruct (NEM a sima qwen3-vl:8b, az "gondolkodik"). Eredmény: wr-lightning3 medián 6.5→8.5, sc-moon2 7→8.5, QA 20/20.
- Férfi hang alap: Kokoro am_fenrir (src/pipeline/neural.ts), edge: Andrew. Bake-off docs/TTS.md.
- Témaválasztás: Wikipedia misconceptions alapú ötletek + bíró (kíváncsiság, meglepetés, széles közönség, Wikipedia-ellenőrzés); új EN csatorna `curious`. YouTube Data API kihagyva (nincs YOUTUBE_API_KEY).
- STAGE_MODELS (src/llm/llm.ts): draft qwen3.8-27b, bírók gpt-oss-120b, ellenőrzés gpt-oss-20b. Egy minta alapján a gpt-oss-120b drafter koherensebb — nincs még átállítva.
- Studio frontend újratervezve (C ügynök, ab47239): egy stylesheet, token-téma világos/sötét, oldalsáv a munka sorrendjében, egy lépéssáv az epizód oldalon. Audit: docs/STUDIO-DESIGN.md.
- Epizódok: a user kitörölte a régieket. Maradt: sc-moon2, wr-lightning3, ep020-why-does-420-mean + git-követett ep001/002/003/005, fb-demo, lf-inflation. lf-inflation-fb és fbw-ep014 TÖRÖLVE (lf-inflation-fb újragenerálható lf-inflation-ből).
- Legfrissebb render: episodes/sc-moon2/build/sc-moon2-final.mp4 — DE még a régi NŐI hanggal (hang-cache 11-28 02:44, a férfi alap előtti). wr-lightning3 férfi hangú, de 2 kitalált mondat van benne ("Each lightning strike costs thousands in damage", "Compared to 500 other tall buildings", kitalált Anna).
- VS Code nem játssza le az AAC hangot: a videót Finderből / QuickTime-mal kell nézni.

Nyitott user-kérések (prioritás szerint):
1. REFERENCIAVIDEÓK: a user küld pro Short és hosszú videókat. Bontsd képkockákra (ffmpeg, 1 fps + jelenetváltás-detektálás), mérd: vágásritmus (s/vágás), átmenet-típusok, mit mutat a kép mondatonként, felirat (betű, méret, hely, szó/egyszerre), színvilág, LUFS, zene, wpm, szünetek. Írd be docs/VISUAL-BAR.md-be mérhető célként, QA-check-ek a különbségre, és add ki az ügynököknek.
2. KARAKTERES FÉRFIHANGOK helyzetenként (csak férfi): pl. am_fenrir alap ütős, am_eric/bm_george komoly/dokumentum (pénz, történelem), am_puck gyors energikus Short, am_liam rejtély. Auto-választás téma+hangulat alapján, csatornánként/epizódonként felülírható. Groq canopylabs/orpheus-v1-english kipróbálása (ingyenes tier), csak ha egyértelműen jobb. Utána sc-moon2 újrahangosítása (régi audio cache törlése) + final render.
3. STÍLUSPROFIL a user számára (schema + Studio űrlap): hossz/formátum, hang (cast) + tempó, vizuális stílus (footage / rajzolt / dokumentum), vágásritmus, felirat, zene + hangulat, hangnem; „ilyen legyen” referenciavideóból mért profil.
4. A vizuál (A): fénycsík/light-leak overlay szinte minden képkockán (olcsó) → ki vagy ritka; klip-ellenőrzés klipközépi 2-3 képkockán (wr-lightning3 beat 11 fekete); felirat a profi Shortok helyére (alsó-közép safe zone, nagy, 1-2 sor), punch word csak valódi szám-felfedésnél; lista/összehasonlítás beatek footage-kezelése footage-led videóban; utána 16:9 (lf-inflation-fb újragenerálás) semantic ≥7.
5. B: withOllamaLock FIFO (B szövegjobjai kiéheztették A vizuális checkjeit); Commons-attribúció a videóleírásba + assets/LICENSES.md; director whoosh csak a cut-terv (fbCuts) mozgásainál, hard cutnál nem (src/director/direct.ts ~384); facts.json nevezze meg a konkrét alanyt (Empire State Building).
6. Igazság: drafter bake-off (qwen3.8-27b vs gpt-oss-120b vs llama-3.3-70b) 5 témán, kitalált állítások száma szerint; truth bíró a nem alátámasztott mondatokra; kitalált személy csak explicit hipotetikusként ("Say you're..."). Igaz bemutató Short kézi javítás nélkül, qa zöld.

Nyitott döntés a usertől: CC BY-SA Commons fotók maradhatnak-e (a valódi Catatumbo-villám fotók csak így elérhetők; most engedélyezve, attribúcióval).

Egyéb: lemez 92% (37 GB szabad) — Remotion bundle-k symlinkPublicDir-rel mennek és törlődnek; a nagy helyfoglalók a projekten kívül vannak. Gemini kulcs a .env-ben érvénytelen (401). Mac: `sudo pmset -a disablesleep 0` kapcsolja vissza az alvást.

Hasznos: npm run qa (20 check), qa:semantic [--fix], qa:golden, qa:restoryboard, scripts/qa/stills.ts <id> (contact sheet), scripts/qa/cover.ts, scripts/draft-measure.ts. Studio szerverkód változás után a Studiót újra kell indítani.
