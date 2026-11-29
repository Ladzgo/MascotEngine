// Script -> 3D scene. A local LLM picks WHAT is on screen per beat from a small fixed vocabulary (props, one action, a shot);
// compilePlan() does all the geometry (layout, sizes, camera numbers, keyframe windows), so a 7B model never writes coordinates.
import {z} from 'zod';
import {Spec, type SpecObject, type SpecBeat} from './spec.js';

/** Props the planner may use, each with its nominal height (scene units) and default material. */
export const PROPS = {
  nail: {h: 2.4, mat: 'steel'}, screw: {h: 2.6, mat: 'chrome'}, nut: {h: 0.5, mat: 'chrome'}, rivet: {h: 1.2, mat: 'aluminium'}, hammer: {h: 12, mat: 'wood'},
  spring: {h: 4, mat: 'chrome'}, door: {h: 9, mat: 'steel'}, building: {h: 13, mat: 'facade'}, mountain: {h: 80, mat: 'rock'}, airplane: {h: 12, mat: 'paint_white'},
  tree: {h: 9, mat: 'grass'}, box: {h: 2, mat: 'wood'}, cylinder: {h: 3, mat: 'steel'}, sphere: {h: 2, mat: 'steel'}, sheet: {h: 0.6, mat: 'aluminium'},
  device: {h: 1.6, mat: 'dark_metal'}, stanchion: {h: 1, mat: 'brass'}, drawer: {h: 0.5, mat: 'dark_wood'}, pastry: {h: 0.15, mat: 'wood'}, asset: {h: 1.8, mat: 'steel'}, cabin: {h: 4.5, mat: 'wood'}, smoke: {h: 60, mat: 'section'},
} as const;
export type PropKind = keyof typeof PROPS;
export const PLAN_ACTIONS = ['none', 'appear', 'drop', 'lift', 'slide_out', 'spin', 'unscrew', 'shake', 'squash', 'grow', 'glow', 'cool', 'open', 'hide'] as const;
export const SHOTS = ['close', 'medium', 'wide', 'section', 'low', 'top'] as const;
export const WORLDS = ['sky', 'clouds', 'grass', 'desk', 'night'] as const;

export const Plan = z.object({
  world: z.enum(WORLDS).catch('sky'),
  props: z.array(z.object({
    id: z.string().regex(/^[a-z][a-z0-9_]{0,23}$/),
    kind: z.enum(Object.keys(PROPS) as [PropKind, ...PropKind[]]),
    material: z.string().optional(),
    asset: z.string().optional(),
  })).min(1).max(8),
  beats: z.array(z.object({
    i: z.number().int().min(1),
    focus: z.string(),
    shot: z.enum(SHOTS).catch('medium'),
    action: z.enum(PLAN_ACTIONS).catch('none'),
  })).min(1),
});
export type Plan = z.infer<typeof Plan>;

/** Scene style per script shape (Episode.style.shape, src/draft/story.ts). */
export const SHAPE_HINT: Record<string, string> = {
  fix_chain: 'This is a problem -> fix chain about how an object works: the props are the parts, show each fix on the same parts, prefer close and section shots, world sky or clouds.',
  story_you_see: 'This is a story with people in one place: use "asset" props (person, man, woman) plus the place (cabin, trees), world grass, wide and medium shots, and the fact beat as a close-up.',
  question_bust: 'This answers a question: show the thing asked about, then the reason as a close or section shot.',
};

export function planPrompt(materials: readonly string[], assets: string[] = [], shape?: string): string {
  return `${shape && SHAPE_HINT[shape] ? `${SHAPE_HINT[shape]}\n` : ''}You storyboard a 3D explainer Short rendered in ONE modelled world with a camera that flies between set-ups.
For the numbered narration lines, choose the props once, then for every line the prop on screen ("focus"), one camera shot and one action, so the picture shows exactly what the line says.
Prop kinds: ${Object.keys(PROPS).join(', ')}${assets.length ? `. "asset" props need "asset": one of ${assets.join(', ')}` : ''}.
Materials (optional): ${materials.join(', ')}.
Shots: close, medium, wide, section (cut-away showing the inside), low, top.
Actions: ${PLAN_ACTIONS.join(', ')} (unscrew = turns and backs off; slide_out = pulls out of the sheet; drop = falls in from above; glow = turns hot/lit; cool = stops glowing).
World: sky, clouds (high above clouds), grass (outdoors), desk (dark room, desk with a lamp), night.
Use 2-6 props, ids lowercase. Output ONLY JSON: {"world": "...", "props": [{"id": "nail", "kind": "nail", "material": "steel"}], "beats": [{"i": 1, "focus": "nail", "shot": "close", "action": "drop"}]}`;
}

const r = (x: number) => Math.round(x * 1000) / 1000;

/** Plan + beat timing -> a validated build.py spec. Props stand on a row along X at their own scale; the camera frames the focus prop. */
export function compilePlan(plan: Plan, beats: {start: number; end: number; text: string}[], materials: readonly string[], o: {cutSec?: number} = {}): Spec {
  const ids = new Set(plan.props.map(p => p.id));
  const props = plan.props.filter((p, k) => plan.props.findIndex(q => q.id === p.id) === k);
  const H = (id: string) => PROPS[props.find(p => p.id === id)?.kind ?? 'box'].h;
  // row layout: each prop gets a slot as wide as 2.2x its height
  const xs: Record<string, number> = {}; let x = 0;
  for (const p of props) { const w = PROPS[p.kind].h * 2.2; xs[p.id] = x + w / 2; x += w; }
  const mid = x / 2; for (const k in xs) xs[k] = r(xs[k] - mid);
  const used = new Set<string>(), section = plan.beats.some(b => b.shot === 'section');
  const objects: SpecObject[] = props.map(p => {
    const h = PROPS[p.kind].h, mat = (materials.includes(p.material ?? '') ? p.material : PROPS[p.kind].mat) as SpecObject['material'];
    const base = {id: p.id, loc: [xs[p.id], 0, 0] as [number, number, number], material: mat, ...(section ? {cut: true} : {})};
    switch (p.kind) {
      case 'sheet': return {...base, part: 'box', size: [h * 8, h * 5, h], loc: [xs[p.id], 0, h / 2], bevel: h * 0.1};
      case 'box': return {...base, part: 'box', size: [h, h, h], loc: [xs[p.id], 0, h / 2], bevel: h * 0.04};
      case 'cylinder': return {...base, part: 'cylinder', radius: h / 4, length: h};
      case 'sphere': return {...base, part: 'sphere', radius: h / 2, loc: [xs[p.id], 0, h / 2]};
      case 'nail': case 'screw': return {...base, part: p.kind, radius: h / 9, length: h};
      case 'rivet': return {...base, part: 'rivet', radius: h / 5, length: h * 0.6};
      case 'nut': return {...base, part: 'nut', radius: h * 1.2, length: h, bevel: h * 0.06};
      case 'hammer': return {...base, part: 'hammer', radius: h / 24, length: h, bevel: h / 200};
      case 'spring': return {...base, part: 'spring', radius: h / 4, length: h, turns: 6, thickness: h / 25};
      case 'door': return {...base, part: 'door', radius: h / 2, thickness: h / 8, loc: [xs[p.id] - h / 2, 0, h / 2]};
      case 'building': return {...base, part: 'building', size: [h * 2, h * 1.5, h]};
      case 'mountain': return {...base, part: 'mountain', size: [h * 4, h * 2, h], loc: [xs[p.id], h, -h * 0.1]};
      case 'airplane': return {...base, part: 'airplane', length: h * 3.2, loc: [xs[p.id], 0, h]};
      case 'tree': return {...base, part: 'tree', radius: h / 4, length: h};
      case 'device': return {...base, part: 'device', device: 'phone', size: [h / 2, h / 20, h]};
      case 'stanchion': return {...base, part: 'stanchion', length: h};
      case 'drawer': return {...base, part: 'drawer', size: [h * 2.4, h * 2, h]};
      case 'pastry': return {...base, part: 'pastry', radius: h * 1.6};
      case 'asset': return {...base, part: 'asset', asset: p.asset ?? 'man', material: undefined};
      case 'cabin': return {...base, part: 'cabin', size: [6, 4.5, 2.6], material: p.material === 'foil' ? 'foil' : undefined};
      case 'smoke': return {...base, part: 'smoke', radius: h / 4, length: h * 2.5, density: 2.5, color: [0.9, 0.88, 0.85], loc: [xs[p.id], h * 3, 0]};
    }
  });
  const hidden = new Set<string>(), out: SpecBeat[] = [];
  let sectionOn = false, prevFocus = '';
  const count = Math.min(plan.beats.length, beats.length);
  for (let k = 0; k < beats.length; k++) {
    const pb = plan.beats.find(b => b.i === k + 1) ?? plan.beats[Math.min(k, count - 1)];
    const focus = ids.has(pb.focus) ? pb.focus : props[0].id, h = H(focus), fx = xs[focus];
    const kind = props.find(p => p.id === focus)!.kind;
    const cz = kind === 'mountain' ? h * 0.3 : kind === 'airplane' ? h : h / 2;
    const shot = {close: {dist: h * 2.6, yaw: -25, pitch: 12}, medium: {dist: h * 4.5, yaw: -35, pitch: 16}, wide: {dist: h * 10, yaw: -40, pitch: 22},
      section: {dist: h * 2.4, yaw: 0, pitch: 3}, low: {dist: h * 3.5, yaw: -30, pitch: -8}, top: {dist: h * 4, yaw: -10, pitch: 65}}[pb.shot];
    const actions: NonNullable<SpecBeat['actions']> = [];
    if (section && (pb.shot === 'section') !== sectionOn) { sectionOn = !sectionOn; actions.push({id: 'section', do: 'move', to: [0, sectionOn ? 0 : -1000, 0], at: [0, 0.25]}); }
    const a = pb.action, loc = objects.find(o => o.id === focus)!.loc!;
    // first appearance: anything that drops/appears/grows starts hidden
    if (['appear', 'drop', 'grow'].includes(a) && !used.has(focus)) hidden.add(focus);
    used.add(focus);
    if (a === 'appear') actions.push({id: focus, do: 'show', at: [0.1, 0.12]}, {id: focus, do: 'appear', at: [0.12, 0.5]});
    if (a === 'grow') actions.push({id: focus, do: 'show', at: [0.1, 0.12]}, {id: focus, do: 'grow', axis: 'z', at: [0.12, 0.7]});
    if (a === 'drop') { actions.push({id: focus, do: 'show', at: [0.08, 0.1]}, {id: focus, do: 'move', to: loc, at: [0.1, 0.45]}); }
    if (a === 'lift') actions.push({id: focus, do: 'move', by: [0, 0, h * 0.8], at: [0.15, 0.8]});
    if (a === 'slide_out') actions.push({id: focus, do: 'move', by: [0, 0, h * 0.7], at: [0.15, 0.85]}, {id: focus, do: 'shake', amount: h * 0.01, at: [0.1, 0.9]});
    if (a === 'spin') actions.push({id: focus, do: 'spin', turns: 2, at: [0.1, 0.9]});
    if (a === 'unscrew') actions.push({id: focus, do: 'spin', turns: -3, by: [0, 0, h * 0.5], at: [0.1, 0.9]});
    if (a === 'shake') actions.push({id: focus, do: 'shake', amount: h * 0.02, at: [0.1, 0.9]});
    if (a === 'squash') actions.push({id: focus, do: 'squash', amount: 0.4, at: [0.2, 0.8]});
    if (a === 'glow') actions.push({id: focus, do: 'glow', to: 20, at: [0.1, 0.6]});
    if (a === 'cool') actions.push({id: focus, do: 'cool', at: [0.1, 0.8]});
    if (a === 'open') actions.push({id: focus, do: 'open', amount: -100, at: [0.15, 0.85]});
    if (a === 'hide') actions.push({id: focus, do: 'hide', at: [0.8, 0.85]});
    out.push({start: r(beats[k].start), end: r(beats[k].end), text: beats[k].text, move: o.cutSec !== 0 && prevFocus && prevFocus !== focus ? 'whip' : 'glide', // style.cutSec 0 = one gliding camera (ref C)
      shot: {target: [fx, 0, r(cz)], dist: r(shot.dist), yaw: shot.yaw, pitch: shot.pitch, lens: 40, orbit: 10}, ...(actions.length ? {actions} : {})});
    prevFocus = focus;
  }
  // a dropping prop starts above its spot
  for (const o of objects) if (hidden.has(o.id)) { o.hidden = true; const dropped = out.some(b => b.actions?.some(a => a.id === o.id && a.do === 'move' && Array.isArray(a.to))); if (dropped) o.loc = [o.loc![0], o.loc![1], o.loc![2] + H(o.id) * 3]; }
  const world = {
    sky: {ground: 'none' as const, sun_elevation: 35, sky_strength: 0.3},
    clouds: {ground: 'clouds' as const, sun_elevation: 38, sky_strength: 0.22, haze: 0.4, cloud_scale: 0.4, cloud_strength: 2},
    grass: {ground: 'grass' as const, sun_elevation: 40, sky_strength: 0.25, haze: 0.6},
    desk: {ground: 'none' as const, sun_elevation: 8, sun_strength: 0.3, sky_strength: 0.02, look: 'AgX - Punchy'},
    night: {ground: 'grass' as const, sun_elevation: -4, sun_strength: 0, sky_strength: 0.03},
  }[plan.world];
  if (plan.world === 'desk') {
    const W = Math.max(x * 1.4, 6);
    objects.unshift({id: 'desk', part: 'desk', size: [W, W * 0.6, 0.6], loc: [0, 0, -0.3], material: 'dark_wood'});
    objects.push({id: 'key', part: 'light', kind: 'area', energy: 60 * W * W, radius: W * 0.5, loc: [-W * 0.3, -W * 0.3, W * 0.8], color: [1, 0.85, 0.7]});
  }
  if (plan.world === 'night') objects.push({id: 'moonlight', part: 'light', kind: 'sun', energy: 0.4, color: [0.6, 0.7, 1]});
  return Spec.parse({fps: 24, size: [1080, 1920], fstop: 2.8, world: {look: 'AgX - Medium High Contrast', sun_rotation: 150, sun_strength: 4.5, ...world},
    ...(section ? {section: {y: -1000}} : {}), objects, beats: out});
}
