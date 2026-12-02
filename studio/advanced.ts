// New video > Advanced: the options a user may set before generating, validated once here and turned into what the engine reads:
// episode style (voice, pace, captions, cuts, music, hook length, graphics, transitions, sfx), the queued stages (straight to final,
// extra Shorts, thumbnails) and per-run settings kept in episodes/<id>/make.json (Shorts count, thumbnail variants, Mac/PC render).
import {z} from 'zod';

export const SHAPES = ['fix_chain', 'question_bust', 'story_you_see', 'myth_reality', 'countdown', 'mistake_reveal', 'question_chain', 'quiz_reveal', 'backfire_chain'] as const;
export const Advanced = z.object({
  final: z.boolean().optional(),
  voice: z.string().regex(/^[\w:.-]{2,60}$/).optional(),
  wpm: z.number().min(140).max(260).optional(),
  captions: z.enum(['word', 'phrase', 'sentence', 'reveal', 'pop', 'pro']).optional(),
  cutSec: z.number().min(0).max(10).optional(),
  shape: z.enum(SHAPES).optional(),
  musicMood: z.enum(['calm', 'curious', 'tense', 'upbeat', 'warm', 'serious']).optional(),
  hookMaxWords: z.number().int().min(4).max(20).optional(),
  shorts: z.number().int().min(0).max(5).optional(),
  thumbnails: z.number().int().min(0).max(3).optional(),
  renderOn: z.enum(['auto', 'mac', 'pc']).optional(),
  graphics: z.enum(['low', 'normal', 'high']).optional(),
  transitions: z.enum(['cuts', 'mixed', 'dynamic']).optional(),
  sfx: z.boolean().optional(),
  tone: z.enum(['funny', 'dramatic', 'calm']).optional(), // to the drafter (DRAFT_TONE, src/draft/tone.ts), not the episode style
});
export type Advanced = z.infer<typeof Advanced>;
export type MakeOpts = {shorts?: number; thumbnails?: number; renderOn?: 'auto' | 'mac' | 'pc'};

/** Unknown / empty / invalid fields are dropped (a form default is "not set"), never an error: the run uses the engine's default. */
export function parseAdvanced(raw: unknown): Advanced {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === '' || v === null || v === undefined || !(k in Advanced.shape)) continue;
    const r = (Advanced.shape as Record<string, z.ZodTypeAny>)[k].safeParse(v);
    if (r.success && r.data !== undefined) out[k] = r.data;
  }
  return out as Advanced;
}

/** The episode style fields (merged over what the drafter wrote). The story shape goes to the drafter instead. */
export const styleOf = (a: Advanced) => Object.fromEntries((['voice', 'wpm', 'captions', 'cutSec', 'musicMood', 'hookMaxWords', 'graphics', 'transitions', 'sfx'] as const).filter(k => a[k] !== undefined).map(k => [k, a[k]]));
export const makeOptsOf = (a: Advanced): MakeOpts => ({...(a.shorts !== undefined ? {shorts: a.shorts} : {}), ...(a.thumbnails !== undefined ? {thumbnails: a.thumbnails} : {}), ...(a.renderOn ? {renderOn: a.renderOn} : {})});

/** Stages after the draft: straight to final by default (user 12-01: one click = the finished video, no approval per phase);
 *  final: false (Advanced > "Stop at the preview") stops at the preview. + shorts unless 0, + thumbnails when asked. */
export function stagesFor(a: Advanced): string[] {
  if (a.final === false) return ['voice', 'direct', 'preview'];
  return ['voice', 'direct', 'final', ...((a.shorts ?? 0) > 0 ? ['shorts'] : []), ...(a.thumbnails ? ['thumbnail'] : [])];
}
