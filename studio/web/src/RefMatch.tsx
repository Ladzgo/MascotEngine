import React, {useEffect, useState} from 'react';
import {call} from './api';
import {t} from './i18n';

// Reference match (ROADMAP B2.3): upload a Short you like -> its cut rate, pace and loudness -> apply as the channel's style.
type Ref = {at: string; name: string; measure: {durSec: number; cuts: number; avgCutSec: number; wpm: number | null; lufs: number | null; tall: boolean}; style: {wpm?: number; cutSec?: number}};

export function RefMatch({channel, onApplied}: {channel: string; onApplied: () => void}) {
  const [r, setR] = useState<Ref | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  useEffect(() => { call<Ref | null>(`/api/channels/${channel}/reference`).then(setR).catch(() => {}); }, [channel]);
  const up = async (f: File) => {
    setBusy(true); setErr(null);
    try { const res = await fetch(`/api/channels/${channel}/reference`, {method: 'POST', body: f, headers: {'X-File-Name': f.name.replace(/[^\w.\- ]/g, '')}}), j = await res.json(); if (!res.ok) throw new Error(j.error ?? 'Failed'); setR(j); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const apply = async () => { try { await call(`/api/channels/${channel}/reference/apply`, {method: 'POST', body: '{}'}); onApplied(); } catch (e) { setErr((e as Error).message); } };
  return (
    <fieldset className="field brandkit"><span>Reference match <em>· a Short you like sets the pace</em></span>
      <label className="small">Video (mp4, ≤200 MB) <input type="file" accept="video/mp4,video/quicktime,video/webm" disabled={busy} onChange={e => { const f = e.target.files?.[0]; if (f) void up(f); e.target.value = ''; }} /></label>
      {busy && <p className="small muted" role="status">Measuring cuts, pace and loudness… (up to a minute)</p>}
      {err && <p className="small warn" role="alert">{err}</p>}
      {r && <p className="small">“{r.name}”: {r.measure.durSec}s, {r.measure.cuts} hard cuts (one every {r.measure.avgCutSec}s), {r.measure.wpm ? `${r.measure.wpm} words/min` : 'no speech found'}{r.measure.lufs !== null ? `, ${r.measure.lufs} LUFS` : ''}.
        {' '}Suggests cut every <b>{r.style.cutSec}s</b>{r.style.wpm ? <>, <b>{r.style.wpm} wpm</b></> : null}. <button type="button" className="btn sm" onClick={() => void apply()}>{t('Apply to channel style')}</button></p>}
    </fieldset>
  );
}
