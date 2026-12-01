import React, {useEffect, useRef, useState} from 'react';
import {CAMERAS, TRANSITIONS, nice, type Decisions, type Scene} from './api';
import {t} from './i18n';

// B1b video editor: a beat timeline with the pop-up layers; edits go into episode.json (autosaved by the workspace).
// The render cache keys every beat chunk by its own scene data, so a re-render only redraws the touched beats (+ neighbours for transitions).
type Ov = {kind?: 'stat' | 'word' | 'arrow'; text?: string; off?: boolean};
/** baseline per episode, outside the component: leaving the Render step unmounts the editor, which reset the baseline and lost every changed beat */
const bases = new Map<string, string[]>();
type Ed = Scene &{pop?: {text?: string; off?: boolean}; sticker?: {text: string; at?: string}; overlay?: Ov};

export function VideoEditor({id, scenes, decisions, sel, onSel, onScene, busy, onRerender}: {id: string; scenes: Scene[]; decisions: Decisions | null; sel: number; onSel: (i: number) => void; onScene: (i: number, s: Scene) => void; busy: boolean; onRerender: (voice: boolean) => void}) {
  const base = useRef<string[]>(bases.get(id) ?? scenes.map(s => JSON.stringify(s)));
  useEffect(() => { bases.set(id, base.current); }, [id]);
  useEffect(() => { if (!busy) return; base.current = scenes.map(s => JSON.stringify(s)); bases.set(id, base.current); }, [busy]); // a run started: what it renders is the new baseline
  const [auto, setAuto] = useState<string[]>([]);
  // 3D preview check per beat (blender/vision.json, lane C): a small ok / warn dot on the beat cell, keyed by 1-based beat
  const [vis, setVis] = useState<Record<number, {ok: boolean; why: string; seen?: string}>>({});
  useEffect(() => { fetch(`/api/episodes/${id}/vision`).then(r => (r.ok ? r.json() : {verdicts: []})).then((v: {verdicts?: {beat: number; ok: boolean; why: string; seen?: string}[]}) => setVis(Object.fromEntries((v.verdicts ?? []).map(x => [x.beat, x])))).catch(() => setVis({})); }, [id, busy]);
  const lineKey = JSON.stringify(scenes.map(x => [x.narration, x.emphasis]));
  useEffect(() => { // shortcut: paper-look keyword picker; the fullbleed look may prefer a storyboard number label
    const t = setTimeout(() => { fetch(`/api/episodes/${id}/pops`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({lines: scenes.map(x => ({narration: x.narration, emphasis: x.emphasis}))})}).then(r => (r.ok ? r.json() : [])).then(setAuto).catch(() => {}); }, 400);
    return () => clearTimeout(t);
  }, [id, lineKey]);
  const dirty = scenes.map((s, i) => JSON.stringify(s) !== base.current[i]);
  const nDirty = dirty.filter(Boolean).length;
  const total = decisions?.totalSec || scenes.length * 3;
  const dur = (i: number) => decisions?.scenes[i]?.durSec ?? total / scenes.length;
  const s = scenes[sel] as Ed | undefined;
  const [note, setNote] = useState(''), [fixing, setFixing] = useState(false), [why, setWhy] = useState<string | null>(null);
  const fix = async () => {
    setFixing(true); setWhy(null);
    try {
      const r = await fetch(`/api/episodes/${id}/beatfix`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({n: sel + 1, note, lines: scenes.map(x => x.narration)})}), p = await r.json();
      if (!r.ok) throw new Error(p.error ?? 'Failed');
      const {why: w, sticker, ...rest} = p as {why: string; sticker?: {text: string} | null} & Partial<Ed>;
      if (s && (Object.keys(rest).length || sticker !== undefined)) { onScene(sel, {...s, ...rest, ...(sticker !== undefined ? {sticker: sticker ?? undefined} : {})} as Scene); setNote(''); }
      setWhy(w || (Object.keys(rest).length ? 'Changed.' : 'No change suggested.'));
    } catch (e) { setWhy((e as Error).message); } finally { setFixing(false); }
  };
  const voiceDirty = scenes.some((x, i) => dirty[i] && JSON.parse(base.current[i] ?? '{}').narration !== x.narration);
  const set = (patch: Partial<Ed>) => s && onScene(sel, {...s, ...patch} as Scene);
  const popLabel = (x: Ed, i: number) => (x.pop?.off ? 'hidden' : x.pop?.text ?? (auto[i] ? `${auto[i]} ·auto` : 'auto'));
  return (
    <section className="panel ved" aria-label="Video editor">
      <div className="eng-head">
        <h2>{t('Edit video')}</h2>
        <span className="muted">{nDirty ? `${nDirty} beat${nDirty > 1 ? 's' : ''} changed` : 'Click a beat, change its pop-up, then re-render just those seconds.'}</span>
        <span className="grow" />
        <button type="button" className="btn primary" disabled={busy || !nDirty} onClick={() => onRerender(voiceDirty)} title={voiceDirty ? 'A spoken line changed: re-records only that line, then the final render (unchanged beats from the cache)' : 'Final render; unchanged beats come from the cache'}>{t('Re-render changed')}</button>
      </div>
      <div className="ved-tl" role="listbox" aria-label="Beats">
        {[['Beat', (x: Ed, i: number) => `#${i + 1}`], ['Pop-up', popLabel], ['Overlay', (x: Ed, i: number) => (x.overlay?.off ? 'hidden' : x.overlay?.kind ? `${x.overlay.kind}${x.overlay.text ? `: ${x.overlay.text}` : ''}` : (decisions?.scenes[i] as {overlay?: {kind: string; text?: string}} | undefined)?.overlay ? `${(decisions!.scenes[i] as {overlay?: {kind: string; text?: string}}).overlay!.kind} ·auto` : '')], ['Sticker', (x: Ed) => x.sticker?.text ?? '']].map(([name, fn]) => (
          <div className="ved-row" key={name as string}>
            <span className="ved-name">{name as string}</span>
            <div className="ved-lane">
              {(scenes as Ed[]).map((x, i) => (
                <button type="button" key={i} role="option" aria-selected={i === sel} className={`ved-cell${i === sel ? ' on' : ''}${dirty[i] ? ' dirty' : ''}${name === 'Pop-up' && x.pop?.off ? ' off' : ''}`} style={{flexGrow: dur(i)}} onClick={() => onSel(i)} title={x.narration}>
                  {name === 'Beat' && vis[i + 1] && <span className={`ved-dot ${vis[i + 1].ok ? 'ok' : 'warn'}`} role="img" aria-label={`3D check: ${vis[i + 1].ok ? 'ok' : 'warning'}`} title={`3D check: ${vis[i + 1].why}${vis[i + 1].seen ? ` (seen: ${vis[i + 1].seen})` : ''}`} />}
                  {(fn as (x: Ed, i: number) => string)(x, i)}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      {s && (
        <div className="ved-form">
          <p className="ved-line">“{s.narration}” <span className="muted">(changing words re-records the voice: use the Script step)</span></p>
          <label>{t('Pop-up word')}<input value={s.pop?.text ?? ''} placeholder={auto[sel] ? `auto: ${auto[sel]}` : 'auto'} maxLength={40} disabled={!!s.pop?.off} onChange={e => set({pop: {...s.pop, text: e.target.value || undefined}})} /></label>
          <label className="chk"><input type="checkbox" checked={!!s.pop?.off} onChange={e => set({pop: {...s.pop, off: e.target.checked || undefined}})} />{t('Hide pop-up')}</label>
          <label>{t('Sticker')}<input value={s.sticker?.text ?? ''} placeholder="none" maxLength={14} onChange={e => set({sticker: e.target.value ? {...s.sticker, text: e.target.value} : undefined})} /></label>
          <label>{t('Overlay')}<select value={s.overlay?.off ? 'off' : s.overlay?.kind ?? ''} onChange={e => { const v = e.target.value; set({overlay: v === '' ? undefined : v === 'off' ? {off: true} : {...s.overlay, off: undefined, kind: v as Ov['kind']}}); }}><option value="">auto</option><option value="stat">stat (number)</option><option value="word">word pop</option><option value="arrow">arrow</option><option value="off">none</option></select></label>
          {s.overlay?.kind && s.overlay.kind !== 'arrow' && <label>{t('Overlay text')}<input value={s.overlay.text ?? ''} maxLength={40} placeholder={s.overlay.kind === 'stat' ? 'e.g. 35,000 FEET' : 'e.g. PRESSURE'} onChange={e => set({overlay: {...s.overlay, text: e.target.value || undefined}})} /></label>}
          <label>{t('Emphasis')}<input value={s.emphasis.join(', ')} onChange={e => set({emphasis: e.target.value.split(',').map(w => w.trim()).filter(Boolean)})} /></label>
          <label>{t('Camera')}<select value={s.camera ?? ''} onChange={e => set({camera: e.target.value || undefined})}><option value="">auto</option>{CAMERAS.map(c => <option key={c} value={c}>{nice(c)}</option>)}</select></label>
          <label>{t('Transition in')}<select value={s.transition ?? ''} onChange={e => set({transition: e.target.value || undefined})}><option value="">auto</option>{TRANSITIONS.map(c => <option key={c} value={c}>{nice(c)}</option>)}</select></label>
          {dirty[sel] && <button type="button" className="btn ghost" onClick={() => onScene(sel, JSON.parse(base.current[sel]))}>{t('Revert beat')}</button>}
          <div className="ved-fix">
            <label>{t('Fix this beat with AI')}<input value={note} maxLength={400} placeholder="e.g. too long, punchier, the pop-up word is wrong" onChange={e => setNote(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && note.trim().length > 1) void fix(); }} /></label>
            <button type="button" className="btn" disabled={fixing || note.trim().length < 2} onClick={() => void fix()}>{fixing ? t('Fixing…') : t('Fix')}</button>
            {why && <span className="small muted" role="status">{why}</span>}
          </div>
        </div>
      )}
    </section>
  );
}
