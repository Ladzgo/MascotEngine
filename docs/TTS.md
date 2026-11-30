# Voice engines (docs/VOICE.md is the script-writing guide; this file is about the spoken voice)

Setup: `npm run setup:voice` (uv + Python 3.12 venv `.venv-tts`, about 700 MB of models in `data/models/tts`; `VOICE_SMALL=1` skips Kokoro and the English Piper voice). `npm run doctor` shows the state and the fix command.

| Engine | Where | Languages | Notes |
|---|---|---|---|
| `kokoro` | local, Apache-2.0, Kokoro-82M (326 MB + 28 MB voices) | English | Most natural offline English. Default voice `am_fenrir` (male, see the bake-off below); `af_heart` (female) or others via `TTS_VOICE_KOKORO`. |
| `piper` | local, MIT | Hungarian (anna, berta, imre medium), English (ryan high) | Best offline Hungarian. Voice via `TTS_VOICE_PIPER=hu_HU-imre-medium`. |
| `edge` | online, keyless Microsoft neural voices | en (Andrew Multilingual default, male; Ava, Brian), hu (Noemi, Tamas), de, es | Sends the script text to Microsoft. Never chosen by `auto` unless `TTS_ONLINE=1`; select it explicitly in Studio > Settings. Voice via `TTS_VOICE_EDGE`. |
| `chatterbox` | local, MIT (Resemble AI), own torch venv `data/models/chatterbox-venv` + ~6 GB weights in `~/.cache/huggingface` | English | Most expressive in the proxy test; ~4x slower than real time on Apple MPS; outputs carry Resemble's inaudible Perth watermark. Never picked by `auto`; choose it in the Studio or `--engine chatterbox`. |
| `qwen` | local, Apache-2.0 (Qwen3-TTS 12Hz 1.7B Base) via mlx-audio 0.6.8 (MIT, Apple-native) in `data/models/mlx-venv` | English | Clones one designed voice from `data/voices/<name>.json` so every call sounds the same. ~1 min per sentence on M1 next to Blender. Speed via ffmpeg `atempo`. Picked when the voice id is `qwen:<name>`. |
| `say` | macOS built-in | many | Robotic. Last fallback. |

`auto` order: English kokoro, piper; other languages piper; then `say`.

Pipeline per scene: numbers, currency, percent, years and abbreviations become words (`src/pipeline/speech.ts`, English and Hungarian numerals) -> narration cut into clauses with a speed of 0.83-0.94 per clause (numbers 0.78-0.80; per-voice factor `VOICE_RATE` in neural.ts) (stressed phrases slower, questions lift) and pauses by punctuation (period 280 ms, question 340, comma 120, dash 220, +-60 ms jitter) -> engine -> 70 Hz high-pass, faint short room reflection, edge trim -> whisper alignment against the written narration -> mix (de-ess, compression, room tone, music ducking, two-pass -14 LUFS). SSML is not used: none of the three engines honours it reliably (edge-tts drops it), prosody comes from clause rate and pauses.

A/B: `npm run voice-test -- --text "..." --lang en|hu` writes `out/voice-test/<engine>.wav` (loudness-matched to about -14 LUFS), prints duration and LUFS and opens the files.

Recommendation: English channels Kokoro `am_fenrir` (male narrator, default since 2026-11-28); Hungarian channels Piper `hu_HU-anna-medium` offline, or edge `hu-HU-NoemiNeural` when sending the text to Microsoft is acceptable (it is the most natural Hungarian here).

## Listening-proxy comparison (2026-11-27)
Same 3 English Short scripts (ep013, ep015, zzb-o1; 104-123 spoken words each), one pass per voice at speed 0.89, no clause pauses. Measured with `.venv-tts` numpy: wpm, pause share and longest pause (runs under -40 dB of peak, >= 150 ms), pitch variability = F0 standard deviation in semitones (autocorrelation tracker, voiced frames). Higher pitch variability = less monotone; the bar is 150-170 wpm and no pause over 0.4 s.

| Voice | wpm | pause share | longest pause | pitch var (st) | note |
|---|---|---|---|---|---|
| chatterbox (MPS) | 174 | 14.1% | 0.52 s | **5.16** | most expressive; real-time factor 4.06 |
| piper en_US-ryan-high | 174 | 2.7% | 0.27 s | 4.52 | almost no breathing gaps: reads as a run-on |
| kokoro am_puck | 175 | 6.6% | 0.80 s | 4.44 | |
| kokoro am_fenrir | 170 | 8.7% | 0.40 s | 4.29 | best kokoro on the bar (pace + pauses) |
| kokoro af_heart (default) | 148 | 16.4% | 0.59 s | 3.69 | calm, needs the pipeline's clause speeds to reach 150-170 |
| kokoro am_michael | 135 | 15.2% | 0.66 s | 3.62 | slow |
| kokoro af_bella | 144 | 17.0% | 0.63 s | 3.47 | |
| kokoro bm_george | 145 | 15.5% | 0.51 s | 3.05 | |
| kokoro bf_emma | 164 | 15.7% | 0.70 s | 2.16 | flattest: avoid |
| kokoro af_nicole | 93 | 34.1% | 1.52 s | 3.84 | whisper style: unusable |

Decision (2026-11-27, superseded below): `af_heart` stayed the default; `am_fenrir` was the recommended male voice.

## Male narrator bake-off (2026-11-28): `am_fenrir` is the default
The user wants a male, punchy narrator. Every local male English voice (11 Kokoro + Piper ryan) read the same Short (sc-moon2, 12 beats, 93 spoken words) through the real clause pipeline (`renderSpeech`: clause speeds, pauses, emphasis, `VOICE_RATE`), scenes trimmed and joined with 0.25 s gaps. Measured with `.venv-tts` numpy (pause = under -40 dB for >= 150 ms; F0 by autocorrelation 60-300 Hz; pitch var = F0 std in semitones; range = p5-p95) and a whisper base.en word-match check (all 95-100%: every voice is intelligible, so it does not decide).

| Voice | wpm | pause share | longest pause | median F0 | pitch var (st) | range (st) | note |
|---|---|---|---|---|---|---|---|
| **kokoro am_fenrir** | **161** | 13.3% | 0.43 s | 139 Hz | **4.36** | 15.3 | on the pace bar, lively, firm low-mid timbre; Kokoro's best-graded US male: **default** |
| kokoro am_liam | 151 | 10.2% | 0.38 s | 121 Hz | 4.42 | 15.9 | lively but a lower-quality Kokoro voice (less training data), slightly soft |
| kokoro am_eric | 157 | 11.7% | 0.47 s | 161 Hz | 4.16 | 15.0 | higher, lighter: reads younger/less punchy |
| piper en_US-ryan-high | 170 | 10.9% | 0.27 s | 168 Hz | 4.58 | 15.4 | fast, few breaths: run-on feel (2026-11-27 test), fallback engine |
| kokoro am_adam | 166 | 12.4% | 0.37 s | 125 Hz | 3.42 | 12.0 | flatter |
| kokoro am_michael | 161 | 15.3% | 0.63 s | 122 Hz | 3.16 | 10.3 | calm, flat, long gaps |
| kokoro am_puck | 160 | 13.6% | 0.42 s | 119 Hz | 2.75 | 8.6 | flattest on this script |
| kokoro bm_lewis | 142 | 17.3% | 0.39 s | 99 Hz | 4.38 | 13.4 | deep British, slow |
| kokoro bm_george | 129 | 13.1% | 0.41 s | 148 Hz | 3.80 | 13.6 | British, slow |
| kokoro bm_fable | 118 | 7.7% | 0.37 s | 126 Hz | 4.74 | 15.5 | most pitch movement but far too slow |
| kokoro bm_daniel | 139 | 10.1% | 0.44 s | 130 Hz | 3.24 | 10.8 | |
| kokoro am_onyx | 143 | 16.0% | 0.84 s | 89 Hz | 2.67 | 9.0 | very deep, flat, slow |
| kokoro am_echo | 134 | 16.8% | 0.52 s | 109 Hz | 4.24 | 13.9 | slow |

Decision: `am_fenrir` is the `auto` English default (`VOICES.kokoro.en` in src/pipeline/neural.ts; VOICE_RATE 0.94 already calibrated). It is the only voice that is on the 150-170 wpm bar with no pause over 0.45 s AND in the top pitch-variability group, with a firm male timbre. The edge (online, opt-in) English default is now the male `en-US-AndrewMultilingualNeural`. `af_heart` (female) stays available: `TTS_VOICE_KOKORO=af_heart`. Old episodes re-voice on their next run (the voice is part of the audio cache key). Chatterbox's built-in reference voice is not male; it stays opt-in.

## Groq Orpheus (canopylabs/orpheus-v1-english), 2026-11-28: blocked, not wired
Groq lists `canopylabs/orpheus-v1-english` (OpenAI-style `POST /openai/v1/audio/speech`, voices such as troy/austin/daniel, free tier) for this key, but every request answers HTTP 400 `model_terms_required`: the org admin has to accept the model terms once at https://console.groq.com/playground?model=canopylabs%2Forpheus-v1-english. An agent cannot do that, so there is no A/B against `am_fenrir` yet and no engine adapter (none is written before a listening test shows it is clearly better). After accepting: `curl https://api.groq.com/openai/v1/audio/speech -H "Authorization: Bearer $GROQ_API_KEY" -H 'Content-Type: application/json' -d '{"model":"canopylabs/orpheus-v1-english","voice":"troy","input":"...","response_format":"wav"}' -o orpheus.wav`, then measure it like the bake-off above. Note it is online (script text goes to Groq) and the free tier has a daily audio quota, so it could only be an opt-in engine with Kokoro as the fallback. `am_fenrir` stays the default.

## 3D sound design (2026-11-30): sound on what visibly happens
Refs A/C/E put a sound on every visible action (hammer hits, metal clinks, whooshes on camera whips, cracks) over a quiet bed. For `style.format: '3d'` the mix (`mixAudio`, src/pipeline/audio.ts) reads `episodes/<id>/blender/spec.json` and `actionCues` (src/director/sfx3d.ts) turns each beat's actions into cues at `startSec + at * durSec` of the decisions timeline (at mix time, because make3d writes the spec after `direct`):

| Spec action | Cue | Source |
|---|---|---|
| hammer move/rotate ending together with another object's move (the stroke; the raise is silent) | `clank` | Kenney CC0 `scifi-impact-metal` samples, synth fallback |
| move of a nail/screw/nut/washer/rivet (not under a hammer) | `clink` at its end | Kenney CC0 `rpg-metal-click/latch`, synth fallback |
| shake of `shakelines` / `rivet_gun` | `rattle` for the shake's length | synth (irregular metal taps) |
| spin of a nut/screw | `ratchet` for the spin | synth (thread clicks) |
| sparks moving/spinning; `cool` | `hiss` (weld crackle; quench max 0.25 of the beat) | synth |
| grow of a `crack`; any `squash` | `crack`; `clank` | synth |
| beat `move: "whip"` (not beat 1) | `whoosh` | synth |

Same kind within 0.15 s merges, clinks under a rattle are dropped. Gains (`SFX_GAIN`) keep every new cue's active RMS 8+ dB under a real narration (`npx tsx scripts/qa/sfxAudit.ts episodes/<id>/build/voice.wav`), and the voice sidechain ducks the SFX bus further; the music bed stays at -18 dB, ducked. Measured on bl-rivet (its voice and spec re-mixed in a scratch copy, nothing of the episode touched): **-14.4 LUFS integrated, true peak -1.7 dBTP, voice minus SFX 10.7 dB** (`scripts/audio-check.sh`), the hammer clank lands on the frame the hammer meets the nail (2.27 s).

## Voice per channel: designed Qwen3 voices (2026-11-30, user approved)

Resolution (`episodeVoice` in `src/pipeline/tts.ts`): the episode's `style.voice`, else the format's (`FORMAT_VOICE`: commentary = `qwen:hype`), else the channel's `style.voice` in `channels/<id>/channel.json`. The engine comes from the voice id prefix (`qwen:` / `chatterbox:`) unless `--engine` names one (`engineFor`).

| voice id | ref | description (prompt to Qwen3-TTS VoiceDesign, not a real person) | used for |
|---|---|---|---|
| `qwen:storyteller` | designs/q1.wav | confident male, late 20s, slightly husky, brisk | how-it-works (3D facts) |
| `qwen:magnetic` | designs/q2.wav | deep attractive male ~30, a bit mischievous, documentary YouTuber | curious, default (Money Myths) |
| `qwen:hype` | designs/q3.wav | energetic ~25, amazed, viral Shorts narrator | every commentary episode |
| `qwen:deadpan` | designs/q4.wav | dry, fast, sarcastic, slightly nasal sitcom narrator | comedy (Backfire) |

How a voice is made: `data/models/mlx-venv/bin/python scripts/tts/voiceDesign.py text.txt outdir tag="description"` (VoiceDesign model, one paragraph take, 24 kHz wav) -> pick by ear -> `data/voices/<name>.json` `{ref, ref_text, design}`. VoiceDesign itself draws a new speaker on every call, so it is never used for episodes; the Base model clones the chosen take (`ref_audio` + `ref_text`). Check 2026-11-30: three separate calls with new text, speaker-embedding cosine to q1 0.993-0.994 against 0.978 to q2, so the same voice every call.

Whole-take lesson: chatterbox and qwen restart their melody on every call, and per-sentence takes sounded AI to the user. Both are "whole-take" engines (`WHOLE_TAKE` in neural.ts): consecutive scenes up to ~300 chars are voiced in one take and cut apart midway between the aligner's words (`voiceTogether`). bl-window: 12 scenes in 3 takes, 34.8 s, ~9 min with Blender running; cm-forge 13 scenes 2.5 min.
