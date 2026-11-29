import React from 'react';
import type {StyleProfile} from './api';

const FORMATS = [['', 'Auto (from the topic)'], ['3d', '3D world'], ['commentary', 'Commentary on a video'], ['footage', 'Stock footage'], ['drawn', 'Drawn']] as const;
const SHAPES = [['', 'Auto (from the topic)'], ['fix_chain', 'Fix chain'], ['question_bust', 'Question myth-bust'], ['story_you_see', 'Story + "You see"']] as const;
const CAPTIONS = [['', 'Auto'], ['word', 'One word'], ['phrase', 'Short phrase'], ['sentence', 'Sentence']] as const;

/** Style profile fields (format, shape, voice, pace, captions, cut rhythm); empty = picked from the topic (src/draft/style.ts). */
export function StyleFields({value, onChange}: {value: StyleProfile | undefined; onChange: (s: StyleProfile) => void}) {
  const v = value ?? {};
  const set = (k: keyof StyleProfile, raw: string) => {
    const next: Record<string, unknown> = {...v};
    if (raw === '') delete next[k]; else next[k] = k === 'wpm' || k === 'cutSec' ? Number(raw) : raw;
    onChange(next as StyleProfile);
  };
  const sel = (k: keyof StyleProfile, label: string, opts: readonly (readonly [string, string])[]) => (
    <label className="field"><span>{label}</span><select value={String(v[k] ?? '')} onChange={e => set(k, e.target.value)}>{opts.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
  );
  return (
    <fieldset className="style-fields">
      <legend>Style <em>· empty fields are picked from the topic</em></legend>
      <div className="two">{sel('format', 'Format', FORMATS)}{sel('shape', 'Script shape', SHAPES)}</div>
      <div className="two">
        <label className="field"><span>Voice <em>· optional</em></span><input value={v.voice ?? ''} onChange={e => set('voice', e.target.value.trim())} placeholder="am_fenrir" /></label>
        <label className="field"><span>Pace (words per minute)</span><input type="number" min={120} max={240} value={v.wpm ?? ''} onChange={e => set('wpm', e.target.value)} placeholder="185" className="num" /></label>
      </div>
      <div className="two">
        {sel('captions', 'Captions', CAPTIONS)}
        <label className="field"><span>Seconds per cut <em>· 0 = one moving camera</em></span><input type="number" min={0} max={10} step={0.1} value={v.cutSec ?? ''} onChange={e => set('cutSec', e.target.value)} placeholder="auto" className="num" /></label>
      </div>
    </fieldset>
  );
}
