// clank..crack: 3D action sounds (src/director/sfx3d.ts); rattle/ratchet/hiss are sustained and use the cue's dur
export type SfxKind = 'pop' | 'whoosh' | 'tick' | 'ding' | 'chime' | 'coin' | 'click' | 'thud' | 'clank' | 'clink' | 'rattle' | 'ratchet' | 'hiss' | 'crack' | 'hit'; // hit: the payoff impact
export type SfxCue = {t: number; kind: SfxKind; variant: number; dur?: number}; // t = seconds from scene start

export type HookKind = 'punch_in' | 'slow_open';
export type Hook = {kind: HookKind; atSec: number};

export type SceneDecision = {
  index: number;
  type: string;
  layout: string;
  charSide: 'left' | 'right' | 'center';
  pose: string;
  camera: string;
  transition: string;
  startSec: number;
  durSec: number;
  speechStart: number; // seconds from scene start where narration begins
  speechEnd: number;
  punchIns: {t: number; scale: number; dur: number}[];
  sfx: SfxCue[];
  /** Optional (absent in old decisions.json): opening treatment, first scene only. */
  hook?: Hook;
  /** Element appear times, seconds from scene start. list: per item; compare: [left,right]; chart: [drawStart,drawEnd]; big_number: [countStart,countEnd] */
  elements: number[];
  /** Optional (A6.26, src/director/overlay.ts): the beat's one kinetic overlay on footage (3d / commentary / stock); at = seconds from scene start. */
  overlay?: Overlay;
  /** Optional (src/director/graphics.ts): animated Lottie stickers on a footage beat (assets/lottie). */
  stickers?: Sticker[];
  /** Optional, 3d: the beat's subject on screen (0-1, x right, y down): stickers and the hook card keep clear of it, zoom punches centre on it. */
  focus?: {x: number; y: number};
  /** Optional, last beat: loop hook card (the hook's key word again) at `at` s from scene start. */
  endCard?: {text: string; at: number};
  /** Optional: footage beat boundary kind (cut / cam_pan / whip / zoom_through ...), chosen by style.transitions; absent = the renderer's fbCuts. */
  cut?: string;
};
/** file: under assets/ (lottie/<tag>-<n>.json); at/dur seconds from scene start; x/y sticker centre 0-1; size = share of the frame width. */
export type Sticker = {file: string; tag: string; at: number; x: number; y: number; size: number; dur: number};
/** stat: count-up card (text '$4.8M' / '35,000', unit 'FEET'); word: kinetic word pop; arrow: drawn-on circle + arrow (text = optional label). */
/** x/y (arrow on 3d beats): the focus prop's frame position 0-1 (x right, y down); absent = frame centre */
/** versus: split card, text 'X|Y' */
export type Overlay = {kind: 'stat' | 'word' | 'arrow' | 'versus'; text?: string; unit?: string; at: number; x?: number; y?: number};

export type EpisodeDecisions = {
  episodeId: string;
  seed: number;
  accent: string;
  background: 'plain' | 'grid' | 'dots' | 'vignette';
  captionStyle: 'bar' | 'pill' | 'outline';
  intro: 'ink_draw' | 'pop' | 'slide';
  music: {mood: string; track: string | null};
  totalSec: number;
  /** Optional (absent in old decisions.json). atSec is seconds from episode start. */
  hook?: Hook;
  /** Optional: channel caption preferences (position, size, highlight). */
  captions?: {style?: 'bar' | 'pill' | 'outline'; position: 'bottom' | 'middle' | 'top'; size?: number; highlight: 'accent' | 'underline' | 'none'};
  scenes: SceneDecision[];
};

export type HistoryEntry = {
  id: string;
  channel?: string; // missing = 'default'
  accent: string;
  background: string;
  captionStyle: string;
  intro: string;
  music: string;
  scenes: {type: string; layout: string; camera: string; transition: string; pose: string}[];
};
export type History = {episodes: HistoryEntry[]};
