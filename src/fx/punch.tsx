import React from 'react';
import {DISPLAY, SANS, clamp, easeOut, spring} from '../theme';
import {buildPhrases, isFunctionWord, type CaptionWord, type Phrase} from './captions';
import {numeralize} from '../pipeline/speech';
import {isFootageLed} from '../fullbleed/episodePlan';
import type {Episode} from '../schema';

/** Shorts: at most this many words on screen per cue (caption-styling, punchy short-form captions). */
export const SHORTS_CUE_WORDS = 3;
/** The cues an Episode shows (Episode.tsx) and render.ts writes to the .srt, so the assemble gate checks what is on screen.
 *  Mode: style.captions, else sentence on 3d, one word on a footage-led Short, phrases otherwise; a vertical video caps a cue at 3 words. */
export function episodeCaptions(ep: Pick<Episode, 'look' | 'style' | 'scenes'>, sw: CaptionWord[][], vertical: boolean): {mode: string; phrases: Phrase[]} {
  // a vertical full-bleed Short defaults to 'pro' (user 12-01: captions like top Shorts); long videos keep the calmer sentence/phrase cues
  const mode: string = ep.style?.captions ?? (vertical && ep.look === 'fullbleed' ? 'pro' : undefined) ?? (ep.style?.format === '3d' ? 'sentence' : undefined) ?? (vertical && isFootageLed(ep.scenes) ? 'word' : 'phrase');
  const one = mode === 'word' || mode === 'pop', sentence = mode === 'sentence' || mode === 'reveal'; // 'pro' chunks like punch (1-3 words per sense unit)
  if (vertical) return {mode, phrases: sentence ? buildSentencePhrases(sw, SHORTS_CUE_WORDS) : buildPunchPhrases(sw, one ? 1 : SHORTS_CUE_WORDS)};
  return {mode, phrases: ep.look !== 'fullbleed' ? buildPhrases(sw) : sentence ? buildSentencePhrases(sw) : buildPunchPhrases(sw, one ? 1 : 4)};
}

/** 'punch' caption preset: 2-3 words at a time, centred in the lower third, heavy white type with a black outline, current keyword yellow. */
const NUM = /^(\d[\d,.]*%?|\$\d[\d,.]*|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|half|twenty-\w+)$/i;
const UNIT = /^(years?|months?|weeks?|days?|hours?|percent|dollars?|euros?|times|thousand|million|billion|hundred|cents?|%)$/i;
const bare = (w: string) => w.replace(/[^\w$%.,-]/g, '').replace(/[.,;:!?]+$/, '');
/** Words that must not end a caption chunk (the phrase would dangle: "EIGHTEEN YEARS TO"). */
const DANGLING = new Set('a an the of to in on at for and or but with as by from than then that this your their its is are was were be it you we they if so not no into over under about'.split(' '));
/** Words that open a new sense unit, so a cut right before them reads naturally ("A YEAR OF THEM | COSTS $1,825"). */
const STARTERS = new Set('the a an your my our their his her this these those to in on at for with from by into over under about and but or so because if when while than then who which until unless before after since'.split(' '));
/**
 * 'punch' preset chunks: 1-4 words per sense unit. Each clause (cut at punctuation) is split by a small cost search instead of
 * greedily taking 3 words: never between a number and its unit, never ending on a dangling function word, not before "of",
 * preferably right before a starter word, and single words or long chunks only when nothing better fits.
 */
const NUMV = /^(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|point)$/;
/** Spoken number words (the aligner returns what TTS said) back to numerals for the captions: 'one thousand eight hundred twenty five dollars' -> one '$1,825' token
 *  spanning the same time (ep011: 'TWENTY FIVE DOLLARS' read as $25). Small counts stay words, as in the narration (numeralize decides). */
export function numeralWords(ws: CaptionWord[]): CaptionWord[] {
  const out: CaptionWord[] = [], low = (w: CaptionWord) => w.w.toLowerCase().replace(/[^a-z-]/g, '');
  for (let i = 0; i < ws.length; i++) {
    let j = i;
    const isNum = (x: CaptionWord | undefined) => !!x && low(x).split('-').every(y => NUMV.test(y));
    while (j < ws.length) {
      const ok = isNum(ws[j]) || (j > i && low(ws[j]) === 'and' && isNum(ws[j + 1])) || (j === i && low(ws[j]) === 'a' && isNum(ws[j + 1]));
      if (!ok) break;
      j++;
      if (/[.,;:!?]$/.test(ws[j - 1].w)) break; // a clause end closes the number
    }
    if (j > i && j < ws.length && /^(dollars?|percent)$/.test(low(ws[j])) && !/[.,;:!?]$/.test(ws[j - 1].w)) j++;
    if (j - i < 2) { out.push(ws[i]); continue; }
    const run = ws.slice(i, j), tail = /[.,;:!?]+$/.exec(run[run.length - 1].w)?.[0] ?? '', n = numeralize(run.map(w => w.w.replace(/[.,;:!?]+$/, '')).join(' '));
    if (!/\d/.test(n) || /[a-z]{3,}/i.test(n.replace(/\b(million|billion|thousand)\b/gi, ''))) { out.push(ws[i]); continue; } // only a clean number replaces the words
    out.push({...run[0], w: n + tail, end: run[run.length - 1].end});
    i = j - 1;
  }
  return out;
}
/** maxWords 1 = one word per cue, the footage-commentary Short look (docs/VISUAL-BAR.md reference set 2, B and D). */
export function buildPunchPhrases(sceneWords: CaptionWord[][], maxWords = 4): Phrase[] {
  const out: Phrase[] = [];
  for (const ws0 of sceneWords) {
    const ws = numeralWords(ws0);
    let a = 0;
    ws.forEach((w, k) => {
      if (!/[.!?,;:]$/.test(w.w) && k < ws.length - 1) return;
      for (const cur of chunkClause(ws.slice(a, k + 1), maxWords)) out.push({start: cur[0].start, end: cur[cur.length - 1].end, words: cur});
      a = k + 1;
    });
  }
  return out;
}
function chunkClause(c: CaptionWord[], maxWords: number): CaptionWord[][] {
  if (maxWords === 1) return c.map(w => [w]);
  const low = (k: number) => bare(c[k].w).toLowerCase();
  const glued = (k: number) => NUM.test(bare(c[k].w)) && (UNIT.test(bare(c[k + 1].w)) || NUM.test(bare(c[k + 1].w)));
  const best = [0, ...c.map(() => Infinity)], from = c.map(() => 0).concat(0);
  for (let e = 1; e <= c.length; e++) for (let n = 1; n <= Math.min(maxWords, e); n++) {
    const s = e - n, chars = c.slice(s, e).reduce((x, w) => x + bare(w.w).length, 0);
    let cost = 1 + (n === 1 && c.length > 1 ? 4 : n === 4 ? 0.3 : 0) + Math.max(0, chars - 18) * 0.5; // 1 per chunk: fewer, fuller chunks win ties
    if (e < c.length) cost += (glued(e - 1) ? 20 : 0) + (DANGLING.has(low(e - 1)) ? 8 : 0) + (low(e) === 'of' ? 2 : 0) - (STARTERS.has(low(e)) || (/^\w{3,}ly$/.test(low(e)) && !/^(daily|weekly|monthly|yearly|early|only|likely|family|friendly|costly)$/.test(low(e))) ? 1 : 0); // adverbs open a unit too ("QUIETLY EATS")
    if (best[s] + cost < best[e]) { best[e] = best[s] + cost; from[e] = s; }
  }
  const res: CaptionWord[][] = [];
  for (let e = c.length; e > 0; e = from[e]) res.unshift(c.slice(from[e], e));
  return res;
}

const isKey = (w: string) => /\d|%|\$/.test(w) || !isFunctionWord(w);
/** A phrase deserves a punch word when it carries a number or a long content word; only every 4th such phrase gets one so it stays special. */
/** Phrases that get the big punch word: a qualifying word, and at least PUNCH_GAP s after the previous punch (QUALITY-PLAN 9: max 1 per 6-8 s). */
export const PUNCH_GAP = 6.5;
export function punchSchedule(phrases: Phrase[]): Set<number> {
  const out = new Set<number>();
  let last = -Infinity;
  phrases.forEach((p, i) => { if (p.start - last >= PUNCH_GAP && punchWord(p, 0)) { out.add(i); last = p.start; } });
  return out;
}
// only a real number reveal ('250', '$1,825'): a word punch ('THOUSANDS') above the same word in the caption was a second text layer saying it twice (VISUAL-BAR)
export const punchWord = (p: Phrase, n: number): CaptionWord | undefined => (n % 4 === 0 ? p.words.find(w => /\d/.test(w.w) && !NO_PUNCH.test(w.w) && !/^(19|20)\d\d\W*$/.test(w.w)) : undefined);
// framing words ("The takeaway: ...") say nothing about the sentence: never the big punch word
/** A bare verb or verb form says nothing alone on screen ("CREATES", "KEEPING"): punch words and headlines are nouns, numbers or adjectives. Heuristic, no POS tagger. */
export const isBareVerb = (w: string) => { const x = w.toLowerCase().replace(/[^a-z]/g, ''); return /^(creates?|makes?|causes?|keeps?|gets?|means?|becomes?|leads?|adds?|takes?|gives?|helps?|lets?|needs?|shows?|turns?|stays?|goes|comes?|happens?|seems?|feels?|tells?|forces?|drives?|pushes?|pulls?|matters?|works?|changes?|stops?|starts?|equals?|triggers?|explains?|says?|imagine|understand|believe|picture|bought|think|know|consider|notice|guess|wonder|realize|realise|might|could|would|should|must|important|sensible|interesting)$/.test(x) || /(ates|izes|ises|ifies|ing|ed)$/.test(x) && x.length > 4; };
/** On-screen number: en-US separators, and millions/billions short ("$10000000" -> "$10M", "1825" -> "1,825"). Non-numbers pass through. */
export function screenNumber(w: string): string {
  const m = /^(\$?)([\d,]+(?:\.\d+)?)(%?)$/.exec(w);
  if (!m) return w;
  const n = Number(m[2].replace(/,/g, ''));
  if (!Number.isFinite(n) || /^\d{4}$/.test(m[2]) && !m[1] && !m[3] && n >= 1900 && n <= 2100) return w; // years stay "2024"
  const short = n >= 1e9 ? `${+(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n.toLocaleString('en-US', {maximumFractionDigits: 2});
  return `${m[1]}${short}${m[3]}`;
}
const NO_PUNCH = /^(takeaways?|yourself|insights?|follow|basically|actually|remember)\W*$|['’]s\W*$/i; // possessives ("PHONE'S") read as a typo on their own

export const PunchCaptions: React.FC<{phrases: Phrase[]; t: number; accent: string; w: number; h: number; punch?: boolean}> = ({phrases, t, accent, w, h, punch = true}) => {
  let idx = -1;
  phrases.forEach((p, i) => { if (t >= p.start - 0.04 && t <= p.end + 0.3) idx = i; });
  if (idx < 0) return null;
  const phrase = phrases[idx], enter = clamp((t - (phrase.start - 0.04)) / 0.12), tall = h > w;
  // one big line in the lower third, inside the Shorts safe zone (above the title/handle, left of the buttons): shrinks to fit instead of wrapping
  const chars = phrase.words.reduce((a, x) => a + x.w.replace(/[.,;:!?]+$/, '').length, 0), size = Math.min(tall ? 88 : 72, (w * 0.84) / (chars * 0.66 + (phrase.words.length - 1) * 0.62));
  // the big punch word only on a real number reveal ('250', not 'THOUSANDS'), and the caption then leaves that word out: one text layer says it once
  const sched = React.useMemo(() => punchSchedule(phrases), [phrases]), pw = punch && sched.has(idx) ? punchWord(phrase, 0) : undefined;
  const stroke = `${size * 0.11}px #000`; // the stroke paints outside the glyph box, so the gap below must cover it plus the active-word scale
  return (
    <>
      <div style={{position: 'absolute', left: 0, right: 0, top: tall ? h * 0.7 : h * 0.78, display: 'flex', justifyContent: 'center', columnGap: size * 0.62, rowGap: size * 0.1, flexWrap: 'nowrap', whiteSpace: 'nowrap', padding: `0 ${w * 0.08}px`, opacity: Math.min(1, enter * 2), transform: `scale(${0.88 + 0.12 * spring(enter)})`}}>
        {phrase.words.map((x, i) => {
          if (x === pw && t >= pw.start) return null;
          const active = phrase.words.length > 1 && t >= x.start - 0.02 && t < x.end + 0.1 && isKey(x.w);
          return <span key={i} style={{fontFamily: DISPLAY, fontSize: size, lineHeight: 1.05, textTransform: 'uppercase', color: active ? '#ffe033' : '#fff', WebkitTextStroke: stroke, paintOrder: 'stroke fill', textShadow: '0 5px 0 rgba(0,0,0,0.5)', transform: `scale(${active ? 1.04 : 1})`, display: 'inline-block'}}>{x.w.replace(/[.,;:!?]+$/, '')}</span>;
        })}
      </div>
      {pw && (() => {
        // three designed looks, rotating per punch (the same tilted pill every time read as a template): accent pill, white word over a wiping accent bar, accent word on its own
        const e = easeOut(clamp((t - pw.start) / 0.14)), word = pw.w.replace(/[.,;:!?]+$/, ''), look = [...sched].indexOf(idx) % 3;
        const ps = Math.min(tall ? 200 : 170, (w * 0.8) / (Math.max(3, word.replace(/\W/g, '').length) * 0.95 + 0.6)); // fits the frame incl. padding and the tilt (BEFORE was clipped, ep011; SCREENS at 0.8 em/glyph too, ep015)
        const wipe = easeOut(clamp((t - pw.start - 0.08) / 0.25)), base: React.CSSProperties = {fontFamily: DISPLAY, fontSize: ps, textTransform: 'uppercase', display: 'inline-block', lineHeight: 1};
        return (
          <div style={{position: 'absolute', left: 0, right: 0, top: tall ? 330 : h * 0.1, textAlign: 'center', opacity: e, transform: look === 0 ? `rotate(${-4 * e}deg) scale(${0.6 + 0.4 * e})` : look === 1 ? `translateY(${(1 - e) * 40}px)` : `scale(${1.25 - 0.25 * e})`}}>
            {look === 0 && <span style={{...base, color: '#fff', background: accent, padding: `0.06em ${ps * 0.2}px`, borderRadius: ps * 0.12, boxShadow: '0 12px 40px rgba(0,0,0,0.5)', WebkitTextStroke: `${ps * 0.03}px rgba(0,0,0,0.35)`}}>{word}</span>}
            {look === 1 && <span style={{...base, position: 'relative', color: '#fff', textShadow: '0 6px 24px rgba(0,0,0,0.6)'}}><span style={{position: 'absolute', left: '-4%', bottom: '-2%', height: '32%', width: `${108 * wipe}%`, background: accent, borderRadius: ps * 0.06, zIndex: -1}} />{word}</span>}
            {look === 2 && <span style={{...base, color: accent, WebkitTextStroke: `${ps * 0.035}px #fff`, paintOrder: 'stroke fill', textShadow: '0 10px 0 rgba(0,0,0,0.35), 0 20px 50px rgba(0,0,0,0.5)'}}>{word}</span>}
          </div>);
      })()}
    </>
  );
};

/** 'pop' captions (ref G comedy): ONE word at a time, centred mid-frame, white with a dark outline, the beat's key nouns (scene.emphasis)
 *  yellow; a quick scale-in per word. */
export const PopCaptions: React.FC<{phrases: Phrase[]; t: number; w: number; h: number; keys: Set<string>}> = ({phrases, t, w, h, keys}) => {
  const p = phrases.find(x => t >= x.start - 0.03 && t <= x.end + 0.12);
  if (!p) return null;
  const word = p.words.map(x => x.w).join(' ').replace(/[.,;:!?]+$/, ''), key = keys.has(word.toLowerCase().replace(/[^a-z0-9']/g, ''));
  const size = Math.min(w * 0.13, (w * 0.86) / (Math.max(3, word.length) * 0.62)), e = spring(clamp((t - p.start + 0.03) / 0.1));
  return (
    <div style={{position: 'absolute', left: 0, right: 0, top: h * 0.46, textAlign: 'center', transform: `scale(${0.8 + 0.2 * e})`}}>
      <span style={{fontFamily: DISPLAY, fontSize: size, lineHeight: 1, textTransform: 'uppercase', color: key ? '#ffd21f' : '#fff', WebkitTextStroke: `${size * 0.1}px #111`, paintOrder: 'stroke fill', textShadow: '0 6px 0 rgba(0,0,0,0.45)'}}>{word}</span>
    </div>
  );
};

/** Where 'pro' captions sit (top of the line, share of the height): above the Shorts UI (title/handle from ~80 %), moved below a
 *  3D subject that reaches into the usual band (subject centre y > 0.56). Pure. */
export const proCaptionTop = (focusY?: number) => (focusY !== undefined && focusY > 0.56 ? 0.75 : 0.66);
/** Key word in a 'pro' cue: a number, an emphasis noun, or a content word of 7+ letters: shown bigger. */
export const proKey = (w: string, keys: Set<string>) => { const b = w.toLowerCase().replace(/[^a-z0-9$%']/g, ''); return /\d/.test(b) || keys.has(b) || (b.length >= 7 && !isFunctionWord(b)); };

/** 'pro' captions (top Shorts style): the cue's 1-3 words build up as they are spoken (each pops in on its start), the word being said
 *  is in the accent colour and a little larger, key words (numbers, emphasis, long nouns) are bigger throughout; heavy white type with a
 *  black outline, one line, inside the 9:16 safe zone (8-84 % of the width, clear of the right-hand buttons). */
export const ProCaptions: React.FC<{phrases: Phrase[]; t: number; w: number; h: number; accent: string; keys: Set<string>; focusY?: number}> = ({phrases, t, w, h, accent, keys, focusY}) => {
  const p = phrases.find(x => t >= x.start - 0.05 && t <= x.end + 0.25);
  if (!p) return null;
  const ws = p.words.map(x => ({...x, w: x.w.replace(/[.,;:!?]+$/, ''), key: proKey(x.w, keys)}));
  // width in em: display caps run ~0.8 em per glyph, the active word scales 1.08 and the stroke paints outside: gaps of 0.55 em ("THEEDGES" touched at 0.3)
  const emOf = (k: number) => ws.reduce((a, x) => a + x.w.length * (x.key ? k : 1) * 0.8 + 0.24, 0) + (ws.length - 1) * 0.55;
  // a long cue ("CLIPPING DETECTABLE") drops the key-word bump instead of shrinking everything to a whisper
  const kb = (w * 0.76) / Math.max(3, emOf(1.25)) >= w * 0.075 ? 1.25 : 1, one = Math.min(w * 0.11, (w * 0.76) / Math.max(3, emOf(kb)));
  // still too small on one line (two long words, ~5 % of the width): wrap onto two lines sized by the longest word
  const wrap = one < w * 0.075 && ws.length > 1, size = wrap ? Math.min(w * 0.11, (w * 0.76) / Math.max(3, ...ws.map(x => x.w.length * 0.8 + 0.24))) : one;
  const stroke = `${size * 0.16}px #000`; // paint-order stroke-under-fill shows half of it
  return (
    <div style={{position: 'absolute', left: w * 0.08, width: w * 0.76, top: h * (proCaptionTop(focusY) - (wrap ? 0.03 : 0)), display: 'flex', flexWrap: wrap ? 'wrap' : 'nowrap', justifyContent: 'center', alignItems: 'baseline', columnGap: size * 0.55, whiteSpace: 'nowrap'}}>
      {ws.map((x, i) => {
        const shown = t >= x.start - 0.05, active = t >= x.start - 0.02 && t < x.end + 0.08, e = spring(clamp((t - x.start + 0.05) / 0.12));
        return <span key={i} style={{fontFamily: DISPLAY, fontSize: size * (x.key ? kb : 1), lineHeight: 1.05, textTransform: 'uppercase', color: active ? accent : x.key ? '#ffe033' : '#fff',
          WebkitTextStroke: stroke, paintOrder: 'stroke fill', textShadow: '0 6px 0 rgba(0,0,0,0.5)', display: 'inline-block', opacity: shown ? 1 : 0, padding: `0 ${size * 0.12}px`, // the stroke paints outside the glyph box: own padding, flex gap alone let long key words touch
          transform: `scale(${shown ? (0.7 + 0.3 * e) * (active ? 1.08 : 1) : 0.7}) translateY(${shown ? (1 - e) * size * 0.25 : 0}px)`}}>{x.w}</span>;
      })}
    </div>
  );
};

/** Onomatopoeia stickers (ref G): a tilted word in a second colour, popping in at its time (s, same clock as `t`) and holding ~0.9 s. */
export const Stickers: React.FC<{items: {text: string; start: number}[]; t: number; w: number; h: number}> = ({items, t, w, h}) => (
  <>{items.filter(s => t >= s.start && t < s.start + 0.9).map((s, i) => {
    const e = spring(clamp((t - s.start) / 0.12)), size = Math.min(w * 0.15, (w * 0.7) / (s.text.length * 0.62)), left = (s.text.length * 7 + Math.round(s.start * 10)) % 2 ? 0.08 : 0.3;
    return <div key={i} style={{position: 'absolute', left: w * left, top: h * 0.22, transform: `rotate(${left < 0.2 ? -9 : 7}deg) scale(${0.4 + 0.6 * e})`, fontFamily: DISPLAY, fontSize: size, lineHeight: 1, color: '#2ee6ff', WebkitTextStroke: `${size * 0.09}px #10133a`, paintOrder: 'stroke fill', textShadow: '0 8px 0 rgba(16,19,58,0.6)'}}>{s.text}</div>;
  })}</>
);

/** 'sentence' captions (3D Shorts, refs A/E): one sentence (or half of a long one) per cue, at most `max` words, split evenly. */
export function buildSentencePhrases(sceneWords: CaptionWord[][], max = 9): Phrase[] {
  const out: Phrase[] = [];
  for (const ws0 of sceneWords) {
    const ws = numeralWords(ws0);
    let a = 0;
    ws.forEach((w, k) => {
      if (!/[.!?]$/.test(w.w) && k < ws.length - 1) return;
      // a long sentence splits at the comma nearest its middle (not after "and"), else evenly
      let s = ws.slice(a, k + 1);
      while (s.length > max) {
        const commas = s.map((x, j) => (j >= 2 && j <= s.length - 3 && /,$/.test(x.w) ? j + 1 : 0)).filter(Boolean);
        const at = commas.length ? commas.reduce((b, j) => (Math.abs(j - s.length / 2) < Math.abs(b - s.length / 2) ? j : b)) : Math.ceil(s.length / Math.ceil(s.length / max));
        const c = s.slice(0, Math.min(at, max)); out.push({start: c[0].start, end: c[c.length - 1].end, words: c}); s = s.slice(c.length);
      }
      if (s.length) out.push({start: s[0].start, end: s[s.length - 1].end, words: s});
      a = k + 1;
    });
  }
  return out;
}
/** Word-reveal captions (ref F): the line builds as words are spoken, the active word bright white, earlier words dim grey, numbers and names
 *  in a thin outline box; sentence case, top zone (~15-20% height) above the stage. */
export const RevealCaptions: React.FC<{phrases: Phrase[]; t: number; w: number; h: number}> = ({phrases, t, w, h}) => {
  const p = phrases.find(x => t >= x.start - 0.05 && t <= x.end + 0.35);
  if (!p) return null;
  const chars = p.words.reduce((a, x) => a + x.w.length + 1, 0), size = Math.min(w * 0.062, (w * 0.86 * 2) / (chars * 0.52));
  const cur = p.words.reduce((a, x, i) => (t >= x.start - 0.03 ? i : a), 0);
  return (
    <div style={{position: 'absolute', left: w * 0.07, width: w * 0.86, top: h * 0.14, textAlign: 'center', fontFamily: SANS, fontWeight: 700, fontSize: size, lineHeight: 1.3}}>
      {p.words.map((x, i) => {
        if (t < x.start - 0.03) return null;
        const boxed = /\d/.test(x.w) || (i > 0 && /^[A-Z][a-z]/.test(x.w)), word = x.w.replace(/[,;:]$/, '');
        return <span key={i} style={{display: 'inline-block', margin: `0 ${size * 0.13}px`, color: i === cur ? '#fff' : '#8d939c', ...(boxed ? {border: `${Math.max(2, size * 0.04)}px solid ${i === cur ? '#fff' : '#8d939c'}`, borderRadius: size * 0.16, padding: `0 ${size * 0.14}px`} : {}), textShadow: '0 2px 6px rgba(0,0,0,0.6)', opacity: clamp((t - x.start + 0.03) / 0.08)}}>{word}</span>;
      })}
    </div>
  );
};
/** Sentence captions: white sentence case, max 2 lines, thin shadow, centred at ~68% height (refs A/E); a short fade, no pop. */
export const SentenceCaptions: React.FC<{phrases: Phrase[]; t: number; w: number; h: number}> = ({phrases, t, w, h}) => {
  const p = phrases.find(x => t >= x.start - 0.05 && t <= x.end + 0.25);
  if (!p) return null;
  const text = p.words.map(x => x.w).join(' ').replace(/[,;:]$/, ''), size = Math.min(w * 0.058, (w * 0.84 * 2) / (text.length * 0.5));
  return <div style={{position: 'absolute', left: w * 0.08, width: w * 0.84, top: h * 0.68 - size * 1.2, textAlign: 'center', fontFamily: SANS, fontWeight: 700, fontSize: size, lineHeight: 1.2, color: '#fff', WebkitTextStroke: `${size * 0.06}px rgba(0,0,0,0.85)`, paintOrder: 'stroke fill', textShadow: '0 2px 8px rgba(0,0,0,0.9), 0 0 2px rgba(0,0,0,0.9)', opacity: clamp((t - p.start + 0.05) / 0.1)}}>{text}</div>;
};
