// 3D / commentary script editor: per line the narration (`say`, saved with the episode like the normal script) plus lines.json
// `see` (what the camera shows), `source` (3d) or `quote` + source `shots` (commentary). Checks are local and instant (no LLM):
// length, one sentence, see present, numbers backed by a source/own quote, shots exist; one-sentence/mute verdicts are shown as saved.
import React, {useEffect, useRef, useState} from 'react';
import {api, type LineMeta, type LinesData, type Meaning, type Scene, type Stage} from './api';
import {words} from './api-ws';

const nums = (s: string) => s.split(/[^0-9]+/).filter(Boolean).map(Number);

/** `onRun` queues stages for this episode (Workspace.generate: saves first, follows the job, reloads the verdicts when it ends). */
export function LinesEditor({id, scenes, sel, onSel, onText, meaning, onRun, busy}: {id: string; scenes: Scene[]; sel: number; onSel: (i: number) => void; onText: (i: number, t: string) => void; meaning?: Meaning; onRun?: (stages: Stage[]) => void; busy?: boolean}) {
  const [d, setD] = useState<LinesData | null>(null), [err, setErr] = useState<string | null>(null), [saved, setSaved] = useState('');
  const dirty = useRef(false), timer = useRef<number | undefined>(undefined);
  useEffect(() => { api.lines(id).then(setD).catch(e => setErr((e as Error).message)); }, [id]);
  const say = scenes.map(s => s.narration), sayKey = say.join('\n');
  // narration edits re-check (dry run), line edits are written to lines.json; both after a short pause
  useEffect(() => {
    if (!d) return;
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const write = dirty.current; dirty.current = false;
      api.saveLines(id, d.lines, say, !write).then(r => { setD(x => (x ? {...x, checks: r.checks} : r)); setErr(null); if (write) setSaved('saved'); }).catch(e => setErr((e as Error).message));
    }, 400);
    return () => clearTimeout(timer.current);
  }, [sayKey, d?.lines]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return <section className="se" aria-label="Lines">{err ? <p className="err-text" role="alert">{err}</p> : <p className="muted">Loading lines…</p>}</section>;
  const cm = d.format === 'commentary', s = meaning?.sentence, mu = meaning?.mute, prov = !!mu?.model?.startsWith('ollama:');
  const set = (i: number, p: Partial<LineMeta>) => { dirty.current = true; setSaved('saving'); setD({...d, lines: scenes.map((_, k) => (k === i ? {...d.lines[k], ...p} : d.lines[k] ?? {n: k + 1}))}); };
  const bad = d.checks.lines.filter(x => x.length).length;
  return (
    <section className="se" aria-label="Lines">
      <div className="se-head">
        <h2>{cm ? 'Commentary lines' : '3D lines'}</h2>
        <span className="muted small">{bad ? `${bad} line${bad === 1 ? '' : 's'} to fix` : 'all local checks pass'}{saved && ` · lines.json ${saved}`}</span>
        <span className="grow" />
        <span className="small" aria-label="One-sentence check">One sentence: {s ? <strong className={s.stale ? 'muted' : s.ok ? 'ok-text' : 'err-text'}>{s.stale ? 'STALE' : s.ok ? 'PASS' : 'FAIL'}</strong> : <span className="muted">not run</span>}</span>
      </div>
      {d.checks.all.map((m, k) => <p key={k} className="err-text small" role="alert">{m}</p>)}
      {err && <p className="err-text small" role="alert">{err}</p>}
      <ol className="se-list">
        {scenes.map((sc, i) => {
          const l = d.lines[i] ?? {}, issues = d.checks.lines[i] ?? [], w = words(sc.narration);
          const shotDesc = (l.shots ?? []).map(n => d.shots?.find(x => x.n === n)).filter(Boolean).map(x => `S${x!.n} ${x!.start.toFixed(1)}-${x!.end.toFixed(1)} s: ${x!.desc}`).join('\n');
          return (
            <li key={i} className={`se-row${sel === i ? ' on' : ''}`} onFocus={() => onSel(i)}>
              <div className="se-gut"><span className="n num">{i + 1}</span><span className={`small num ${w < 3 || w > 16 ? 'err-text' : 'muted'}`}>{w} w</span></div>
              <div className="ln-fields">
                <label className="field"><span>Say</span><textarea rows={2} className="se-area" value={sc.narration} onChange={e => onText(i, e.target.value)} /></label>
                {i === 0 && (d.hooks?.length ?? 0) > 1 && <div className="small" role="group" aria-label="Hook variants"><span className="muted">Hook variants: </span>{d.hooks!.map((h, k) => <button key={k} type="button" className="btn ghost sm" aria-pressed={h === sc.narration} onClick={() => onText(0, h)}>{h}</button>)}</div>}
                <label className="field"><span>See (what the camera shows)</span><textarea rows={2} value={l.see ?? ''} onChange={e => set(i, {see: e.target.value})} /></label>
                {cm ? <div className="two">
                  <label className="field"><span>Quote (- = descriptive)</span><input value={l.quote ?? ''} onChange={e => set(i, {quote: e.target.value})} /></label>
                  <label className="field"><span>Shots</span><input className="num" value={(l.shots ?? []).join(', ')} title={shotDesc} onChange={e => set(i, {shots: nums(e.target.value)})} placeholder="4, 13" /></label>
                </div> : <label className="field"><span>Source</span><input value={l.source ?? ''} onChange={e => set(i, {source: e.target.value})} placeholder="https://en.wikipedia.org/wiki/... (quote)" /></label>}
                {cm && shotDesc && <p className="small muted pre">{shotDesc}</p>}
                {issues.length > 0 && <ul className="small err-text" aria-label={`Line ${i + 1} checks`}>{issues.map((m, k) => <li key={k}>{m}</li>)}</ul>}
              </div>
            </li>
          );
        })}
      </ol>
      <div className="row" role="group" aria-label="AI checks and make">
        <span className="small" aria-label="Mute test">Mute test: {mu ? <strong className={mu.stale ? 'muted' : mu.ok && !prov ? 'ok-text' : 'err-text'}>{mu.stale ? 'STALE' : `${mu.score}/10`}</strong> : <span className="muted">not run</span>}{mu?.model && <span className="muted"> · judge {mu.model}{prov ? ' (provisional)' : ''}</span>}</span>
        <span className="grow" />
        {onRun && <button type="button" className="btn sm" disabled={busy} onClick={() => onRun(['check'])}>Run AI check</button>}
        {onRun && !cm && <button type="button" className="btn sm primary" disabled={busy || bad > 0} title={bad ? 'Fix the local checks first' : 'voice -> direct -> Blender -> final render -> QA'} onClick={() => onRun(['voice', 'direct', 'final'])}>Make 3D video</button>}
      </div>
      <p className="small muted">Run AI check = <code>npm run {cm ? `commentary -- --check ${id}` : `qa:meaning -- ${id}`}</code>: quotes against the article{cm ? '' : ' (3D: after a render)'}, one-sentence and mute verdicts. It uses the free Groq quota, which may be spent for today; then a local Ollama judge answers and its verdicts are marked provisional (re-run when Groq is back).</p>
    </section>
  );
}
