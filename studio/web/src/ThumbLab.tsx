import React, {useEffect, useRef, useState} from 'react';
import {call} from './api';
import {t} from './i18n';

// Thumbnail lab (ROADMAP B2.8): pick a frame (one per beat, clean 3d clips when there are some) + a text, see it composited, save as build/thumbnail.png.
type Frame = {file: string; t: number; detail: number};
const STYLES = ['bottom', 'top', 'box'] as const;

function draw(c: HTMLCanvasElement, img: HTMLImageElement, text: string, style: typeof STYLES[number], accent: string) {
  const W = c.width, H = c.height, g = c.getContext('2d')!;
  const s = Math.max(W / img.naturalWidth, H / img.naturalHeight); // cover
  g.drawImage(img, (W - img.naturalWidth * s) / 2, (H - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
  if (!text.trim()) return;
  const top = style === 'top', words = text.toUpperCase().split(/\s+/), lines: string[] = [];
  let fs = Math.round(W * 0.13);
  g.font = `900 ${fs}px Inter, "Arial Black", system-ui, sans-serif`;
  const fit = () => { lines.length = 0; let cur = ''; for (const w of words) { const t = cur ? `${cur} ${w}` : w; if (g.measureText(t).width > W * 0.88 && cur) { lines.push(cur); cur = w; } else cur = t; } lines.push(cur); };
  for (fit(); (lines.length > 3 || lines.some(l => g.measureText(l).width > W * 0.9)) && fs > 20; fit()) { fs -= 4; g.font = `900 ${fs}px Inter, "Arial Black", system-ui, sans-serif`; }
  const lh = fs * 1.05, blockH = lines.length * lh, y0 = top ? H * 0.08 : H * 0.92 - blockH;
  const grad = g.createLinearGradient(0, top ? 0 : H, 0, top ? blockH + H * 0.2 : H - blockH - H * 0.2);
  grad.addColorStop(0, 'rgba(0,0,0,0.75)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad; g.fillRect(0, top ? 0 : H - blockH - H * 0.2, W, blockH + H * 0.2);
  g.textAlign = 'center'; g.textBaseline = 'top';
  lines.forEach((l, i) => {
    const y = y0 + i * lh, w = g.measureText(l).width;
    if (style === 'box') { g.fillStyle = accent; g.fillRect((W - w) / 2 - fs * 0.25, y - fs * 0.08, w + fs * 0.5, lh); g.fillStyle = '#111'; g.fillText(l, W / 2, y); return; }
    g.lineJoin = 'round'; g.lineWidth = fs * 0.16; g.strokeStyle = '#000'; g.strokeText(l, W / 2, y);
    g.fillStyle = i === lines.length - 1 ? accent : '#fff'; g.fillText(l, W / 2, y);
  });
}

export function ThumbLab({epId, texts, onSaved}: {epId: string; texts: string[]; onSaved: () => void}) {
  const [short, setShort] = useState(true);
  const [frames, setFrames] = useState<Frame[] | null>(null), [err, setErr] = useState<string | null>(null), [pick, setPick] = useState<string | null>(null);
  const [text, setText] = useState(texts[0] ?? ''), [style, setStyle] = useState<typeof STYLES[number]>('bottom'), [accent, setAccent] = useState('#ffd400'), [saving, setSaving] = useState(false);
  const cv = useRef<HTMLCanvasElement>(null), img = useRef<HTMLImageElement | null>(null);
  const load = () => { setErr(null); call<Frame[]>(`/api/episodes/${epId}/frames`).then(f => { setFrames(f); setPick(p => p ?? [...f].sort((a, b) => b.detail - a.detail)[0]?.file ?? null); }).catch(e => setErr((e as Error).message)); };
  useEffect(() => { if (!text && texts[0]) setText(texts[0]); }, [texts]);
  useEffect(() => {
    if (!pick || !cv.current) return;
    const im = new Image(); im.onload = () => { img.current = im; const tall = im.naturalHeight > im.naturalWidth; setShort(tall); cv.current!.width = tall ? 720 : 1280; cv.current!.height = tall ? 1280 : 720; draw(cv.current!, im, text, style, accent); }; im.src = `/api/episodes/${epId}/frames/${pick}?v=${frames?.length ?? 0}`;
  }, [pick, epId, frames]);
  useEffect(() => { if (img.current && cv.current) draw(cv.current, img.current, text, style, accent); }, [text, style, accent]);
  const save = () => cv.current?.toBlob(async b => {
    if (!b) return; setSaving(true);
    try { const r = await fetch(`/api/episodes/${epId}/thumbnail-png`, {method: 'PUT', body: b}); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'Save failed'); onSaved(); } catch (e) { setErr((e as Error).message); } finally { setSaving(false); }
  }, 'image/png');
  if (!frames) return <div className="tl-start"><button type="button" className="btn sm" onClick={load}>{t('Thumbnail lab: pick a frame')}</button>{err && <p className="small warn" role="alert">{err}</p>}</div>;
  return (
    <div className="tl">
      <div className="tl-frames" role="listbox" aria-label="Frames">
        {frames.map(f => <button key={f.file} type="button" role="option" aria-selected={pick === f.file} className={pick === f.file ? 'on' : ''} onClick={() => setPick(f.file)} title={`${f.t}s · detail ${f.detail}`}><img src={`/api/episodes/${epId}/frames/${f.file}`} alt={`Frame at ${f.t}s`} loading="lazy" /></button>)}
      </div>
      <div className="tl-main">
        <canvas ref={cv} width={short ? 720 : 1280} height={short ? 1280 : 720} className={short ? 'tall' : ''} aria-label="Thumbnail preview" />
        <div className="tl-ctl">
          <label className="small">Text<input className="input sm" value={text} maxLength={40} onChange={e => setText(e.target.value)} /></label>
          {texts.length > 0 && <div className="row">{texts.slice(0, 4).map(t => <button key={t} type="button" className="btn sm ghost" onClick={() => setText(t)}>{t}</button>)}</div>}
          <div className="row">{STYLES.map(s => <button key={s} type="button" className={`btn sm${style === s ? '' : ' ghost'}`} aria-pressed={style === s} onClick={() => setStyle(s)}>{s}</button>)}<input type="color" value={accent} aria-label="Accent colour" onChange={e => setAccent(e.target.value)} /></div>
          <button type="button" className="btn primary sm" disabled={saving || !pick} onClick={save}>{saving ? t('Saving…') : t('Use as thumbnail')}</button>
          {err && <p className="small warn" role="alert">{err}</p>}
        </div>
      </div>
    </div>
  );
}
