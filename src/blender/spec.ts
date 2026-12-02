// The scene spec scripts/blender/build.py renders (docs/BLENDER.md). This file is the single TS mirror of its vocabulary:
// keep PARTS / MATERIALS / ACTIONS in step with build.py.
import {z} from 'zod';

export const PARTS = ['box', 'plane', 'cylinder', 'cone', 'sphere', 'torus', 'hex', 'nail', 'screw', 'nut', 'washer', 'rivet', 'hammer', 'torch', 'bead', 'crack',
  'spring', 'tube', 'rails', 'door', 'frame', 'building', 'mountain', 'airplane', 'tree', 'lamp', 'light', 'asset', 'device', 'desk', 'stanchion', 'rope', 'drawer', 'cable', 'pastry', 'smoke', 'cabin', 'rivet_gun', 'sparks', 'shakelines', 'flowlines',
  'stage', 'hand', 'wrench', 'arrow', 'manhole', 'shaft', 'caliper', 'text', 'splash', 'crowd', 'gauge', 'bicycle',
  'meat', 'coins', 'pile', 'sack', 'map', 'balance', 'book', 'bread', 'fire', 'jar', 'facade', 'perfume', 'beaker', 'dropper', 'coin', 'file',
  'piggy_bank', 'banknotes', 'calculator', 'pencil', 'paper', 'envelope', 'bus'] as const;
/** stage presets (build.py stage_mesh): somewhere for a set to stand, with its own key / rim / fill lights */
export const STAGE_PRESETS = ['studio', 'workshop', 'hangar', 'runway', 'street', 'mountain', 'cave', 'room', 'water', 'kitchen', 'lab', 'office', 'space'] as const;
/** character state props on the head bone (build.py HEAD_PROPS): object id `<character id>_<prop>`, hidden until a show action */
export const HEAD_PROPS = ['spiral_eyes', 'headband', 'wet'] as const;
export const MATERIALS = ['aluminium', 'steel', 'chrome', 'dark_metal', 'brass', 'copper', 'paint_white', 'paint_blue', 'primer', 'section', 'plastic_yellow', 'rubber',
  'rock', 'concrete', 'dirt', 'wood', 'dark_wood', 'grass', 'glass', 'dark_glass', 'water', 'hot', 'lamp', 'crack', 'facade', 'velvet', 'foil', 'pastry', 'hickory', 'forged', 'matte_alu', 'asphalt',
  'rust', 'brick', 'corrugated', 'painted_steel', 'galvanized', 'cast_iron',
  'meat', 'fat', 'gold', 'parchment', 'burlap', 'terracotta', 'leather', 'stone', 'flagstone', 'plaster', 'paving', 'worn_paint', 'puddle',
  'sun_glow', 'earth', 'moon'] as const;
export const ACTIONS = ['show', 'hide', 'move', 'rotate', 'scale', 'spin', 'squash', 'grow', 'appear', 'vanish', 'open', 'shake', 'loosen', 'place', 'glow', 'cool', 'color', 'play', 'crank'] as const;

const v3 = z.tuple([z.number(), z.number(), z.number()]);
const rgb = v3;

export const SpecObject = z.object({
  id: z.string().min(1),
  part: z.enum(PARTS),
  material: z.enum(MATERIALS).optional(),
  color: rgb.optional(),
  size: z.array(z.number()).min(2).max(3).optional(),
  radius: z.number().positive().optional(),
  length: z.number().positive().optional(),
  thickness: z.number().positive().optional(),
  turns: z.number().positive().optional(),
  /** sparks: streak count; crack: side branches; nut: hole radius */
  count: z.number().int().nonnegative().optional(), // 0: a coin with a smooth rim (before the ridges)
  /** coin: a clipped one (a shaved smooth sector of the edge, no ridges) */
  clip: z.boolean().optional(),
  branches: z.number().int().nonnegative().optional(),
  hole: z.number().positive().optional(),
  /** flowlines: hole outline + line spacing; crack: "start" = grows out of its origin along +X */
  shape: z.enum(['square', 'round']).optional(),
  spacing: z.number().positive().optional(),
  /** flowlines: sine amplitude of each line (wavy rising wisps) */
  wave: z.number().nonnegative().optional(),
  anchor: z.enum(['start', 'center']).optional(),
  /** crack: vertical stretch of its cross-section (default 4; 1 = a surface crack); flowlines: arrowheads (default true) */
  depth: z.number().positive().optional(),
  /** mountain: peaked massif, height ~ (1 - radius)^peak (default: a displaced dome) */
  peak: z.number().positive().optional(),
  heads: z.boolean().optional(),
  /** airplane: keep only the part in front of / behind x = split_x (metres of a 38 m airliner) */
  split: z.enum(['front', 'back']).optional(),
  split_x: z.number().optional(),
  /** crack: a red-hot emissive core on top of the dark line (reads at phone size) */
  glow: z.boolean().optional(),
  segments: z.number().int().min(3).optional(),
  head: z.enum(['round', 'flush']).optional(),
  loc: v3.optional(),
  rot: v3.optional(),
  scale: z.union([z.number(), v3]).optional(),
  parent: z.string().optional(),
  bevel: z.number().nonnegative().optional(),
  cut: z.boolean().optional(),
  hidden: z.boolean().optional(),
  carve: z.string().optional(),
  /** [x, y] or [x, y, countersunk]; on a stage: [x, y, radius, square] cut into its floor slab */
  holes: z.array(z.array(z.number()).min(2).max(4)).optional(),
  hole_radius: z.number().positive().optional(),
  countersink: z.boolean().optional(),
  array: z.object({count: z.number().int().min(1), offset: v3}).optional(),
  scatter: z.object({count: z.number().int().min(1), area: z.tuple([z.number(), z.number(), z.number(), z.number()]), avoid: z.array(v3).optional(), scale: z.tuple([z.number(), z.number()]).optional()}).optional(),
  roughness: z.number().optional(),
  noise: z.number().optional(),
  kind: z.enum(['point', 'area', 'spot', 'sun', 'POINT', 'AREA', 'SPOT', 'SUN']).optional(),
  energy: z.number().optional(),
  /** asset: a name from scripts/blender/assets.json (or a .glb/.blend path); anim: the clip to play from frame 1 */
  asset: z.string().optional(),
  anim: z.string().optional(),
  /** asset: fitted height in metres (default: the catalog's); smoke: volume density */
  height: z.number().positive().optional(),
  density: z.number().positive().optional(),
  /** device: what kind, and the PNG shown on its screen */
  device: z.enum(['phone', 'monitor', 'laptop']).optional(),
  screen: z.string().optional(),
  /** stage: preset and light-rig multiplier */
  preset: z.enum(STAGE_PRESETS).optional(),
  light: z.number().nonnegative().optional(),
  /** hand: the tool id it grips (parented at the tool's grip point, shown/hidden with it); sleeve colour */
  holds: z.string().optional(),
  sleeve: rgb.optional(),
  /** asset character: a tool part carried in the right hand (rides the hand bone), its rotation and oversize factor */
  hold: z.enum(['hammer', 'torch', 'rivet_gun', 'wrench']).optional(),
  hold_rot: v3.optional(),
  hold_scale: z.number().positive().optional(),
  /** box: rivet row pitch along the top face's edges; tube: cabin windows per side (a fuselage section) */
  rivets: z.number().positive().optional(),
  windows: z.number().int().positive().optional(),
  /** text: the label; asset character: state props built hidden on its head bone; splash/crowd: layout seed */
  text: z.string().optional(),
  props: z.array(z.enum(HEAD_PROPS)).optional(),
  seed: z.number().optional(),
  /** meat: a ham with its bone; sack: colour of the heap in its open top; balance: beam tilt in degrees (+ = the -X pan sinks) */
  bone: z.boolean().optional(),
  fill: rgb.optional(),
  tilt: z.number().optional(),
  /** secondary motion: rides on that object's location through a damped spring (trails a start, swings past a stop, leans with the lag) */
  follow: z.string().optional(),
});

export const SpecAction = z.object({
  id: z.string(),
  do: z.enum(ACTIONS),
  to: z.union([z.number(), z.array(z.number())]).optional(),
  by: v3.optional(),
  at: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).optional(),
  amount: z.number().optional(),
  axis: z.enum(['x', 'y', 'z']).optional(),
  turns: z.number().optional(),
  /** place: instant rotation (degrees) together with / instead of `to` */
  rot: v3.optional(),
  /** loosen: max tilt in degrees of the precessing wobble (default 4) */
  wobble: z.number().nonnegative().optional(),
  anim: z.string().optional(),
  /** crank: the slider-crank parts this crank web drives (build.py bakes the 4-stroke cycle; radius = crank throw, rod_len = rod length) */
  link: z.object({piston: z.string(), rod: z.string(), pin: z.string().optional(), radius: z.number().positive(), rod_len: z.number().positive(), off: z.number().optional(),
    intake: z.string().optional(), exhaust: z.string().optional(), lift: z.number().optional(), fire: z.string().optional()}).optional(),
  /** crank: where the cycle starts, in turns (0 intake, 0.5 compression, 1 power, 1.5 exhaust) */
  phase: z.number().optional(),
  /** move/rotate/scale/squash/appear/grow/open: "weight" = anticipation (back off by `antic`) -> action -> overshoot (`over`) -> settle */
  ease: z.enum(['weight']).optional(),
  antic: z.number().nonnegative().optional(),
  over: z.number().nonnegative().optional(),
});

/** shot presets build.py fills in (SHOT_PRESETS there; the beat's own keys win): one per framing, so beats can differ */
export const SHOT_PRESETS = ['wide', 'medium', 'close', 'macro', 'overhead', 'low', 'section', 'dutch'] as const;
/** the framing part of each preset (same numbers as build.py SHOT_PRESETS) */
const PRESET_VIEW: Record<(typeof SHOT_PRESETS)[number], {yaw?: number; pitch: number; lens: number; orbit?: number; drift?: number; rise?: number; roll?: number}> = {
  wide: {pitch: 18, lens: 28, orbit: 8, drift: 0.1}, medium: {pitch: 12, lens: 50, orbit: 10}, close: {pitch: 8, lens: 85, orbit: 6, drift: 0.06}, macro: {pitch: 3, lens: 100, orbit: 4, drift: 0.05},
  overhead: {pitch: 72, lens: 35, orbit: 20, drift: 0.05}, low: {pitch: -14, lens: 35, orbit: 10, rise: 6}, section: {yaw: 0, pitch: 1, lens: 85, orbit: 4}, dutch: {pitch: 10, lens: 40, orbit: 12, roll: 12},
};

/** Where world point p lands in a shot at beat progress u (build.py pose(): orbit/drift/rise; sensor 36 mm on the long side of the 9:16
 *  frame): [x, y] with -1..1 = the frame edges, null when it is behind the camera. Handheld drift and shake are ignored. */
export function project(shot: z.infer<typeof Shot>, p: [number, number, number], u = 0): [number, number] | null {
  const {s, f, loc} = cameraPose(shot, u), v = p.map((c, j) => c - loc[j]);
  const rt = [f[1], -f[0], 0].map(c => c / Math.hypot(f[0], f[1])), up = [rt[1] * f[2] - rt[2] * f[1], rt[2] * f[0] - rt[0] * f[2], rt[0] * f[1] - rt[1] * f[0]];
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], z_ = dot(v, f);
  if (z_ <= 0) return null;
  const x = dot(v, rt) / z_ / (10.125 / s.lens), y = dot(v, up) / z_ / (18 / s.lens), a = -s.roll * Math.PI / 180;
  return [x * Math.cos(a) - y * Math.sin(a) * 16 / 9, x * Math.sin(a) * 9 / 16 + y * Math.cos(a)];
}
/** camera position (loc) and view direction (f) of a shot at beat progress u, with its filled-in settings (s) */
export function cameraPose(shot: z.infer<typeof Shot>, u = 0) {
  const s = {orbit: 6, drift: 0.08, rise: 0, roll: 0, yaw: 0, pitch: 10, lens: 35, ...(shot.preset ? PRESET_VIEW[shot.preset] : {}), ...shot};
  const d = s.dist * (1 - s.drift * u), yaw = (s.yaw + s.orbit * u) * Math.PI / 180, pit = (s.pitch + s.rise * u) * Math.PI / 180;
  const f = [-Math.sin(yaw) * Math.cos(pit), Math.cos(yaw) * Math.cos(pit), -Math.sin(pit)]; // camera -> target
  return {s, f, loc: s.target.map((t, j) => t - d * f[j]) as [number, number, number]};
}
type Box = [[number, number, number], [number, number, number]];
/** How much of the frame a world box fills in a shot at progress u: its 8 corners projected, their bounding rect clipped to the frame,
 *  as a fraction of the frame area (0 = outside or behind the camera); h = the same rect's share of the frame height. in = the box centre
 *  lands inside the frame. */
export function screenCover(shot: z.infer<typeof Shot>, [a, b]: Box, u = 0): {cover: number; in: boolean; h: number} {
  const pts = [0, 1, 2, 3, 4, 5, 6, 7].map(k => project(shot, [k & 1 ? b[0] : a[0], k & 2 ? b[1] : a[1], k & 4 ? b[2] : a[2]], u)).filter(q => !!q) as [number, number][];
  const c = project(shot, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], u);
  if (!pts.length) return {cover: 0, in: false, h: 0};
  const cl = (v: number) => Math.max(-1, Math.min(1, v)), xs = pts.map(q => cl(q[0])), ys = pts.map(q => cl(q[1])), h = (Math.max(...ys) - Math.min(...ys)) / 2;
  return {cover: (Math.max(...xs) - Math.min(...xs)) * h / 2, in: !!c && Math.abs(c[0]) <= 1 && Math.abs(c[1]) <= 1, h};
}
/** a close / macro / section shot (lens >= 85 mm) must fill at least this much of the frame with its focus (bl-bunker: a gauge close aimed
 *  0.75 m under the dial showed bare floor) */
export const MIN_CLOSE_COVER = 0.05;
/** an object's spec loc by id (focusAt follows `move to` with it) */
export type LocOf = (id: string) => readonly number[] | undefined;
export const locsOf = (objects?: readonly {id: string; loc?: readonly number[]}[]): LocOf | undefined => objects && (id => objects.find(o => o.id === id)?.loc);
/** the focus box at beat progress u: shifted by the `move by` actions of focus_id and by its `move to` ones (linear in each action's window,
 *  easing ignored). A `move to` lands the object on its box (compilePlan's drop: it starts at its raised spec loc), so the box is offset by
 *  (loc - to) until the move ends; without locOf it is not followed. */
export function focusAt(b: Pick<z.infer<typeof SpecBeat>, 'focus' | 'focus_id' | 'actions'>, u: number, locOf?: LocOf): Box {
  const d = [0, 0, 0];
  for (const a of b.actions ?? []) if (a.id === b.focus_id && a.do === 'move') {
    const [t0, t1] = a.at ?? [0, 1], t = t1 > t0 ? Math.max(0, Math.min(1, (u - t0) / (t1 - t0))) : +(u >= t0);
    if (a.by) a.by.forEach((v, j) => { d[j] += v * t; });
    else if (Array.isArray(a.to) && locOf?.(a.id)) { const loc = locOf(a.id)!; (a.to as number[]).forEach((v, j) => { d[j] += (loc[j] - v) * (1 - t); }); }
  }
  const [lo, hi] = b.focus!;
  return [lo.map((v, j) => v + d[j]) as Box[0], hi.map((v, j) => v + d[j]) as Box[1]];
}
const AT = ['the start', 'the middle', 'the end'];
/** framing problems of one beat with a focus box: its centre leaves the frame, or a long-lens shot shows too little of it - at the start,
 *  middle and end (bl-bunker 6: a lifted building flew out of a medium shot between two framed ends) */
export function focusErrors(b: Pick<z.infer<typeof SpecBeat>, 'shot' | 'focus' | 'focus_id' | 'actions'>, locOf?: LocOf): string[] {
  if (!b.focus) return [];
  const long = (b.shot.lens ?? (b.shot.preset ? PRESET_VIEW[b.shot.preset].lens : 35)) >= 85;
  return [0, 0.5, 1].flatMap((u, k) => {
    const c = screenCover(b.shot, focusAt(b, u, locOf), u);
    return !c.in ? [`focus outside the frame at ${AT[k]}`] : long && c.cover < MIN_CLOSE_COVER ? [`focus fills ${(c.cover * 100).toFixed(1)} % of the frame at ${AT[k]} (close/macro needs ${MIN_CLOSE_COVER * 100} %)`] : [];
  });
}

export const Shot = z.object({
  preset: z.enum(SHOT_PRESETS).optional(),
  target: v3, dist: z.number().positive(), yaw: z.number().optional(), pitch: z.number().optional(), lens: z.number().positive().optional(),
  orbit: z.number().optional(), drift: z.number().optional(), rise: z.number().optional(), roll: z.number().optional(),
  /** camera jitter (fraction of dist): the whole picture vibrates */
  shake: z.number().nonnegative().optional(),
  /** aperture for this shot (depth of field; blended across glides), default the spec's fstop */
  fstop: z.number().positive().optional(),
});

export const SpecBeat = z.object({
  start: z.number().nonnegative(), end: z.number().positive(), text: z.string().optional(),
  move: z.enum(['glide', 'whip', 'cut']).optional(), glide: z.number().positive().optional(),
  shot: Shot, actions: z.array(SpecAction).optional(),
  /** establishing move inside the beat: the camera starts on `intro` and flies into `shot` by fraction `until` (default 0.4) */
  intro: Shot.optional(), until: z.number().min(0.05).max(1).optional(),
  /** world box [min, max] of what the line is about (compilePlan): the framing check (focusErrors) keeps it in frame and big enough */
  focus: z.tuple([v3, v3]).optional(),
  /** the object the focus box rides with: its `move by` actions in this beat shift the box (focusAt) */
  focus_id: z.string().optional(),
  /** key light for this beat (switched on its first frame, held until the next beat's light): mood / time-of-day variety */
  light: z.object({sun_elevation: z.number().optional(), sun_rotation: z.number().optional(), sun_strength: z.number().optional(), sun_color: rgb.optional()}).optional(),
});

export const Spec = z.object({
  fps: z.number().int().positive().optional(),
  size: z.tuple([z.number().int().positive(), z.number().int().positive()]).optional(),
  samples: z.number().int().positive().optional(),
  seed: z.number().optional(),
  fstop: z.number().positive().optional(),
  motion_blur: z.boolean().optional(),
  /** wear pass (AO in creases + roughness noise) strength 0..1 (default 1), AO distance and noise scale in world units */
  wear: z.number().min(0).max(1).optional(), wear_dist: z.number().positive().optional(), wear_scale: z.number().positive().optional(),
  /** realism: photo textures on concrete/asphalt/rock/wood (default on; tex_scale = scene units per metre), handheld camera drift (fraction of
   *  dist, default 0.003, 0 = locked off), film look on the encoded mp4 (vignette + grain, default on) */
  /** stylised comedy track (ref G): ink outlines (Freestyle), no photo textures / wear / film grain / handheld drift */
  toon: z.boolean().optional(),
  textures: z.boolean().optional(), tex_scale: z.number().positive().optional(), handheld: z.number().nonnegative().optional(), film: z.boolean().optional(),
  world: z.object({
    sun_elevation: z.number().optional(), sun_rotation: z.number().optional(), sun_strength: z.number().optional(), sun_color: rgb.optional(), sun_angle: z.number().optional(),
    sky_strength: z.number().optional(), haze: z.number().optional(), air: z.number().optional(), exposure: z.number().optional(), look: z.string().optional(),
    ground: z.enum(['grass', 'clouds', 'rock', 'dirt', 'concrete', 'water', 'none']).optional(), ground_size: z.number().optional(), ground_z: z.number().optional(),
    cloud_scale: z.number().optional(), cloud_strength: z.number().optional(), hdri: z.string().optional(), color: rgb.optional(), gradient: z.tuple([rgb, rgb]).optional(), fog: z.number().optional(), bloom: z.boolean().optional(),
    /** HDRI (catalog name or path) that lights and reflects in materials while the camera keeps seeing the sky above */
    reflect: z.string().optional(), reflect_rotation: z.number().optional(), reflect_strength: z.number().optional(),
  }).optional(),
  section: z.object({y: z.number()}).optional(),
  objects: z.array(SpecObject).min(1),
  beats: z.array(SpecBeat).min(1),
}).superRefine((s, ctx) => {
  const ids = new Set(s.objects.map(o => o.id));
  if (ids.size !== s.objects.length) ctx.addIssue({code: 'custom', message: 'duplicate object id'});
  for (const o of s.objects) for (const p of o.props ?? []) ids.add(`${o.id}_${p}`);
  if (s.section) ids.add('section');
  for (const o of s.objects) for (const k of ['parent', 'carve', 'holds', 'follow'] as const) if (o[k] && !ids.has(o[k]!)) ctx.addIssue({code: 'custom', message: `${o.id}.${k}: unknown id ${o[k]}`});
  s.objects.forEach((o, i) => { if (o.holds && s.objects.findIndex(x => x.id === o.holds) > i) ctx.addIssue({code: 'custom', message: `${o.id}: the held tool ${o.holds} must come first`}); });
  s.beats.forEach((b, i) => {
    if (b.end <= b.start) ctx.addIssue({code: 'custom', message: `beat ${i + 1}: end <= start`});
    for (const a of b.actions ?? []) if (!ids.has(a.id)) ctx.addIssue({code: 'custom', message: `beat ${i + 1}: unknown id ${a.id}`});
  });
});
export type Spec = z.infer<typeof Spec>;

/** Beat numbers (1-based) whose framing repeats the previous beat's: same preset, or a similar distance (< 1.4x), yaw (< 15 deg),
 *  pitch (< 10 deg) and lens. Variety rule: no two consecutive beats look the same. */
export function framingRepeats(s: Pick<Spec, 'beats'>): number[] {
  const out: number[] = [];
  for (let i = 1; i < s.beats.length; i++) {
    const view = (x: z.infer<typeof Shot>) => ({...(x.preset ? PRESET_VIEW[x.preset] : {}), ...x});
    const a = view(s.beats[i - 1].shot), b = view(s.beats[i].shot);
    const same = a.preset && a.preset === b.preset ? true
      : Math.max(a.dist, b.dist) / Math.min(a.dist, b.dist) < 1.4 && Math.abs((a.yaw ?? 0) - (b.yaw ?? 0)) < 15
        && Math.abs((a.pitch ?? 10) - (b.pitch ?? 10)) < 10 && Math.abs((a.lens ?? 35) - (b.lens ?? 35)) < 15;
    if (same) out.push(i + 1);
  }
  return out;
}
/** actions that move something on screen over their window (show/hide/place/color are instant switches) */
const MOTION_ACTIONS = new Set(['move', 'rotate', 'scale', 'spin', 'squash', 'grow', 'appear', 'vanish', 'open', 'shake', 'loosen', 'glow', 'cool', 'play']);
/** camera motion of a shot in degrees per second (orbit + rise; a 1 % dolly counts as 1 deg), build.py pose() defaults */
export const shotMotion = (shot: z.infer<typeof Shot>) => ({orbit: 6, drift: 0.08, rise: 0, ...(shot.preset ? PRESET_VIEW[shot.preset] : {}), ...shot});
export const cameraRate = (shot: z.infer<typeof Shot>, dur: number) => {
  const s = shotMotion(shot);
  return (Math.abs(s.orbit) + Math.abs(s.rise) + 100 * Math.abs(s.drift)) / Math.max(0.1, dur);
};
/** below this the camera reads as locked off */
export const MIN_CAMERA_RATE = 1.5;
/** the prop action a beat opens on: it starts inside the second half of a default glide (0.45 s), so the camera move would hide it; cut on it.
 *  A character's clip switch is a pose, not a prop action. */
export const openingAction = (actions: z.infer<typeof SpecAction>[] = [], dur: number) =>
  actions.find(a => MOTION_ACTIONS.has(a.do) && a.do !== 'play' && (a.at ?? [0.15, 0.85])[0] * dur < 0.45);
/** Camera grammar at spec level (ROADMAP A4.17). errors: a beat that stays static for more than 1.5 s (camera under MIN_CAMERA_RATE, no intro,
 *  and a gap that no moving prop action covers). warnings: a beat that starts on a prop action (openingAction) but glides in: cut on the action. */
export function cameraGrammar(s: Pick<Spec, 'beats'> & {objects?: Spec['objects']}): {errors: string[]; warnings: string[]} {
  const errors: string[] = [], warnings: string[] = [], locOf = locsOf(s.objects);
  s.beats.forEach((b, i) => {
    const dur = b.end - b.start, acts = (b.actions ?? []).filter(a => MOTION_ACTIONS.has(a.do));
    if (!b.intro && cameraRate(b.shot, dur) < MIN_CAMERA_RATE) {
      const win = acts.map(a => (a.at ?? [0.15, 0.85]).map(u => u * dur)).sort((p, q) => p[0] - q[0]);
      let t = 0, gap = 0;
      for (const [a0, a1] of win) { gap = Math.max(gap, a0 - t); t = Math.max(t, a1); }
      gap = Math.max(gap, dur - t);
      if (gap > 1.5) errors.push(`beat ${i + 1}: static for ${gap.toFixed(1)} s (camera ${cameraRate(b.shot, dur).toFixed(1)} deg/s, no prop action): add a move, push, orbit or prop action`);
    }
    for (const e of focusErrors(b, locOf)) errors.push(`beat ${i + 1}: ${e}: move the camera to the focus`);
    const first = openingAction(b.actions, dur);
    if (i > 0 && first && (b.move ?? 'glide') === 'glide') warnings.push(`beat ${i + 1}: starts on a prop action (${first.id} ${first.do}) but glides in: cut on the action`);
  });
  return {errors, warnings};
}
export type SpecObject = z.infer<typeof SpecObject>;
export type SpecBeat = z.infer<typeof SpecBeat>;
