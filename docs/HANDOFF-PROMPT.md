# Átadó prompt (friss sessionnek, 2026-11-30 este)

Másold be egy új Claude Code sessionbe a /Users/laci/ytAutomation mappában:

---

Folytasd a MascotEngine fejlesztését (Remotion + Blender + helyi Studio a http://localhost:4177-en). Cél: univerzális, ingyenes videómotor profi AI Shortsokhoz, csak angol, 9:16, formátumok mint sávok: realisztikus 3D, commentary, comedy 3D, és jön a pro Clipper.

Először olvasd el: `docs/NEXT-SESSION.md` (a végén az esti ROADMAP a jóváhagyott sorrendben), `DESIGN.md` (VHS-deck design), `docs/REMOTE-RENDER.md` (PC render box), `docs/TTS.md`, és a memória-indexet (MEMORY.md).

**Szabályok**
- Magyarul, röviden válaszolj. A CLAUDE.md érvényes: rtk parancsok, Grep/Glob tilos, Read csak közvetlenül Edit előtt, a hook megkerülése tilos.
- Minden lépés után commit ("Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"), majd `git pull --rebase --autostash origin main` és push. CI: `npm test` + `npx tsc --noEmit -p .`. Commit előtt nézd meg a megosztott fájlok diffjét, ne söpörj be más ügynök nem commitolt munkáját. Nincs `git add -A`.
- Minden INGYENES: fizetős API/asset/VM tilos, ANTHROPIC_API_KEY soha, LLM_PROVIDER=groq (lánc: groq → cerebras → openrouter → Ollama; LLM_NO_LOCAL=1 gyorsan hibázik). A Gemini kulcs használhatatlan (402).
- Visszafordítható lépéshez ne kérj engedélyt; törlés előtt nézd meg a célt. Soha ne nyúlj a data/history.json-hoz.
- Max 2 ügynök (Opus), diszjunkt fájlsávokon, plusz a main saját sávja. Tartsd őket folyamatosan munkában.
- Az ügynök-promptokba kötelező beírni: fájlt CSAK Edit/Write-tal (sed -i/python/heredoc tilos), data/history.json soha, mások fájljait ne checkoutolja, foreground parancsok max 600000 ms, kb. 30 percenként commit csak a saját fájlokra, renderek soha nem mennek gitbe, a 4177-es Studiót nem lövi le (teszt: 4188), két Blender soha párhuzamosan, Ollama csak withOllamaLock alatt, final rendert csak a main készít.
- Videógenerálás előtt: ügynökök leállítása és `ps` ellenőrzés, a main egyedül generál.
- Studio újraindítás (route-változásnál): `nohup npm run app > <scratchpad>/studio.log &`. A frontend HMR-rel frissül.
- Blender a PC-n: `.env`-ben BLENDER_REMOTE=pc (ssh alias → ladzgo-pc Tailscale-en, user lszel, ~/mascot). Darabolt render: `npx tsx src/blender/remote-cli.ts <spec> <out> [--preview] [--frames A-B --no-encode]`. A felső sávban lévő "PC … FR · N/MIN" chip mutatja az állapotot.
- 3D szabály: egy epizód = egy világ (egy díszlet, egy fényhangulat, a témához illő kellékek), a változatosság csak a kamerából jön. Ami 3D-re alkalmatlan, a formátum-router (fit3d) commentaryba küldi.

**Állapot a váltáskor**
- Kész: Render box chip (b7702a0), PC render, formátum-router, Qwen3-TTS csatornánkénti hangok, VHS-deck redesign, egyszerűsített navigáció (4 hely + nézetkapcsoló).
- Az előző sessionben két ügynök futott. Nézd meg a `git log`-ot, mit commitoltak, és indíts újakat a félbemaradt munkára:
  - **A sáv (commentary):** approve-boost a rangsorban, single-subject mix, cm-spices commentary, a megmaradt cm-* mappák jelentése. Utána a **pro Clipper** logikája és API-ja: `src/clipper`, `POST/GET /api/clipper/runs`. Bemenet YouTube-link vagy feltöltés; kimenet a legkiemelkedőbb pillanatok profi 9:16-os vágásban (reframe, feliratok, hook-cím, csend- és töltelékszó-vágás).
  - **C sáv (3D comedy):** hős figura, gag-keretezés, a cg-flight beatjeinek újrarenderelése a PC-n remote-cli-vel. Jelentse a chunkonkénti másodperceket a PC és a Mac sebességének összevetéséhez.
- Final renderek (csak a main, ügynökök nélkül): cm-wildweather (előbb `--check`, ha a Groq kvóta visszajött), cg-flight, bl-window, cm-forge. A felhasználónak jelents útvonalat, időt és QA-t.

**Következő lépések (sorrendben, lépésenként egy commit és egy rövid jelentés)**
- **Funkciók:**
  1. Közös munkasor Mac+PC (Blender a PC-n, hang/Remotion/QA a Macen párhuzamosan), ETA a Queue-n, RAM-őr, Ollama keep_alive 0.
  2. Egygombos Make video csatornánként, megállási pontokkal és QA-riporttal.
  3. Jelenetenkénti javítás a lejátszóban.
  4. Commentary forrásböngésző UI (a szerveroldal kész).
  5. Zene, effektek és borítókép.
  6. YouTube feltöltés és analitika.
  7. Ötlet-radar.
  8. Clipper UI (`studio/web/src/Clipper.tsx`), amint az A sáv API-ja megvan.
  9. Weboldalas használat, a látogató SAJÁT gépén számolva (lásd NEXT-SESSION.md 9. pont).
- **Design:**
  1. Valódi borítóképek mindenhol.
  2. Csatornaváltás glitch-átmenet.
  3. Poszter-szalag a Starton.
  4. Filmszalag a lejátszó alatt, QA-jelölt beatekkel.
  5. Élő munkaszámláló a felső sávban.
  6. Hover-videóelőnézet a kazettákon.
  7. Megtervezett üres állapotok.

**FŐ CÉL: maga a videógenerálás minősége (a user szerint ez a legfontosabb, rengeteg van még hátra)**
Minden körben legyen legalább egy sáv, amelyik közvetlenül a kész videót teszi jobbá. Ezek a felületi funkciók mellett futnak, nem utánuk.
- **Élethűbb grafika:**
  - PBR anyagok, jobb fények (HDRI, volumetrika, bloom), mélységélesség, mozgási elmosódás, színkorrekció.
  - Részletes CC0 modellek és textúrák (Poly Haven, ambientCG, Quaternius, Kenney).
  - Egy epizód = egy egységes világ.
- **Élethűbb mozgás:**
  - Easing, másodlagos mozgás, súly és lendület.
  - Fizika (rigid body, cloth, részecskék).
  - Kameramozgás: dolly, kézi remegés, parallax, motivált vágás mozgásra.
- **Karakterek:**
  - Kifejezőbb riggelt figurák: arcmimika, szájmozgás a hangra, gesztusok, ritmusra ülő gag-időzítés.
  - Visszatérő hős karakter csatornánként.
- **Elemek:**
  - Kinetikus tipográfia, infografikák, nyilak és kiemelések.
  - Ikonikus hős-kellékek, átmenetek, SFX-re szinkronizált effektek.
- **Profibb vágás:**
  - Hook az első 1 mp-ben, kb. 1–1,5 mp-es motivált vágások, J/L-vágások, beat-re vágás a zenére, pattern interrupt.
  - Feliratstílus (caption-styling skill).
  - Hangkeverés: ducking, SFX, zene.
  - Visszatérő loop a végén.
- **Hang:** természetesebb hangsúly és tempó, érzelemcímkék, kevesebb robothang.
- **Mérés:**
  - Minden javítás után QA (mute-teszt, tempó, vizuális változatosság).
  - Állókép-ellenőrzés: egy hely, egy hangulat.
  - A user saját szemével nézze meg a végeredményt. Őszinte minőségi léc: ne mondd jobbnak, ha nem az.
- **Referenciák:** a docs/REF-*.md fájlok és a memória (3D nem stock, változatos, de egy világ, comedy ref G).
