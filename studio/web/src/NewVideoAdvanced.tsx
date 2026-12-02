// New video > Advanced: every pre-generation option the engine supports (studio/advanced.ts validates them server-side).
// Empty = the engine's default, so a closed section changes nothing.
import React from 'react';

export type Adv = {final?: boolean; voice?: string; wpm?: number; captions?: string; cutSec?: number; shape?: string; musicMood?: string; hookMaxWords?: number;
  shorts?: number; thumbnails?: number; renderOn?: string; graphics?: string; transitions?: string; sfx?: boolean; tone?: string};

const SHAPES: [string, string][] = [['', 'Auto (picked from the topic)'], ['fix_chain', 'Fix chain: problem -> fix'], ['question_bust', 'Question myth-bust'], ['story_you_see', 'Story + "You see"'],
  ['myth_reality', 'Myth vs reality'], ['countdown', 'Countdown / ranking'], ['mistake_reveal', 'The mistake you make'], ['question_chain', 'Question chain'], ['quiz_reveal', 'Quiz: guess it from clues, then the reveal'],['backfire_chain', 'Comedy: a fix that backfires (3D)']];

export function AdvancedFields({v, set, angle, setAngle}: {v: Adv; set: (v: Adv) => void; angle: string; setAngle: (a: string) => void}) {
  const up = (k: keyof Adv, x: unknown) => set({...v, [k]: x === '' || (typeof x === 'number' && Number.isNaN(x)) ? undefined : x});
  const sel = (k: keyof Adv, label: string, opts: [string, string][], hint?: string) => (
    <label className="field"><span>{label}</span>
      <select value={String(v[k] ?? '')} onChange={e => up(k, e.target.value)}>{opts.map(([val, l]) => <option key={val} value={val}>{l}</option>)}</select>
      {hint && <small className="hint">{hint}</small>}</label>);
  const num = (k: keyof Adv, label: string, min: number, max: number, step: number, hint: string) => (
    <label className="field"><span>{label}</span>
      <input type="number" min={min} max={max} step={step} value={v[k] === undefined ? '' : String(v[k])} placeholder="auto" onChange={e => up(k, e.target.value === '' ? '' : Number(e.target.value))} />
      <small className="hint">{hint}</small></label>);
  return (
    <details className="panel nv-step nv-adv">
      <summary><b>Advanced</b> <span className="small muted">optional: leave empty for the engine defaults</span></summary>
      <div className="nv-grid">
        <label className="field"><span>Angle</span><input value={angle} placeholder="e.g. the hidden cost nobody mentions" onChange={e => setAngle(e.target.value)} /><small className="hint">The take the script argues (set by an idea, editable here).</small></label>
        <label className="field"><span>Run</span>
          <select value={v.final === false ? 'stop' : ''} onChange={e => up('final', e.target.value === 'stop' ? false : undefined)}><option value="">Straight to the final video</option><option value="stop">Stop at the preview (3D: at the script)</option></select></label>
        {sel('tone', 'Tone', [['', 'Auto (the channel voice)'], ['funny', 'Funny: dry jokes, facts stay exact'], ['dramatic', 'Dramatic: stakes, tension, a reveal'], ['calm', 'Calm: warm, unhurried explainer']], 'How the script is written.')}
        {sel('shape', 'Story shape', SHAPES)}
        <label className="field"><span>Exact voice</span><input value={v.voice ?? ''} placeholder="auto (e.g. am_fenrir, qwen:storyteller)" onChange={e => up('voice', e.target.value.trim())} /><small className="hint">A voice id of the chosen engine.</small></label>
        {num('wpm', 'Speaking pace (words/min)', 140, 260, 5, 'Shorts usually 180-220.')}
        {sel('captions', 'Caption style', [['', 'Auto'], ['pro', 'Pro Shorts: word by word, active word in colour'], ['word', 'One word'], ['phrase', 'Short phrase'], ['sentence', 'Sentence'], ['reveal', 'Word-by-word reveal'], ['pop', 'Pop word']])}
        {num('cutSec', 'Cut length (s)', 0, 10, 0.1, '0 = one continuous camera (3D).')}
        {sel('transitions', 'Transitions', [['', 'Mixed (default)'], ['cuts', 'Hard cuts'], ['mixed', 'Mixed: a move every 2nd cut'], ['dynamic', 'Dynamic: a move on every cut']])}
        {sel('graphics', 'Graphics density', [['', 'Normal (default)'], ['low', 'Low: only on key words'], ['normal', 'Normal: something moves every ~3 s'], ['high', 'High: every ~2 s']])}
        {sel('sfx', 'Sound effects', [['', 'On (default)'], ['off', 'Off']], 'Whoosh, pop and hit, ducked under the voice.')}
        {sel('musicMood', 'Music mood', [['', 'Auto (from the script)'], ['calm', 'Calm'], ['curious', 'Curious'], ['tense', 'Tense'], ['upbeat', 'Upbeat'], ['warm', 'Warm'], ['serious', 'Serious']])}
        {num('hookMaxWords', 'Hook length (max words)', 4, 20, 1, 'Line 1; the format default is 9.')}
        {num('shorts', 'Extra Shorts', 0, 5, 1, 'Cut from the final (Straight to final).')}
        {num('thumbnails', 'Thumbnails', 0, 3, 1, 'Variants made after the final.')}
        {sel('renderOn', '3D render on', [['', 'Auto (PC when set up)'], ['mac', 'This Mac'], ['pc', 'The PC']])}
      </div>
    </details>
  );
}

/** form state -> the request's `advanced` (sfx 'off' -> false) */
export const advBody = (v: Adv): Record<string, unknown> => ({...v, sfx: (v.sfx as unknown) === 'off' ? false : undefined});
