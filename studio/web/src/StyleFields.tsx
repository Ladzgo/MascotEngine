import React, {useEffect, useRef, useState} from 'react';
import type {StyleProfile} from './api';

const FORMATS = [['', 'Auto (from the topic)'], ['3d', '3D world'], ['commentary', 'Commentary on a video'], ['footage', 'Stock footage'], ['drawn', 'Drawn']] as const;
const SHAPES = [['', 'Auto (from the topic)'], ['fix_chain', 'Fix chain'], ['question_bust', 'Question myth-bust'], ['story_you_see', 'Story + "You see"'], ['quiz_reveal', 'Quiz + reveal']] as const;
const CAPTIONS = [['', 'Auto'], ['word', 'One word'], ['phrase', 'Short phrase'], ['sentence', 'Sentence']] as const;

type Designed = {id: string; name: string; design: string};
/** Voice picker: the designed narrator voices (data/voices) with a play button, or any other engine voice id typed by hand. */
function VoicePick({value, onChange}: {value: string; onChange: (v: string) => void}) {
  const [list, setList] = useState<Designed[]>([]), [custom, setCustom] = useState(false), [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  useEffect(() => { fetch('/api/voices/designed').then(r => r.json()).then(d => setList(d.voices ?? [])).catch(() => setList([])); return () => audio.current?.pause(); }, []);
  const known = !value || list.some(v => v.id === value);
  const play = (v: Designed) => {
    audio.current?.pause();
    if (playing === v.name) { setPlaying(null); return; }
    const a = new Audio(`/api/voices/designed/${v.name}`); audio.current = a; setPlaying(v.name);
    a.onended = () => setPlaying(null); void a.play().catch(() => setPlaying(null));
  };
  return (
    <div className="field voice-pick"><span>Voice <em>· empty = the channel's voice</em></span>
      <ul role="radiogroup" aria-label="Voice">
        <li><button type="button" role="radio" aria-checked={!value} className="vp" onClick={() => onChange('')}><b>Auto</b><small>channel / format default</small></button></li>
        {list.map(v => (
          <li key={v.id}><button type="button" role="radio" aria-checked={value === v.id} className="vp" onClick={() => onChange(v.id)}><b>{v.name}</b><small>{v.design}</small></button>
            <button type="button" className="vp-play" aria-label={`${playing === v.name ? 'Stop' : 'Play'} ${v.name}`} onClick={() => play(v)}>{playing === v.name ? '■' : '▶'}</button></li>
        ))}
      </ul>
      {(custom || !known) ? <input value={value} onChange={e => onChange(e.target.value.trim())} placeholder="other engine voice id, e.g. am_fenrir" aria-label="Other voice id" />
        : <button type="button" className="tp-more" onClick={() => setCustom(true)}>Other voice id…</button>}
    </div>
  );
}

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
      <VoicePick value={v.voice ?? ''} onChange={x => set('voice', x)} />
      <div className="two">
        <label className="field"><span>Pace (words per minute)</span><input type="number" min={120} max={240} value={v.wpm ?? ''} onChange={e => set('wpm', e.target.value)} placeholder="185" className="num" /></label>
      </div>
      <div className="two">
        {sel('captions', 'Captions', CAPTIONS)}
        <label className="field"><span>Seconds per cut <em>· 0 = one moving camera</em></span><input type="number" min={0} max={10} step={0.1} value={v.cutSec ?? ''} onChange={e => set('cutSec', e.target.value)} placeholder="auto" className="num" /></label>
      </div>
    </fieldset>
  );
}
