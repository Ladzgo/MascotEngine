import {z} from 'zod';
import fs from 'node:fs';
import {numeralize} from './pipeline/speech';

export const Emotion = z.enum([
  'neutral', 'smug', 'worried', 'shocked', 'happy', 'excited', 'thinking',
  'explaining', 'angry', 'sad', 'confused', 'sweating',
]);
export type Emotion = z.infer<typeof Emotion>;

import {VISUAL_KINDS} from './visuals/kinds';
export {VISUAL_KINDS};
export const VisualKind = z.enum(VISUAL_KINDS);
export type VisualKind = z.infer<typeof VisualKind>;

const Overrides = {
  /** The payoff line: the director puts a beat of silence before it (default: the last scene). */
  payoff: z.boolean().optional(),
  /** Video editor: the beat's pop-up word (kinetic headline / side title / callout). text replaces the auto pick, off hides it. */
  pop: z.object({text: z.string().min(1).max(40).optional(), off: z.boolean().optional()}).optional(),
  /** Video editor: the beat's kinetic overlay on footage (A6.26: stat card / word pop / arrow). kind+text replace the director's pick, off hides it (pop.off hides it too). */
  overlay: z.object({kind: z.enum(['stat', 'word', 'arrow']).optional(), text: z.string().min(1).max(40).optional(), off: z.boolean().optional()}).optional(),
  layout: z.string().optional(),
  camera: z.string().optional(),
  transition: z.string().optional(),
  pose: z.string().optional(),
  /** Backdrop art, public-dir relative; injected by render.ts when episodes/<id>/art/scene-N.png exists. */
  art: z.string().regex(/^art\/scene-\d+\.png$/).optional(),
  /** Hero illustration for the scene (src/visuals); absent = picked from the narration keywords. */
  /** Chapter divider: a tag with this title slides in at the start of the scene (wide video); scene-local, so render chunks stay cacheable. */
  chapter: z.string().min(1).max(40).optional(),
  /** Full-bleed look: 2-4 visuals inside one scene, each switching in when its keyword is spoken (src/fullbleed). Absent = one hero picked from the narration. */
  /** Licensed b-roll for this beat (src/stock): fetched by `npm run stock`, shown full-frame under the procedural object. */
  stock: z.object({query: z.string().min(2).max(80), kind: z.enum(['photo', 'video']).default('photo')}).optional(),
  /** Injected by render.ts from stock.json (public-dir relative). Never written by hand. */
  stockFile: z.string().regex(/^stock-cache\/[A-Za-z0-9._-]+$/).optional(),
  /** Vision score 0-10 of stockFile against the beat's sentence (stock chooser); absent = not checked. */
  stockScore: z.number().min(0).max(10).optional(),
  /** Injected by render.ts from stock.json: the clip's author (on-screen credit). */
  stockCredit: z.string().max(80).optional(),
  /** Injected by render.ts: more strong clips of the same subject, shown on the beat's later sub-shots. */
  stockExtras: z.array(z.object({file: z.string().regex(/^stock-cache\/[A-Za-z0-9._-]+$/), credit: z.string().max(80).optional()})).max(3).optional(),
  visuals: z.array(z.object({kind: z.string().min(1).max(24), at: z.string().max(40).optional()})).max(4).optional(),
  /** Storyboard spec written by src/draft/storyboard.ts: what the picture for this beat shows. subject is a fullbleed object kind; the renderer may use any field, none is required. */
  shot: z.object({subject: z.string().min(1).max(24), action: z.string().min(1).max(16), setting: z.string().max(40).optional(), label: z.string().max(40).optional(), number: z.union([z.number(), z.string().max(24)]).optional(), mood: z.string().max(12).optional(), camera: z.string().max(16).optional(), layout: z.string().max(10).optional(), /** word of the beat's sentence on which the subject lands */ at: z.string().max(24).optional()}).optional(),
  visual: z.object({kind: VisualKind, label: z.string().max(40).optional()}).optional(),
  /** Onomatopoeia sticker (ref G: GULP!, TSSS!, WHEEE!): tilted word on screen + a matching SFX, from the spoken word `at` (else the line start). */
  sticker: z.object({text: z.string().min(1).max(14), at: z.string().max(24).optional()}).optional(),
};

const base = {
  narration: z.string().min(1),
  emotion: Emotion.default('neutral'),
  emphasis: z.array(z.string()).default([]),
  ...Overrides,
};

const Side = z.object({title: z.string(), value: z.string()});

export const Scene = z.discriminatedUnion('type', [
  z.object({type: z.literal('title'), ...base}),
  z.object({type: z.literal('talk'), ...base, quote: z.object({text: z.string().min(1).max(140), by: z.string().max(60).optional()}).optional()}),
  z.object({
    type: z.literal('big_number'), ...base,
    value: z.number(), prefix: z.string().default(''), suffix: z.string().default(''),
    label: z.string(), decimals: z.number().int().min(0).default(0),
  }),
  z.object({
    type: z.literal('chart'), ...base,
    chart: z.object({
      kind: z.enum(['line', 'bar']),
      labels: z.array(z.string()).min(2),
      values: z.array(z.number()).min(2),
      yLabel: z.string().default(''),
    }).refine(c => c.labels.length === c.values.length, 'labels/values length mismatch'),
  }),
  z.object({type: z.literal('compare'), ...base, left: Side, right: Side}),
  z.object({type: z.literal('list'), ...base, items: z.array(z.string()).min(1).max(6)}),
  // timeline: 2-5 dated steps shown left to right; before_after: one thing then and now
  z.object({type: z.literal('timeline'), ...base, events: z.array(z.object({when: z.string().min(1).max(16), what: z.string().min(1).max(60)})).min(2).max(5)}),
  z.object({type: z.literal('before_after'), ...base, before: Side, after: Side}),
  // table: 2-4 columns x 2-5 rows, row labels in the first column; checklist: 2-6 steps ticked in order; stats: 2-3 numbers counting up side by side
  z.object({type: z.literal('table'), ...base,
    columns: z.array(z.string().min(1).max(24)).min(2).max(4),
    rows: z.array(z.array(z.string().max(28)).min(2).max(4)).min(2).max(5),
    highlight: z.number().int().min(0).optional(), // row index drawn in the accent colour
  }).refine(t => t.rows.every(r => r.length === t.columns.length), 'every row needs one cell per column')
    .refine(t => t.highlight === undefined || t.highlight < t.rows.length, 'highlight row out of range'),
  z.object({type: z.literal('checklist'), ...base, steps: z.array(z.string().min(1).max(60)).min(2).max(6)}),
  z.object({type: z.literal('stats'), ...base, stats: z.array(z.object({
    value: z.number(), prefix: z.string().max(4).default(''), suffix: z.string().max(6).default(''), decimals: z.number().int().min(0).max(3).default(0), label: z.string().min(1).max(40),
  })).min(2).max(3)}),
]);
export type Scene = z.infer<typeof Scene>;
export type SceneType = Scene['type'];

export const Episode = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string(),
  channel: z.string().default('default'),
  series: z.string().default('money-myths'),
  seed: z.number().int().default(0),
  scenes: z.array(Scene).min(1),
  sources: z.array(z.string().url()).default([]),
  disclaimer: z.boolean().default(false),
  /** wide = 16:9 video; short = native 9:16 (1080x1920) episode. */
  format: z.enum(['wide', 'short']).default('wide'),
  /** paper = hand-drawn paper + mascot; fullbleed = layered full-frame scenes with continuous camera, no mascot. */
  look: z.enum(['paper', 'fullbleed']).default('paper'),
  /** Narrative device the script was written with (src/draft/story.ts); used to avoid repeating it in the next episodes. */
  device: z.string().max(24).optional(),
  /** 5-7 word on-screen line for muted viewers, drawn on beat 1 (src/draft/story.ts pickHook). Longer than 7 words is dropped, never a load error. */
  hookOverlay: z.preprocess(v => typeof v === 'string' && v.trim() && v.trim().split(/\s+/).length <= 7 ? v.trim() : undefined, z.string().optional()),
  /** How the Short is made and paced (src/draft/style.ts autoStyle fills unset fields from the topic and shape). */
  style: z.lazy(() => StyleProfile).optional(),
});
export type Episode = z.infer<typeof Episode>;

/** Style profile, per episode (and as a channel default): picture format, script shape, voice, pace, caption mode, cut rhythm.
 *  3d = one modelled Blender world, camera always moving (refs A/C/E); commentary = one licensed source video narrated (refs B/D);
 *  footage = many stock clips; drawn = the full-bleed drawn look. */
export const VIDEO_FORMATS = ['3d', 'commentary', 'footage', 'drawn'] as const;
export const StyleProfile = z.object({
  format: z.enum(VIDEO_FORMATS).optional(),
  /** story device / shape id (src/draft/story.ts) */
  shape: z.string().max(24).optional(),
  /** TTS voice id for the episode's engine (e.g. am_fenrir) */
  voice: z.string().max(60).optional(),
  /** target words per minute of speech (Shorts refs: 177-222) */
  wpm: z.number().min(120).max(280).optional(), // ref G comedy reads ~250
  /** word = one word per cue (refs B/D), phrase = 2-5 words (ref C), sentence = 2-line sentence (refs A/E) */
  captions: z.enum(['word', 'phrase', 'sentence', 'reveal', 'pop', 'pro']).optional(), // pro = top-Shorts style: 1-3 words build word by word, active word in the accent, key words bigger; reveal = word-by-word build-up, earlier words grey (ref F); pop = one word mid-frame, emphasis nouns yellow (ref G)
  /** seconds per hard cut; 0 = one continuous camera, cut only on a scene change (3d) */
  cutSec: z.number().min(0).max(10).optional(),
  /** footage beats: animated stickers + pops (src/director/graphics.ts); low = only on matching words */
  graphics: z.enum(['low', 'normal', 'high']).optional(),
  /** footage beat boundaries: cuts (editor default), mixed (a move every 2nd cut), dynamic (every cut) */
  transitions: z.enum(['cuts', 'mixed', 'dynamic']).optional(),
  /** false = no sound effects in the mix */
  sfx: z.boolean().optional(),
  /** music bed mood (overrides the format's and the emotion arc) */
  musicMood: z.enum(['calm', 'curious', 'tense', 'upbeat', 'warm', 'serious']).optional(),
  /** script gate + drafters: max words in line 1 (overrides the format's) */
  hookMaxWords: z.number().int().min(4).max(20).optional(),
});
export type StyleProfile = z.infer<typeof StyleProfile>;

export function episodeDir(id: string) {
  return new URL(`../episodes/${id}/`, import.meta.url).pathname;
}

export function loadEpisode(idOrPrefix: string): Episode {
  const root = new URL('../episodes/', import.meta.url).pathname;
  const match = fs.readdirSync(root).find(d => d === idOrPrefix) ??
    fs.readdirSync(root).find(d => d.startsWith(idOrPrefix));
  if (!match) throw new Error(`Episode not found: ${idOrPrefix}`);
  const raw = JSON.parse(fs.readFileSync(`${root}${match}/episode.json`, 'utf8'));
  const parsed = Episode.parse(raw);
  // every later step (TTS, captions, labels, QA) sees digits even when a rewrite or an old file left "twenty five dollars" spelled out
  const ep = {...parsed, scenes: parsed.scenes.map(s => ({...s, narration: numeralize(s.narration)})) as Episode['scenes']};
  // Numbers shown on screen must come from the file: sanity-check big_number values.
  for (const [i, s] of ep.scenes.entries()) {
    if (s.type === 'big_number' && !Number.isFinite(s.value)) {
      throw new Error(`Scene ${i}: invalid big_number value`);
    }
  }
  return ep;
}

// ---- Unified timeline schema (decisions.json): written by the director and by the clipper, validated before every render.
const sec = z.number().finite();
const Hook = z.object({kind: z.enum(['punch_in', 'slow_open']), atSec: sec});
/** Per-channel caption look: style, vertical position, size, how the spoken word is marked. Absent = director's pick and the defaults. */
export const CaptionPrefs = z.object({
  style: z.enum(['bar', 'pill', 'outline']).optional(),
  position: z.enum(['bottom', 'middle', 'top']).default('bottom'),
  size: z.number().min(32).max(120).optional(),
  highlight: z.enum(['accent', 'underline', 'none']).default('accent'),
});
export type CaptionPrefs = z.infer<typeof CaptionPrefs>;
export const SceneDecisionSchema = z.object({
  index: z.number().int().min(0), type: z.string(), layout: z.string(), charSide: z.enum(['left', 'right', 'center']), pose: z.string(), camera: z.string(), transition: z.string(),
  startSec: sec.min(0), durSec: sec.positive(), speechStart: sec, speechEnd: sec,
  punchIns: z.array(z.object({t: sec, scale: sec.positive(), dur: sec.positive()})),
  // every kind src/pipeline/audio.ts synthesizes (SfxKind): commentary event cues use clank/hiss/crack/... (src/director/eventSfx.ts)
  sfx: z.array(z.object({t: sec, kind: z.enum(['pop', 'whoosh', 'tick', 'ding', 'chime', 'coin', 'click', 'thud', 'clank', 'clink', 'rattle', 'ratchet', 'hiss', 'crack', 'hit']), variant: z.number().int().min(0)})),
  hook: Hook.optional(), elements: z.array(sec),
  stickers: z.array(z.object({file: z.string().regex(/^lottie\/[\w-]+\.json$/), tag: z.string(), at: sec, x: z.number().min(0).max(1), y: z.number().min(0).max(1), size: z.number().positive().max(1), dur: sec.positive()})).optional(),
  cut: z.string().optional(),
  focus: z.object({x: z.number().min(0).max(1), y: z.number().min(0).max(1)}).optional(),
  endCard: z.object({text: z.string().max(40), at: sec}).optional(),
  overlay: z.object({kind: z.enum(['stat', 'word', 'arrow', 'versus']), text: z.string().optional(), unit: z.string().optional(), at: sec, x: z.number().min(0).max(1).optional(), y: z.number().min(0).max(1).optional()}).optional(),
});
export const DecisionsSchema = z.object({
  episodeId: z.string(), seed: z.number(), accent: z.string(),
  background: z.enum(['plain', 'grid', 'dots', 'vignette']), captionStyle: z.enum(['bar', 'pill', 'outline']), intro: z.enum(['ink_draw', 'pop', 'slide']),
  music: z.object({mood: z.string(), track: z.string().nullable()}), totalSec: sec.positive(), hook: Hook.optional(), captions: CaptionPrefs.optional(),
  scenes: z.array(SceneDecisionSchema).min(1),
}).superRefine((d, ctx) => {
  d.scenes.forEach((s, i) => {
    const prev = d.scenes[i - 1];
    if (prev && s.startSec < prev.startSec + prev.durSec - 4e-3) ctx.addIssue({code: 'custom', path: ['scenes', i, 'startSec'], message: 'scene starts before the previous one ends'});
    if (s.startSec + s.durSec > d.totalSec + 1e-3) ctx.addIssue({code: 'custom', path: ['scenes', i, 'durSec'], message: 'scene runs past totalSec'});
  });
});
export type DecisionsParsed = z.infer<typeof DecisionsSchema>;

/** Parse + validate a decisions.json text; throws one readable error listing every problem. */
export function parseDecisions(text: string): DecisionsParsed {
  const r = DecisionsSchema.safeParse(JSON.parse(text));
  if (!r.success) throw new Error(`Invalid decisions.json:\n- ${r.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('\n- ')}`);
  return r.data;
}
