import type React from 'react';
export type Scene = {
  type: 'title' | 'talk' | 'big_number' | 'chart' | 'compare' | 'list' | 'timeline' | 'before_after';
  narration: string; emotion: string; emphasis: string[]; stock?: {query: string; kind: 'photo' | 'video'};
  layout?: string; camera?: string; transition?: string; pose?: string;
  value?: number; prefix?: string; suffix?: string; label?: string; decimals?: number;
  chart?: {kind: 'line' | 'bar'; labels: string[]; values: number[]; yLabel: string};
  left?: {title: string; value: string}; right?: {title: string; value: string};
  items?: string[]; events?: {when: string; what: string}[]; before?: {title: string; value: string}; after?: {title: string; value: string}; quote?: {text: string; by?: string};
};
export type EpisodeDoc = {id: string; channel?: string; format?: 'short' | 'wide'; title: string; series: string; seed: number; scenes: Scene[]; sources: string[]; disclaimer: boolean; style?: StyleProfile};
export type SceneDecision = {index: number; type: string; layout: string; pose: string; camera: string; transition: string; startSec: number; durSec: number};
export type Decisions = {accent: string; background: string; captionStyle: string; intro: string; music: {mood: string}; totalSec: number; scenes: SceneDecision[]};
export type Summary = {status?: {state: 'draft' | 'scheduled' | 'published'}; archived?: boolean; channel: string; stale: {preview: boolean; final: boolean}; id: string; title: string; scenes: number; accent: string | null; totalSec: number | null; stages: {voice: boolean; direct: boolean; preview: boolean; final: boolean; shorts: number}};
export type EpisodeData = {episode: EpisodeDoc; decisions: Decisions | null; variety: string | null; summary: Summary; shorts: string[]; audio: SceneAudio[]; meaning?: Meaning};
/** scripts/qa/meaning.ts results: sentence.json (one-sentence takeaway) and build/mute.json (mute test); stale = for an older script. */
export type Meaning = {sentence: {ok: boolean; summary: string; why: string; stale: boolean; hookQuestion?: string; answersHook?: boolean; oneTakeaway?: boolean; at?: string} | null; mute: {ok: boolean; score: number; story: string; invisible: number[]; why: string; stale: boolean; scores?: number[]; model?: string} | null; openIssues?: string[]};
/** 3D/commentary line editor (lines.json): what the camera shows per line, its source (3d) or quote + source shots (commentary). */
export type LineMeta = {n?: number; see?: string; source?: string; quote?: string; shots?: number[]};
export type LinesData = {format: string | null; lines: LineMeta[]; hooks?: string[]; shots: {n: number; start: number; end: number; desc: string}[] | null; checks: {lines: string[][]; all: string[]}};
export type SceneAudio = {file: string; size: number; source: 'generated' | 'recording'} | null;
export type DraftStatus = {id: string; state: 'running' | 'done' | 'error'; progress: {done: number; total: number; label: string}; error?: string; warning?: string; jobId?: string; startedAt: number; topic: string};
export type Stage = 'voice' | 'direct' | 'blender' | 'clips' | 'preview' | 'final' | 'qa' | 'shorts' | 'check' | 'make' | 'fix';
export type JobState = {id: string; episode: string; status: 'queued' | 'running' | 'done' | 'error' | 'cancelled'; current: Stage | null; done: Stage[]; stages: Stage[]; progress: number; /** whole job 0-1, stage-time weighted */ overall?: number; error?: string; /** qa / shorts problems: the video is finished */ warnings?: string[]; log: string[]};
export type LlmStatus = {phase: 'idle' | 'starting' | 'pulling' | 'ready' | 'error'; model?: string; pct?: number; message?: string; reachable: boolean; models: string[]; chosen: string | null};
export type Settings = {elevenKeySet: boolean; voiceId: string; model: string; engine: string; usePc?: boolean; pcConfigured?: boolean; ffmpeg: boolean; draftInstalled: boolean; ideasInstalled: boolean; publishInstalled: boolean};
export type Readiness = {ok: boolean; items: {id: string; label: string; ok: boolean; required?: boolean; detail: string; fix: string}[]};
export type ClipItem = {id: string; start: number; end: number; score: number; reasons: string[]; text: string; video: string | null};
export type ClipsData = {job: {status: 'idle' | 'running' | 'done' | 'error'; name?: string; log: string[]; error?: string}; sources: string[]; items: {name: string; source: string; clips: ClipItem[]}[]};
export type AnalyticsSummary = {videos: number; withCurve: number; byType: {type: string; scenes: number; avgLossPer10s: number}[]; hooks: {episode: string; kind: string; retentionAfterHook: number}[]; best?: string; worst?: string; note: string};
export type Channel = {id: string; name: string; description: string; niche: string; audience: string; tone: string; language: string; voiceId?: string; bannedTopics: string[]; postingPerWeek: number; createdAt: string; accent?: string; sayVoice?: string; voiceStyle?: string; branding?: {handle?: string; cta?: string; outroSec: number; watermark: boolean; colors?: {bg: string; ink: string; accent: string}}; style?: StyleProfile};
/** Mirrors src/schema.ts StyleProfile. */
export type StyleProfile = {format?: '3d' | 'commentary' | 'footage' | 'drawn'; shape?: string; voice?: string; wpm?: number; captions?: 'word' | 'phrase' | 'sentence'; cutSec?: number};
export type PresetRow = {id: string; builtin: boolean; preset: Omit<Channel, 'id' | 'createdAt'>};
export type ChannelRow = Channel & {episodes: number};
export type Idea = {id: string; title: string; angle: string; hook: string; whyInteresting: string; format: string; difficulty: string; needsSources: string[]; device?: string; viewer?: string; facts?: {fact: string; source?: string; calc?: string}[]; status: 'new' | 'drafted' | 'dismissed'; episodeId?: string; createdAt: string};
export type IdeasData = {generatedAt: string; ideas: Idea[]; installed: boolean};
export type PublishPack = {titles: string[]; description: string; tags: string[]; chapters: {startSec: number; title: string}[]; thumbnailText: string[]; source: 'ai' | 'fallback'};
export type OverviewRow = {channel: Channel; episodes: number; rendered: number; ideasNew: number; lastRender: {id: string; at: string} | null; unfinished: {id: string; title: string} | null};

export async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {...init, headers: {'Content-Type': 'application/json'}});
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body as T;
}
async function audioCall<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body as T;
}
export const AUDIO_ACCEPT = '.wav,.mp3,.m4a,audio/wav,audio/mpeg,audio/mp4';
export type QueueItem = {id: string; episode?: string; status?: string};
export type SearchResult = {episodes?: {id: string; title: string; channel?: string; status?: string}[]; ideas?: {id: string; title: string; channel?: string; episodeId?: string; status?: string}[]; scenes?: {ep: string; n: number; text: string}[]};
/** GET that returns null on any non-200 (endpoint not shipped yet). */
async function soft<T>(url: string): Promise<T | null> {
  try { const r = await fetch(url); return r.ok ? ((await r.json()) as T) : null; } catch { return null; }
}
export const api = {
  queue: () => soft<unknown>('/api/queue'),
  search: (q: string, ch: string) => soft<SearchResult>(`/api/search?q=${encodeURIComponent(q)}${ch && ch !== 'all' ? `&ch=${encodeURIComponent(ch)}` : ''}`),
  uploadAudio: (id: string, n: number, file: File, confirmGenerated = false) => {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    return audioCall<{file: string; size: number}>(`/api/episodes/${id}/audio/${n}?ext=${encodeURIComponent(ext)}${confirmGenerated ? '&confirm=generated' : ''}`, {method: 'POST', body: file});
  },
  removeAudio: (id: string, n: number, confirmGenerated = false) => audioCall<{ok: boolean}>(`/api/episodes/${id}/audio/${n}${confirmGenerated ? '?confirm=generated' : ''}`, {method: 'DELETE'}),
  episodes: (channel?: string) => call<Summary[]>(`/api/episodes${channel ? `?channel=${encodeURIComponent(channel)}` : ''}`),
  episode: (id: string) => call<EpisodeData>(`/api/episodes/${id}`),
  create: (id: string, channel: string) => call<Summary>('/api/episodes', {method: 'POST', body: JSON.stringify({id, channel})}),
  save: (ep: EpisodeDoc) => call<{ok: boolean}>(`/api/episodes/${ep.id}`, {method: 'PUT', body: JSON.stringify(ep)}),
  generate: (id: string, stages: Stage[], engine: string) => call<{jobId: string}>(`/api/episodes/${id}/generate`, {method: 'POST', body: JSON.stringify({stages, engine})}),
  lines: (id: string) => call<LinesData>(`/api/episodes/${id}/lines`),
  saveLines: (id: string, lines: LineMeta[], say?: string[], dry = false) => call<LinesData>(`/api/episodes/${id}/lines${dry ? '?dry=1' : ''}`, {method: 'PUT', body: JSON.stringify({lines, say})}),
  makeVideo: (topic: string, angle: string, channel: string, stopAtPreview = true, format: 'wide' | 'short' | 'commentary' | '3d' = 'wide', engine?: string, model?: string, advanced?: Record<string, unknown>) => call<{id: string; draft: boolean}>('/api/make', {method: 'POST', body: JSON.stringify({topic, angle, channel, stopAtPreview, format, engine, model, advanced})}),
  clips: () => call<ClipsData>('/api/clips'),
  startClip: (b: {path?: string; upload?: string; min: number; max: number; count: number}) => call<{name: string}>('/api/clip', {method: 'POST', body: JSON.stringify(b)}),
  uploadClipSource: (file: File) => audioCall<{name: string}>(`/api/clips/upload?name=${encodeURIComponent(file.name.replace(/[^A-Za-z0-9._-]+/g, '_'))}`, {method: 'POST', body: file}),
  analytics: () => call<AnalyticsSummary>('/api/analytics'),
  draftProgress: () => call<{done: number; total: number; label: string}>('/api/draft-progress'),
  readiness: () => call<Readiness>('/api/readiness'),
  makeThumb: (id: string, text?: string) => call<{ok: boolean; at: number}>(`/api/episodes/${id}/thumbnail`, {method: 'POST', body: JSON.stringify({text})}),
  draft: (topic: string, angle: string, channel: string) => call<{id: string}>('/api/draft', {method: 'POST', body: JSON.stringify({topic, angle, channel})}),
  channels: () => call<ChannelRow[]>('/api/channels'),
  createChannel: (c: Partial<Channel>) => call<Channel>('/api/channels', {method: 'POST', body: JSON.stringify(c)}),
  saveChannel: (c: Channel) => call<Channel>(`/api/channels/${c.id}`, {method: 'PUT', body: JSON.stringify(c)}),
  presets: () => call<PresetRow[]>('/api/presets'),
  savePreset: (id: string, channel: string) => call<{id: string}>('/api/presets', {method: 'POST', body: JSON.stringify({id, channel})}),
  deletePreset: (id: string) => call<{ok: boolean}>(`/api/presets/${id}`, {method: 'DELETE'}),
  deleteChannel: (id: string) => call<{ok: boolean}>(`/api/channels/${id}`, {method: 'DELETE'}),
  overview: () => call<{channels: OverviewRow[]}>('/api/overview'),
  ideas: (ch: string) => call<IdeasData>(`/api/channels/${ch}/ideas`),
  ideasCancel: () => call<{ok: boolean}>('/api/ideas/cancel', {method: 'POST', body: '{}'}),
  genIdeas: (ch: string, count: number, focus: string) => call<IdeasData>(`/api/channels/${ch}/ideas/generate`, {method: 'POST', body: JSON.stringify({count, focus})}),
  setIdea: (ch: string, id: string, status: 'new' | 'dismissed') => call<Idea>(`/api/channels/${ch}/ideas/${id}`, {method: 'PATCH', body: JSON.stringify({status})}),
  draftIdea: (ch: string, id: string, format: 'wide' | 'short' = 'wide') => call<{id: string; draft: boolean}>(`/api/channels/${ch}/ideas/${id}/draft`, {method: 'POST', body: JSON.stringify({format})}),
  draftStatus: (id: string) => call<DraftStatus>(`/api/drafts/${id}`),
  draftCancel: (id: string) => call<{ok: boolean}>(`/api/drafts/${id}/cancel`, {method: 'POST', body: '{}'}),
  draftRetry: (id: string) => call<{id: string}>(`/api/drafts/${id}/retry`, {method: 'POST', body: '{}'}),
  job: (id: string) => call<JobState>(`/api/jobs/${id}`),
  pack: (id: string) => call<{pack: PublishPack | null}>(`/api/episodes/${id}/publish`),
  makePack: (id: string) => call<{pack: PublishPack}>(`/api/episodes/${id}/publish`, {method: 'POST'}),
  cancelPack: (id: string) => call<{ok: boolean}>(`/api/episodes/${id}/publish`, {method: 'DELETE'}),
  cancel: (jobId: string) => call<{ok: boolean}>(`/api/jobs/${jobId}/cancel`, {method: 'POST'}),
  /** episode: that episode's running or queued job instead of the global running one */
  running: (episode?: string) => call<{running: string | null; drafting?: {id: string; topic: string; done: number; total: number}[]}>(`/api/jobs${episode ? `?episode=${encodeURIComponent(episode)}` : ''}`),
  stockStatus: () => call<{pixabay: boolean}>('/api/stock/status'),
  stockKey: (key: string) => call<{ok: boolean}>('/api/stock/key', {method: 'PUT', body: JSON.stringify({key})}),
  stockTest: () => call<{ok: boolean; message: string}>('/api/stock/test', {method: 'POST', body: '{}'}),
  settings: () => call<Settings>('/api/settings'),
  voices: (lang: string) => call<{lang: string; engines: {engine: string; label: string; ok: boolean; detail: string; fix: string; online: boolean}[]}>(`/api/voices?lang=${lang}`),
  voicePreview: (engine: string, lang: string) => call<{file: string}>('/api/voice-preview', {method: 'POST', body: JSON.stringify({engine, lang})}),
  llm: () => call<LlmStatus>('/api/llm'),
  llmProviders: () => call<{active: string; providers: {id: string; keySet: boolean; model: string}[]}>('/api/llm/providers'),
  llmProviderSave: (b: {provider: string; key?: string; model?: string; active?: boolean}) => call<{ok: boolean}>('/api/llm/providers', {method: 'PUT', body: JSON.stringify(b)}),
  llmTest: (provider: string) => call<{ok: boolean; message: string}>('/api/llm/test', {method: 'POST', body: JSON.stringify({provider})}),
  llmSetup: () => call<LlmStatus>('/api/llm/setup', {method: 'POST'}),
  saveSettings: (b: Partial<{apiKey: string; llmModel: string; voiceId: string; model: string; engine: string; usePc: boolean}>) => call<{ok: boolean}>('/api/settings', {method: 'PUT', body: JSON.stringify(b)}),
};

export const ACCENT_HEX: Record<string, string> = {tomato: '#d9482a', teal: '#128c82', mustard: '#c98600', violet: '#7b4bb7', green: '#2e8a52', blue: '#2e6fdb', pink: '#d63f7e'};
export const CAMERAS = ['static', 'slow_push', 'slow_pull', 'pan_left', 'pan_right', 'drift'];
export const TRANSITIONS = ['cut', 'slide', 'wipe_ink', 'circle_reveal', 'zoom_through', 'paper_flip'];
export const LAYOUTS: Record<string, string[]> = {
  title: ['center', 'closeup'], talk: ['center', 'keyword_side', 'closeup', 'over_shoulder'],
  big_number: ['center', 'char_left', 'char_right'], chart: ['char_left', 'char_right', 'char_corner', 'fullscreen'],
  compare: ['split', 'split_char_center'], before_after: ['split', 'split_char_center'], timeline: ['char_corner', 'fullscreen'], list: ['char_left', 'char_right', 'center_list'],
};
export const POSES = ['neutral', 'explain_left', 'explain_right', 'pointing_up', 'thinking', 'happy', 'excited', 'thumbs_up', 'smug', 'worried', 'shocked', 'sweating', 'sad', 'angry', 'confused', 'facepalm', 'counting_money', 'holding_sign', 'reading', 'writing'];
export const EMOTIONS = ['neutral', 'smug', 'worried', 'shocked', 'happy', 'excited', 'thinking', 'explaining', 'angry', 'sad', 'confused', 'sweating'];
export const SCENE_TYPES: Scene['type'][] = ['title', 'talk', 'big_number', 'chart', 'compare', 'list', 'timeline', 'before_after'];
export const nice = (s: string) => s.replace(/_/g, ' ');

export function blankScene(type: Scene['type']): Scene {
  const base = {narration: 'New scene narration.', emotion: 'neutral', emphasis: []};
  switch (type) {
    case 'big_number': return {...base, type, value: 100, prefix: '$', suffix: '', label: 'What this number means', decimals: 0};
    case 'chart': return {...base, type, chart: {kind: 'line', labels: ['0', '1', '2'], values: [1, 2, 3], yLabel: 'value'}};
    case 'compare': return {...base, type, left: {title: 'Left', value: '1%'}, right: {title: 'Right', value: '2%'}};
    case 'before_after': return {...base, type, before: {title: 'Before', value: '1%'}, after: {title: 'After', value: '2%'}};
    case 'timeline': return {...base, type, events: [{when: '2000', what: 'First step'}, {when: '2010', what: 'Second step'}]};
    case 'list': return {...base, type, items: ['First point', 'Second point']};
    default: return {...base, type};
  }
}

/** Arrow-key navigation for role=tablist / radiogroup children. */
export function arrowNav(e: React.KeyboardEvent<HTMLElement>, sel: string) {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>(sel)].filter(b => !b.disabled);
  const i = items.indexOf(document.activeElement as HTMLButtonElement);
  if (i < 0) return;
  e.preventDefault();
  const n = items[(i + (e.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length];
  n.focus(); n.click();
}

export const ACTIVE_KEY = 'studio.channel';
export const readActive = () => { try { return localStorage.getItem(ACTIVE_KEY) || 'default'; } catch { return 'default'; } };
export const saveActive = (id: string) => { try { localStorage.setItem(ACTIVE_KEY, id); } catch { /* storage blocked */ } };
export const initial = (name: string) => (name.trim()[0] ?? '?').toUpperCase();
export const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
export const ago = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
