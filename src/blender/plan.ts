// Script -> 3D scene. The LLM picks WHAT is on screen per line from a fixed vocabulary (sets on a stage, props, one shot, one action,
// who does it); compilePlan() does all the geometry (layout in real metres, stage size, camera numbers, keyframe windows, effect
// objects), so the model never writes coordinates. Every set is its own island (a stage: studio, workshop, hangar, street...) far
// from the others; the camera flies between them.
import {z} from 'zod';
import {Spec, framingRepeats, type SpecObject, type SpecBeat} from './spec.js';

/** Props: footprint width w and height h in metres (small parts oversize so they read), default material. tool = a hand can hold it. */
export const PROPS = {
  nail: {w: 0.03, h: 0.1, mat: 'steel'}, screw: {w: 0.03, h: 0.1, mat: 'chrome'}, nut: {w: 0.05, h: 0.025, mat: 'chrome'}, rivet: {w: 0.03, h: 0.04, mat: 'aluminium'},
  hammer: {w: 0.15, h: 0.33, mat: 'forged', tool: true}, torch: {w: 0.1, h: 0.2, mat: 'copper', tool: true}, rivet_gun: {w: 0.12, h: 0.3, mat: 'plastic_yellow', tool: true},
  wrench: {w: 0.27, h: 0.02, mat: 'chrome', tool: true}, spring: {w: 0.15, h: 0.3, mat: 'chrome'}, door: {w: 3, h: 3, mat: 'steel'}, building: {w: 10, h: 10, mat: 'facade'},
  mountain: {w: 400, h: 160, mat: 'rock'}, airplane: {w: 38, h: 12, mat: 'paint_white'}, tree: {w: 3, h: 8, mat: 'grass'}, box: {w: 0.5, h: 0.5, mat: 'wood'},
  cylinder: {w: 0.3, h: 0.5, mat: 'steel'}, sphere: {w: 0.4, h: 0.4, mat: 'steel'}, sheet: {w: 0.6, h: 0.02, mat: 'aluminium'}, panel: {w: 1.4, h: 0.03, mat: 'aluminium'},
  pipe: {w: 3, h: 0.2, mat: 'steel'}, device: {w: 0.08, h: 0.15, mat: 'dark_metal'}, drawer: {w: 0.5, h: 0.15, mat: 'dark_wood'}, cabin: {w: 6, h: 4.5, mat: 'wood'},
  smoke: {w: 8, h: 30, mat: 'section'}, manhole: {w: 0.7, h: 0.06, mat: 'dark_metal'}, shaft: {w: 0.8, h: 0.1, mat: 'concrete'}, person: {w: 0.6, h: 1.8, mat: 'steel'},
  arrow: {w: 0.5, h: 0.06, mat: 'paint_blue'}, asset: {w: 0.6, h: 0.6, mat: 'steel'},
  barrel: {w: 0.6, h: 0.9, mat: 'painted_steel'}, beam: {w: 4, h: 0.3, mat: 'rust'}, wall: {w: 4, h: 2.5, mat: 'brick'},
  // comedy track (ref G, shape backfire_chain): CC0 models (scripts/blender/assets.json) and stylised inserts
  car: {w: 4.2, h: 1.5, mat: 'paint_white', asset: 'car'}, boat: {w: 4, h: 1.6, mat: 'paint_white', asset: 'boat'}, ferry: {w: 40, h: 14, mat: 'paint_white', asset: 'ferry'},
  port: {w: 40, h: 20, mat: 'paint_white', asset: 'port'}, bed: {w: 2.1, h: 0.9, mat: 'paint_white', asset: 'bed'}, helicopter: {w: 10, h: 3.5, mat: 'paint_white', asset: 'helicopter'},
  suitcase: {w: 0.5, h: 0.6, mat: 'paint_white', asset: 'suitcase'}, bike: {w: 1.2, h: 0.75, mat: 'paint_white'}, splash: {w: 3, h: 3, mat: 'paint_white'}, crowd: {w: 6, h: 1.8, mat: 'paint_white'},
  gauge: {w: 0.5, h: 0.5, mat: 'chrome'}, sign: {w: 3, h: 0.6, mat: 'paint_white'}, phone: {w: 0.08, h: 0.16, mat: 'dark_metal'}, card: {w: 0.14, h: 0.2, mat: 'paint_white'},
} as const;
export type PropKind = keyof typeof PROPS;
/** PBR variants per kind when the plan names no material: picked by the prop id, so two pipes (or two videos' pipes) differ */
export const MAT_VARIANTS: Partial<Record<PropKind, string[]>> = {
  box: ['wood', 'dark_wood', 'corrugated'], pipe: ['steel', 'galvanized', 'rust', 'copper'], cylinder: ['steel', 'galvanized', 'painted_steel', 'rust'],
  sheet: ['aluminium', 'galvanized', 'matte_alu'], manhole: ['cast_iron'], door: ['steel', 'painted_steel', 'galvanized'], spring: ['chrome', 'steel', 'painted_steel'],
  barrel: ['painted_steel', 'rust', 'galvanized', 'plastic_yellow'], beam: ['rust', 'painted_steel', 'galvanized'], wall: ['brick', 'concrete', 'corrugated'],
};
export function matVariant(kind: PropKind, pid: string): string {
  const v = MAT_VARIANTS[kind];
  return v ? v[[...pid].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % v.length] : PROPS[kind].mat;
}
export const STAGES = ['studio', 'workshop', 'hangar', 'runway', 'street', 'mountain', 'cave', 'sky', 'room', 'water'] as const;
export const PLAN_ACTIONS = ['none', 'appear', 'vanish', 'drop', 'fall', 'lift', 'slide_out', 'spin', 'unscrew', 'shake', 'squash', 'grow', 'glow', 'cool', 'open', 'hide',
  'hit', 'tilt', 'roll', 'pulse', 'swell', 'crack', 'sparks', 'arrows', 'flow', 'swap', 'walk', 'drive', 'fly', 'splash', 'needle'] as const;
/** the recurring character's poses -> clip name suffix on the Quaternius 'human' rig (Idle, Run, Walk, Jump, Death, Punch, Working) */
export const HERO_POSES = {idle: 'Idle', run: 'Run', walk: 'Walk', jump: 'Jump', fall: 'Death', punch: 'Punch', work: 'Working'} as const;
const HERO_STATES = ['spiral_eyes', 'headband', 'wet'] as const;
const HeroBeat = z.object({
  pose: z.enum(Object.keys(HERO_POSES) as [keyof typeof HERO_POSES, ...(keyof typeof HERO_POSES)[]]).catch('idle'),
  /** the prop he is at, and how: beside (default), front, on (stands on top), in (sits in it), hang (dangles under it) */
  near: z.string(), how: z.enum(['beside', 'front', 'on', 'in', 'hang', 'swim']).catch('beside').optional(),
  /** travel during the line in metres [x, y, z]; arc: a jump/launch of that height on the way */
  go: z.tuple([z.number(), z.number(), z.number()]).optional(), arc: z.number().optional(),
  turn: z.number().optional(),
  /** state props added in this line; they stay for the rest of the video */
  state: z.array(z.enum(HERO_STATES)).optional(),
  /** cartoon gag on him this line (compilePlan builds it from existing parts): flattened, whirling, shot skywards, shivering, blast, stars */
  gag: z.enum(['squash', 'spin', 'launch', 'shiver', 'boom', 'dizzy']).optional().catch(undefined),
});
export type Gag = NonNullable<z.infer<typeof HeroBeat>['gag']>;
export const SHOTS = ['wide', 'medium', 'close', 'macro', 'overhead', 'low', 'section', 'dutch'] as const;
type Shot = (typeof SHOTS)[number];
type Action = (typeof PLAN_ACTIONS)[number];

const id = z.string().regex(/^[a-z][a-z0-9_]{0,23}$/);
export const Plan = z.object({
  /** comedy track: one recurring stylised character (asset, default 'human') who appears in the lines that have "hero"; toon look */
  hero: z.object({asset: z.string().optional()}).optional(),
  sets: z.array(z.object({id, stage: z.enum(STAGES).catch('studio')})).min(1).max(24),
  props: z.array(z.object({
    id, kind: z.enum(Object.keys(PROPS) as [PropKind, ...PropKind[]]), set: z.string(),
    /** row (default) | on:<id> (stands on top of it) | in:<id> (inside it / driven into it) | under:<id> (holds it up) | air (high above the floor) */
    place: z.string().optional(),
    material: z.string().optional(), shape: z.enum(['round', 'square']).optional(), asset: z.string().optional(),
    /** sign / phone / card: the words on it; turn: yaw in degrees; color: rgb 0..1 */
    text: z.string().optional(), turn: z.number().optional(), color: z.tuple([z.number(), z.number(), z.number()]).optional(),
  })).min(1).max(48),
  beats: z.array(z.object({
    /** focus: a prop id, or "hero" (the camera frames the character, who is at hero.near) */
    i: z.number().int().min(1), focus: z.string(), hero: HeroBeat.optional(),
    shot: z.preprocess(v => v === 'top' ? 'overhead' : v, z.enum(SHOTS).catch('medium')),
    action: z.enum(PLAN_ACTIONS).catch('none'),
    /** hit: the prop the tool strikes; swap: the prop that replaces the focus */
    target: z.string().optional(),
    /** who does it: a gloved hand holding the tool (close-ups), or a person on the set (wide/medium) */
    actor: z.enum(['none', 'hand', 'person']).catch('none').optional(),
    also: z.array(z.object({id: z.string(), action: z.enum(PLAN_ACTIONS).catch('none')})).max(3).optional(),
  })).min(1),
});
export type Plan = z.infer<typeof Plan>;

/** Scene style per script shape (Episode.style.shape, src/draft/story.ts). */
export const SHAPE_HINT: Record<string, string> = {
  fix_chain: 'This is a problem -> fix chain about how an object works: the props are the parts, show each fix on the same parts, close/macro/section shots for the mechanism, a wide shot of the real-world place for the hook and the payoff.',
  story_you_see: 'This is a story with people in one place: person props and actor "person", the place as the stage, wide and medium shots, the fact beat as a close-up.',
  question_bust: 'This answers a question: show the thing asked about, then the reason as a close or section shot.',
  backfire_chain: `This is an absurd escalating comedy (stylised cartoon look). Add "hero": {} at the top: ONE recurring character in almost every line.
Use a NEW small set for nearly every line (up to 24 sets; stages room, street, water, runway, studio, mountain...). Per line with the character add
"hero": {"pose": ${Object.keys(HERO_POSES).join('|')}, "near": "<prop id in that line's set>", "how": "beside|front|on|in|hang|swim", "go": [x, y, z] metres travelled (optional), "arc": jump height (optional), "turn": yaw degrees (optional), "state": ["spiral_eyes"|"headband"|"wet"] added from this line on}
and "focus": "hero" when the line is about what he does. Inserts: a "phone" / "card" prop with "text" (lock screen, passport, ticket) or a "gauge" with action "needle", shot macro. Locations jump = wide shot; reactions = close on the hero; never the same shot twice in a row.
Vehicles (car, boat, ferry, helicopter, bike) "drive" / "fly"; a hero "on"/"in"/"hang" rides along. "sign" props show words (AIRPORT, 2,000 F). Big events: action "splash", a "crowd" prop.
Every backfire needs its OWN kind of gag - never the same one twice within 4 lines: a hero "gag" (squash = flattened like a pancake, spin = whirls round, launch = shot into the sky, shiver = freezing/scared shaking, boom = blast knocks him over, dizzy = stars circle his head), a splash, a fall, a crowd, a sign, a gauge needle into the red, a phone insert, a vehicle driving off without him.`,
};

/** Few-shot: plans in this vocabulary for the two hand-tuned episodes (episodes/bl-rivet, bl-window: their specs were hand-written from these). */
const EXAMPLE_RIVET = {
  sets: [{id: 'wing', stage: 'hangar'}, {id: 'bench', stage: 'workshop'}],
  props: [{id: 'plane', kind: 'airplane', set: 'wing'}, {id: 'skin', kind: 'sheet', set: 'bench'}, {id: 'nail', kind: 'nail', set: 'bench', place: 'in:skin'},
    {id: 'hammer', kind: 'hammer', set: 'bench'}, {id: 'rivet', kind: 'rivet', set: 'bench', place: 'in:skin'}, {id: 'gun', kind: 'rivet_gun', set: 'bench'}],
  beats: [{i: 1, focus: 'plane', shot: 'wide', action: 'none'}, {i: 2, focus: 'hammer', target: 'nail', shot: 'close', action: 'hit', actor: 'hand'},
    {i: 3, focus: 'nail', shot: 'macro', action: 'slide_out', also: [{id: 'skin', action: 'shake'}]}, {i: 4, focus: 'nail', shot: 'section', action: 'none'},
    {i: 5, focus: 'gun', target: 'rivet', shot: 'medium', action: 'hit', actor: 'hand'}, {i: 6, focus: 'rivet', shot: 'section', action: 'squash'},
    {i: 7, focus: 'plane', shot: 'low', action: 'none'}],
};
const EXAMPLE = {
  sets: [{id: 'flight', stage: 'sky'}, {id: 'lab', stage: 'studio'}, {id: 'gate', stage: 'runway'}],
  props: [{id: 'jet', kind: 'airplane', set: 'gate'}, {id: 'comet', kind: 'airplane', set: 'flight'},
    {id: 'panel_sq', kind: 'panel', set: 'lab', shape: 'square'}, {id: 'panel_rd', kind: 'panel', set: 'lab', shape: 'round', place: 'on:panel_sq'}],
  beats: [{i: 1, focus: 'jet', shot: 'wide', action: 'none'}, {i: 2, focus: 'jet', shot: 'close', action: 'arrows'},
    {i: 3, focus: 'panel_sq', shot: 'overhead', action: 'flow'}, {i: 4, focus: 'panel_sq', shot: 'macro', action: 'crack'},
    {i: 5, focus: 'comet', shot: 'dutch', action: 'shake'}, {i: 6, focus: 'panel_sq', shot: 'medium', action: 'swap', target: 'panel_rd'}],
};

export function planPrompt(materials: readonly string[], assets: string[] = [], shape?: string): string {
  return `${shape && SHAPE_HINT[shape] ? `${SHAPE_HINT[shape]}\n` : ''}You storyboard a 3D explainer Short (9:16) rendered in Blender. Each "set" is a place on a stage; the camera flies between sets.
For the numbered narration lines choose the sets and props once, then for EVERY line: the prop on screen ("focus"), a shot, an action and who does it, so a viewer with the sound off sees exactly what the line (and its MUST SHOW note) says.
Stages: studio (clean product-shot backdrop: abstract demos, panels, parts), workshop (wooden workbench: small parts and hand tools), hangar (aircraft indoors), runway (airport outdoors), street (city road, people, manholes), mountain (rocky terrain, forest), cave (rock tunnel interior), sky (in flight above the clouds, no floor).
Prop kinds (real sizes are automatic): ${Object.keys(PROPS).join(', ')}. Tools a hand or person can hold: hammer, torch, rivet_gun, wrench. "panel" = a skin panel with a hole ("shape": square or round). "shaft" = an open hole going down under a manhole. ${assets.length ? `"asset" props need "asset": one of ${assets.join(', ')}.` : ''}
place: "row" (default, side by side), "on:<id>" (stands on top of it), "in:<id>" (inside it, or driven into it: a nail in a sheet, a person in a shaft), "under:<id>" (holds it up: springs under a building).
Materials (optional): ${materials.join(', ')}.
Shots: wide (whole place), medium, close, macro (extreme detail), overhead, low (looking up: big, heavy), section (cut-away showing the inside), dutch (tilted: danger). Never the same shot twice in a row.
Actions: ${PLAN_ACTIONS.join(', ')}. hit = the focus tool strikes "target"; swap = the focus disappears and "target" appears in its place; crack = a dark crack grows across the focus; sparks = a spark burst; arrows = force/air arrows push out of the focus; flow = force lines run across a panel and bend around its hole; pulse = swells and shrinks again; swell = grows and stays; fall = drops down through/off; roll = rolls away like a wheel; walk = the person walks.
The line's verb picks the action: slides/pops/works out -> slide_out, unscrews -> unscrew, cracks/splits -> crack, shakes/vibrates/rattles -> shake, heats/glows/melts -> glow, squashes/flattens -> squash, falls/collapses -> fall, lifts/rises -> lift, spins/twists -> spin, swells/expands -> swell, pushes/pressure/blast -> arrows, stress flows -> flow, welds -> sparks; "none" only for a line where nothing moves.
actor: "hand" = a gloved hand holds the focus tool (close-ups), "person" = a worker on the set does the action (wide/medium); default none.
also (optional): up to 3 more {"id", "action"} happening in the same line.
Rules: one set per real place (usually 2-5 sets; never more than 2 lines in a row in the same set: cut to another place, a second bench, a cutaway); compare variants (square vs round, before vs after) as two props side by side in the SAME set; a prop kind must really be that thing (no "device" for a crane, no "sheet" for a manhole cover); things you cannot model (labels, numbers, tags) are left out: show them with the action instead (heavy = low shot + fall); every set is used by at least one line; on:/in:/swap/hit only between props of the same set.
Output ONLY JSON in this form. Two examples from OTHER episodes (copy the form, not their sets or props):
"Why are planes riveted, not nailed?" ${JSON.stringify(EXAMPLE_RIVET)}
"Why are airplane windows round?" ${JSON.stringify(EXAMPLE)}`;
}

/** Verb in the line -> action / hero pose: the LLM often leaves a line static ("the nail backs out" with action none, "you sprint" idle).
 *  compilePlan fills only an empty action (none) / an idle pose; first match wins (specific before generic). hit/swap need a target: not here. */
export const VERB_ACTIONS: [RegExp, Action][] = [
  [/\bunscrew|\bscrew(s|ed)? (out|off)|\bthreads? back|\bbacks? off/, 'unscrew'],
  [/\b(slides?|slid|backs?|works?|worked|creeps?|shakes?) (out|loose)|\bpops? out|\bloosen|\bpulls? out/, 'slide_out'],
  [/\bcrack|\bsplit|\bfractur|\bbreaks?\b|\bsnaps?\b|\btears?\b/, 'crack'],
  [/\bsplash/, 'splash'],
  [/\bweld|\bsparks?\b|\bgrind/, 'sparks'],
  [/\bglow|\bred.hot|\bheats? up|\bmelts?\b|\bburns?\b|\bsizzl/, 'glow'],
  [/\bcool(s|ed)? (down|off)|\bfreez|\bquench/, 'cool'],
  [/\bsquash|\bflatten|\bcrush|\bcompress|\bsquish|\bpress(es|ed)? (down|flat)|\bmushroom/, 'squash'],
  [/\bswell|\bexpand|\binflat|\bballoon|\bbulg/, 'swell'],
  [/\bpuls|\bbreath|\bthrob|\bflex/, 'pulse'],
  [/\bfalls?\b|\bfell\b|\bdrops? (off|out|down|away)|\bcollaps|\btopple|\bsinks?\b|\btumbl|\bplung/, 'fall'],
  [/\blifts?\b|\braises?\b|\bhoist|\bpicks? up|\brises?\b/, 'lift'],
  [/\brolls?\b|\brolling/, 'roll'],
  [/\bspins?\b|\brotat|\btwist|\bturns? (round|around)|\bwhirl/, 'spin'],
  [/\btilts?\b|\bleans?\b|\btips? over|\bbends?\b/, 'tilt'],
  [/\bopens?\b|\bswings? open/, 'open'],
  [/\bpush|\bpressure|\bblast|\bexplod|\bpuffs?\b|\bblows? out/, 'arrows'],
  [/\bstress|\bforces? (run|flow)|\bflows?\b|\bload (runs|spreads)/, 'flow'],
  [/\bshak|\bvibrat|\brattl|\bwobbl|\bjitter|\btrembl|\bbuzz/, 'shake'],
  [/\bappears?\b|\bpops? up|\bshows? up|\bemerg/, 'appear'],
  [/\bvanish|\bdisappear/, 'vanish'],
  [/\bgrows?\b|\bbuilds? up/, 'grow'],
  [/\bwalks?\b|\bstroll/, 'walk'],
  [/\bdrives?\b|\bspeeds? (off|away)/, 'drive'],
  [/\bflies\b|\bfly\b|\btakes? off/, 'fly'],
];
export const VERB_POSES: [RegExp, keyof typeof HERO_POSES][] = [
  [/\bfalls?\b|\bfell\b|\btrip|\blands?\b|\bcrash|\btumbl|\bslips?\b/, 'fall'],
  [/\bjump|\bleap|\bhops?\b|\bdives?\b|\bvault/, 'jump'],
  [/\bruns?\b|\bsprint|\brush|\bdash|\bchase|\bflee/, 'run'],
  [/\bpunch|\bsmash|\bkicks?\b|\bslaps?\b|\bhits?\b/, 'punch'],
  [/\bwalks?\b|\bstroll|\bsneak|\bsteps?\b/, 'walk'],
  [/\bwork|\bfix|\bpedal|\bcook|\btyp(e|ing)|\bdigs?\b|\bscrub|\brepair/, 'work'],
];
/** a negated verb ("it can't fall in", "nothing snaps") and a hook question ("...from a nuclear blast?") show no action */
const asserted = (text: string) => text.toLowerCase().replace(/\b(can't|cannot|won't|doesn't|don't|didn't|never|not|no|nothing|without)\s+(\w+\s+)?\w+/g, ' ');
export const VERB_GAGS: [RegExp, Gag][] = [
  [/\bflatten|\bsquash|\bpancake|\bcrush/, 'squash'],
  [/\bexplod|\bboom\b|\bblows? up|\bblast|\bkaboom/, 'boom'],
  [/\blaunch|\bcatapult|\bshoots? (you )?(up|into the sky)|\brocket/, 'launch'],
  [/\bfreez|\bshiver|\bcold\b|\bicy|\bshak(e|ing) with/, 'shiver'],
  [/\bdizzy|\bseeing stars|\bknocked out|\bbonk/, 'dizzy'],
  [/\bspin|\bwhirl|\btwirl|\btornado/, 'spin'],
];
const firstVerb = <T>(table: [RegExp, T][], text: string) => { const t = asserted(text); return table.find(([re]) => re.test(t))?.[1]; };
export const verbAction = (text: string) => /\?\s*$/.test(text.trim()) ? undefined : firstVerb(VERB_ACTIONS, text);
/** the plan line with its empty action / idle pose filled from the narration's verb (a hero line: only his pose, not his prop's action) */
function withVerbs(b: Plan['beats'][number], line: string, see = ''): Plan['beats'][number] {
  const text = /\?\s*$/.test(line.trim()) ? see : `${line} ${see}`; // a hook question: only its MUST SHOW note counts
  const action = b.action === 'none' && b.focus !== 'hero' ? (text.trim() ? verbAction(text) : undefined) ?? 'none' : b.action;
  if (!b.hero) return {...b, action};
  return {...b, action, hero: {...b.hero, pose: b.hero.pose === 'idle' ? firstVerb(VERB_POSES, text) ?? 'idle' : b.hero.pose, gag: b.hero.gag ?? firstVerb(VERB_GAGS, text)}};
}

/** the prop a line is about (its set is where the camera goes): the focus, or where the hero is when the camera frames him */
const beatProp = (b: Plan['beats'][number]) => b.focus === 'hero' && b.hero ? b.hero.near : b.focus;

/** Plan problems the LLM should fix (sent back on the retry); an empty list = usable. */
export function lintPlan(plan: Plan, lines: {text?: string; see?: string}[] = []): string[] {
  const set = new Map(plan.props.map(p => [p.id, p.set])), err: string[] = [];
  for (let i = 1; i <= lines.length; i++) if (!plan.beats.some(b => b.i === i)) err.push(`line ${i} has no beat: answer one beat per narration line`);
  for (const p of plan.props) {
    if (!plan.sets.some(s => s.id === p.set)) err.push(`prop ${p.id}: unknown set ${p.set}`);
    const base = p.place?.match(/^(on|in|under):(.+)$/)?.[2];
    if (base && set.get(base) !== p.set) err.push(`prop ${p.id}: ${p.place} must name a prop of its own set ${p.set}`);
  }
  for (const s of plan.sets) if (!plan.beats.some(b => set.get(beatProp(b)) === s.id)) err.push(`set ${s.id} is never the focus of a line: drop it or use it`);
  for (const b of plan.beats) {
    if (b.hero && !set.has(b.hero.near)) err.push(`line ${b.i}: hero.near ${b.hero.near} is not a prop`);
    if (b.focus === 'hero' && !b.hero) err.push(`line ${b.i}: focus "hero" needs "hero": {pose, near}`);
    else if (!set.has(beatProp(b))) err.push(`line ${b.i}: focus ${b.focus} is not a prop`);
    if (['hit', 'swap'].includes(b.action) && !(b.target && set.get(b.target) === set.get(b.focus))) err.push(`line ${b.i}: ${b.action} needs "target", a prop of the same set`);
  }
  // variety rule (user): every line a different shot, and no place holds the camera for more than 2 lines in a row
  plan.beats.forEach((b, k) => {
    const p = plan.beats[k - 1], s = set.get(beatProp(b));
    if (p && b.shot === p.shot && b.shot !== 'section') err.push(`line ${b.i}: shot ${b.shot} repeats line ${p.i}: pick another shot`);
    if (b.hero?.gag && plan.beats.slice(Math.max(0, k - 3), k).some(q => q.hero?.gag === b.hero!.gag)) err.push(`line ${b.i}: gag ${b.hero.gag} was used 3 lines ago or less: pick another gag`);
    if (k >= 2 && s && plan.beats.slice(k - 2, k).every(q => set.get(beatProp(q)) === s)) err.push(`line ${b.i}: third line in a row in set ${s}: move one line to another set (a second place / a cutaway)`);
  });
  return err;
}

const r = (x: number) => Math.round(x * 1000) / 1000;
type V3 = [number, number, number];
/** a worker's clip per action (Quaternius rigs in scripts/blender/assets.json) */
const TOOL_ANIM: Partial<Record<Action, [string, string]>> = {hit: ['man', 'Man_SwordSlash'], lift: ['person', 'PickUp'], walk: ['man', 'Man_Walk'], roll: ['man', 'Man_Walk'], shake: ['person', 'RecieveHit'], tilt: ['person', 'PickUp']};
const CUTTABLE = new Set(['box', 'sheet', 'panel', 'mountain', 'building', 'cylinder', 'nail', 'screw', 'rivet', 'shaft']);
/** framing per shot: preset + how much of the frame width the subject fills */
const FILL: Record<Shot, {lens: number; frac: number; yaw: number; pitch: number}> = {
  wide: {lens: 28, frac: 0.35, yaw: -38, pitch: 18}, medium: {lens: 50, frac: 0.6, yaw: -28, pitch: 12}, close: {lens: 85, frac: 0.85, yaw: -18, pitch: 10},
  macro: {lens: 100, frac: 1.4, yaw: -10, pitch: 6}, overhead: {lens: 35, frac: 0.6, yaw: -10, pitch: 70}, low: {lens: 35, frac: 0.5, yaw: -30, pitch: -10},
  section: {lens: 85, frac: 0.75, yaw: 0, pitch: 2}, dutch: {lens: 40, frac: 0.55, yaw: 25, pitch: 10},
};
/** a line that repeats the previous line's shot gets this one instead (section stays: the cutaway is the point; its yaw swings below) */
const SHOT_ALT: Record<Shot, Shot> = {wide: 'low', medium: 'dutch', close: 'macro', macro: 'close', overhead: 'medium', low: 'medium', section: 'section', dutch: 'medium'};
/** per-beat key light, cycled so no two beats in a row share one (user: every beat a different light); strength x the world's sun */
export const LIGHTS = [
  {sun_elevation: 24, sun_rotation: 140, sun_strength: 1, sun_color: [1, 0.86, 0.68]},   // warm late afternoon from the front left
  {sun_elevation: 55, sun_rotation: 215, sun_strength: 1.1, sun_color: [1, 0.97, 0.93]}, // high white noon from the right
  {sun_elevation: 12, sun_rotation: 330, sun_strength: 0.8, sun_color: [1, 0.68, 0.42]}, // low back light: rims, long shadows towards the camera
  {sun_elevation: 35, sun_rotation: 70, sun_strength: 0.7, sun_color: [0.8, 0.88, 1]},   // cool overcast side light
] as const;

/** Plan + beat timing -> a validated build.py spec without framing repeats. */
export function compilePlan(plan: Plan, beats: {start: number; end: number; text: string; see?: string}[], materials: readonly string[], o: {cutSec?: number} = {}): Spec {
  const props = plan.props.filter((p, k) => plan.props.findIndex(q => q.id === p.id) === k);
  let sets = plan.sets.filter((s, k) => plan.sets.findIndex(q => q.id === s.id) === k);
  for (const p of props) if (!sets.some(s => s.id === p.set)) p.set = sets[0].id;
  const focused = new Set(plan.beats.map(b => props.find(p => p.id === beatProp(b))?.set ?? props[0].set));
  sets = sets.filter(s => focused.has(s.id)); // a set no line looks at is not built
  for (const p of props.splice(0)) if (focused.has(p.set)) props.push(p);
  for (const p of props) p.shape ??= /square/.test(p.id) ? 'square' : /round|circle/.test(p.id) ? 'round' : undefined;
  for (const p of props) if (p.kind === 'manhole' && !p.place) { // a cover sits in the hole of its shape
    const sh = props.find(q => q.kind === 'shaft' && q.set === p.set && (q.shape ?? 'round') === (p.shape ?? 'round') && !props.some(c => c.place === `on:${q.id}`));
    if (sh) p.place = `on:${sh.id}`;
  }
  const byId = new Map(props.map(p => [p.id, p]));
  const P = (pid: string) => PROPS[byId.get(pid)!.kind];
  const section = new Set(plan.beats.filter(b => b.shot === 'section').map(b => (byId.get(b.focus) ?? props[0]).set));
  // ---- layout: per set a row of props on its stage; sets far apart along -Y
  const pos: Record<string, V3> = {}, stageW: Record<string, number> = {}, setY: Record<string, number> = {}, grow: Record<string, number> = {};
  let y = 0, prevW = 0;
  for (const s of sets) {
    const rel = (p: Plan['props'][number]) => { const m = p.place?.match(/^(on|in|under):(.+)$/); return m && byId.has(m[2]) && m[2] !== p.id ? {how: m[1], base: m[2]} : null; };
    const mine = props.filter(p => p.set === s.id), row = mine.filter(p => !rel(p) || rel(byId.get(rel(p)!.base)!));
    let x = 0; const xs: Record<string, number> = {};
    for (const p of row) { const w = PROPS[p.kind].w * 1.4; xs[p.id] = x + w / 2; x += w; }
    const W = Math.max(x * 1.3, ...mine.map(p => Math.max(PROPS[p.kind].h * 3, PROPS[p.kind].w * 1.4)), plan.hero ? 6 : 0); // the character needs room to act
    y -= prevW ? 15 * (prevW + W) : 0; prevW = W; stageW[s.id] = W; setY[s.id] = y;
    const tallest = Math.max(0, ...mine.filter(p => p.place !== 'air').map(p => PROPS[p.kind].h));  // 'air' clears the set's tallest prop
    for (const p of row) pos[p.id] = [r(xs[p.id] - x / 2), y, p.place === 'air' ? r(Math.max(6, tallest + 4) + PROPS[p.kind].h) : 0];
    const stacked = mine.filter(q => !row.includes(q)).sort((a, b) => Number(rel(b)!.how === 'under') - Number(rel(a)!.how === 'under'));
    for (const p of stacked) {  // under: first (it lifts the base), then on: / in: (one level is enough)
      const {how, base} = rel(p)!, bp = pos[base], bh = byId.get(base)!.kind === 'shaft' ? 0 : P(base).h;
      if (how === 'under') { // a spring under a building: sized to the base (giant springs), the base rides on top
        grow[p.id] = Math.max(1, (bh * 0.15) / PROPS[p.kind].h); pos[p.id] = [bp[0], bp[1], bp[2]]; bp[2] = r(bp[2] + PROPS[p.kind].h * grow[p.id]); continue;
      }
      const h = PROPS[p.kind].h, big = ['mountain', 'building', 'cabin', 'box'].includes(byId.get(base)!.kind) && h < bh;
      if (how === 'in' && big && !section.has(s.id)) { pos[p.id] = [r(bp[0] + P(base).w * 0.3), r(bp[1] - P(base).w * 0.6), bp[2]]; continue; } // inside an opaque thing without a cutaway = invisible: stand in front
      pos[p.id] = [bp[0], bp[1], r(how === 'on' ? bp[2] + bh : big ? bp[2] + bh * 0.05 : bp[2] + bh - h * 0.7)];
    }
  }
  // ---- objects
  const objects: SpecObject[] = [];
  for (const s of sets) if (s.stage !== 'sky') objects.push({id: `${s.id}_stage`, part: 'stage', preset: s.stage, size: [r(stageW[s.id]), r(stageW[s.id] * 0.7)], loc: [0, setY[s.id], 0], ...(section.has(s.id) && ['street', 'hangar', 'workshop', 'runway'].includes(s.stage) ? {cut: true} : {})}); // solid floors only: a cut terrain surface shows sky
  const mat = (p: Plan['props'][number]) => (materials.includes(p.material ?? '') ? p.material : matVariant(p.kind, p.id)) as SpecObject['material'];
  for (const p of props) {
    const {w, h} = PROPS[p.kind], [px, py, pz] = pos[p.id];
    const base = {id: p.id, loc: [px, py, pz] as V3, material: mat(p), ...(section.has(p.set) && CUTTABLE.has(p.kind) ? {cut: true} : {}), ...(grow[p.id] ? {scale: r(grow[p.id])} : {})};
    const at = (dz: number): V3 => [px, py, r(pz + dz)];
    switch (p.kind) {
      case 'nail': case 'screw': objects.push({...base, part: p.kind, radius: r(h / 9), length: h}); break;
      case 'nut': objects.push({...base, part: 'nut', radius: w / 2, length: h, bevel: r(h * 0.06)}); break;
      case 'rivet': objects.push({...base, part: 'rivet', radius: r(h / 5), length: r(h * 0.6)}); break;
      case 'hammer': objects.push({...base, part: 'hammer', radius: r(h / 24), length: h, bevel: r(h / 200)}); break;
      case 'torch': objects.push({...base, part: 'torch', radius: r(h / 16), length: r(h / 2), loc: at(h * 0.1)}); break;
      case 'rivet_gun': objects.push({...base, part: 'rivet_gun', radius: r(h / 8), length: h, loc: at(h * 0.05)}); break;
      case 'wrench': objects.push({...base, part: 'wrench', radius: 0.02, length: 0.22, loc: at(0.005)}); break;
      case 'spring': objects.push({...base, part: 'spring', radius: w / 2, length: h, turns: 6, thickness: r(h / 25)}); break;
      case 'door': objects.push({...base, part: 'door', radius: h / 2, thickness: r(h / 8), loc: [r(px - h / 2), py, r(pz + h / 2)]}); break;
      case 'building': objects.push({...base, part: 'building', size: [w, w * 0.8, h]}); break;
      case 'mountain': objects.push({...base, part: 'mountain', color: [0.3, 0.27, 0.25], size: [w, w * 0.7, h], peak: 1.4, roughness: 0.03, loc: [px, r(py + h), r(pz - h * 0.05)]}); break;
      case 'airplane': objects.push({...base, part: 'airplane', length: 38, loc: at(sets.find(s => s.id === p.set)!.stage === 'sky' ? 0 : 3.4)}); break; // 3.4 m: on its gear
      case 'tree': objects.push({...base, part: 'tree', radius: w / 2, length: h}); break;
      case 'box': objects.push({...base, part: 'box', size: [w, w, h], loc: at(h / 2), bevel: r(h * 0.04)}); break;
      case 'cylinder': objects.push({...base, part: 'cylinder', radius: w / 2, length: h}); break;
      case 'sphere': objects.push({...base, part: 'sphere', radius: h / 2, loc: at(h / 2)}); break;
      case 'sheet': objects.push({...base, part: 'box', size: [w, r(w * 0.66), h], loc: at(h / 2), bevel: r(h * 0.1)}); break;
      case 'panel': {
        const sq = p.shape === 'square', hole = r(w * 0.12);
        objects.push({...base, part: 'box', size: [w, r(w * 0.7), h], loc: at(h / 2), bevel: r(h * 0.15), ...(sq ? {} : {holes: [[0, 0]], hole_radius: hole})});
        if (sq) objects.push({id: `${p.id}_cut`, part: 'box', size: [hole * 2, hole * 2, h * 4], loc: at(h / 2), carve: p.id});
        break;
      }
      case 'pipe': objects.push({...base, part: 'cylinder', radius: h / 2, length: w, rot: [0, 90, 0], loc: [r(px - w / 2), py, r(pz + h / 2)]}); break;
      case 'barrel': objects.push({...base, part: 'cylinder', radius: w / 2, length: h, bevel: 0.02}); break;
      case 'beam': objects.push({...base, part: 'box', size: [w, 0.2, h], loc: at(h / 2), bevel: 0.01}); break; // a steel girder lying on the floor
      case 'wall': objects.push({...base, part: 'box', size: [w, 0.3, h], loc: at(h / 2), bevel: 0.01}); break;
      case 'device': objects.push({...base, part: 'device', device: 'phone', size: [w, r(w / 9), h]}); break;
      case 'drawer': objects.push({...base, part: 'drawer', size: [w, r(w * 0.8), h]}); break;
      case 'cabin': objects.push({...base, part: 'cabin', size: [6, 4.5, 2.6], material: p.material === 'foil' ? 'foil' : undefined}); break;
      case 'smoke': objects.push({...base, part: 'smoke', radius: w / 2, length: h * 2.5, density: 2.5, color: [0.9, 0.88, 0.85], loc: [px, r(py + w * 3), pz]}); break;
      case 'manhole': objects.push({...base, part: 'manhole', radius: w / 2, thickness: h, shape: p.shape ?? 'round', loc: at(0.002)}); break;
      case 'shaft': { // an open hole down through the stage floor
        const st = objects.find(x => x.id === `${p.set}_stage`);
        objects.push({...base, part: 'shaft', radius: r(w / 2 - 0.03), length: 3, shape: p.shape ?? 'round', loc: at(0)});
        if (st) (st.holes ??= []).push([px, r(py - setY[p.set]), r(w / 2 - 0.03), p.shape === 'square' ? 1 : 0]);
        break;
      }
      case 'person': case 'asset': objects.push({...base, part: 'asset', asset: p.kind === 'person' ? (p.asset ?? 'man') : (p.asset ?? 'crate'), material: undefined, rot: [0, 0, 20]}); break;
      case 'arrow': objects.push({...base, part: 'arrow', radius: r(w * 0.3), length: w, loc: at(h)}); break;
      case 'bike': objects.push({...base, part: 'bicycle', radius: r(h / 2.3), color: p.color ?? [0.95, 0.4, 0.65]}); break;
      case 'crowd': objects.push({...base, part: 'crowd', size: [w, r(w * 0.4)], count: 14}); break;
      case 'splash': objects.push({...base, part: 'splash', radius: r(w / 3), length: h}); break;
      case 'gauge': // dial facing the camera at eye height + its needle (the 'needle' action swings it into the red)
        objects.push({...base, part: 'gauge', radius: w / 2, loc: at(1)}, {id: `${p.id}_needle`, part: 'box', material: 'paint_white', color: [0.85, 0.05, 0.05], size: [r(w * 0.04), r(w * 0.02), r(w * 0.4)], loc: [px, r(py - w * 0.2), r(pz + 1)], rot: [0, -100, 0]}); break;
      case 'sign': objects.push({...base, part: 'text', text: p.text ?? '?', radius: h, color: p.color ?? [1, 0.85, 0.1], loc: at(h * 1.5)}); break;
      case 'phone': case 'card': { // an upright slab with words on its face (phone lock screen, passport, ticket): inserts
        const ph_ = p.kind === 'phone';
        objects.push({...base, part: 'box', size: [w, r(w * 0.12), h], material: ph_ ? 'dark_metal' : 'paint_white', color: p.color ?? (ph_ ? undefined : [0.5, 0.06, 0.08]), loc: at(h / 2), bevel: r(w * 0.08)});
        if (ph_) objects.push({id: `${p.id}_screen`, part: 'box', material: 'paint_white', color: [0.02, 0.05, 0.16], size: [r(w * 0.88), r(w * 0.02), r(h * 0.9)], loc: [px, r(py - w * 0.07), r(pz + h / 2)]});
        if (p.text) objects.push({id: `${p.id}_text`, part: 'text', text: p.text, radius: r(w * (ph_ ? 0.2 : 0.16)), color: ph_ ? [1, 1, 1] : [0.95, 0.8, 0.3], loc: [px, r(py - w * 0.09), r(pz + h * (ph_ ? 0.62 : 0.5))]});
        break;
      }
      default: if ('asset' in PROPS[p.kind]) objects.push({...base, part: 'asset', asset: (PROPS[p.kind] as {asset: string}).asset, material: undefined, ...(p.turn ? {rot: [0, 0, p.turn]} : {})});
    }
  }
  const obj = (oid: string) => objects.find(x => x.id === oid);
  const top = (pid: string) => pos[pid][2] + (P(pid) === PROPS.airplane ? 6 : P(pid).h);
  // ---- the recurring character (comedy track): one rigged asset that every hero line moves and poses
  const hero = plan.hero, rideBy: Record<string, V3> = {}, heroStates = new Set<string>();
  let heroPos: V3 | undefined, heroTurn = 0, heroPose = '';
  if (hero) {
    const states = [...new Set(plan.beats.flatMap(b => b.hero?.state ?? []))];
    objects.push({id: 'hero', part: 'asset', asset: hero.asset ?? 'human', anim: 'Idle', loc: [0, 0, 0], ...(states.length ? {props: states} : {})});
  }
  const heroAt = (hb: NonNullable<Plan['beats'][number]['hero']>, at: Record<string, V3>): V3 => {
    const [px, py, pz] = at[hb.near], {w: pw} = P(hb.near);
    switch (hb.how ?? 'beside') {
      case 'on': return [px, py, r(top(hb.near))];
      case 'in': return [px, py, r(pz + P(hb.near).h * 0.25)];
      case 'hang': return [px, py, r(pz - 1.9)];
      case 'swim': return [r(px - pw / 2 - 1), r(py - 0.5), -1.1]; // shoulders out of the water next to it
      case 'front': return [px, r(py - Math.max(pw, 1) * 0.7), pz];
      default: return [r(px - pw / 2 - 0.5), r(py - 0.3), pz];
    }
  };
  // ---- beats
  const out: SpecBeat[] = [], hidden = new Set<string>(), seen = new Set<string>(), off = new Set<string>(), actors = new Map<string, string>();
  let sectionOn = false, prevFocus = '', prevShot = '';
  const firstUse = (oid: string, a: Action) => { if (['appear', 'drop', 'grow'].includes(a) && !seen.has(oid)) hidden.add(oid); seen.add(oid); };
  for (let k = 0; k < beats.length; k++) {
    const pb = withVerbs(plan.beats.find(b => b.i === k + 1) ?? plan.beats[Math.min(k, plan.beats.length - 1)], beats[k].text, beats[k].see);
    const heroOn = !!hero && !!pb.hero && byId.has(pb.hero.near), heroFocus = heroOn && pb.focus === 'hero';
    const focus = heroFocus ? pb.hero!.near : byId.has(pb.focus) ? pb.focus : props[0].id, fp = byId.get(focus)!;
    const g = grow[focus] ?? 1; // giant springs under a building: frame them at their grown size
    let w: number = P(focus).w * g, h: number = P(focus).h * g, [fx, fy, fz] = pos[focus], heroSplash = false;
    const acts: NonNullable<SpecBeat['actions']> = [];
    const add = (oid: string, a: Action, tgt?: string) => {
      if (off.has(oid) && !['appear', 'drop', 'grow'].includes(a)) acts.push({id: oid, do: 'show', at: [0, 0.02]}); // swapped/hidden earlier, needed again
      off.delete(oid);
      if (['vanish', 'hide'].includes(a)) off.add(oid);
      firstUse(oid, a);
      const op = byId.get(oid), ph = op ? PROPS[op.kind].h : h, loc = obj(oid)?.loc ?? [fx, fy, fz], fxId = `${oid}_fx${k + 1}`;
      const size = op ? Math.max(PROPS[op.kind].w, PROPS[op.kind].h) : w;
      const tz = op ? top(oid) : fz + h;
      switch (a) {
        case 'appear': acts.push({id: oid, do: 'show', at: [0.1, 0.12]}, {id: oid, do: 'appear', at: [0.12, 0.45]}); break;
        case 'grow': acts.push({id: oid, do: 'show', at: [0.1, 0.12]}, {id: oid, do: 'grow', axis: 'z', at: [0.12, 0.6]}); break;
        case 'drop': acts.push({id: oid, do: 'show', at: [0.08, 0.1]}, {id: oid, do: 'move', to: loc, at: [0.1, 0.4]}); break;
        case 'vanish': acts.push({id: oid, do: 'vanish', at: [0.15, 0.5]}, {id: oid, do: 'hide', at: [0.5, 0.52]}); break;
        case 'hide': acts.push({id: oid, do: 'hide', at: [0.8, 0.85]}); break;
        case 'fall': acts.push({id: oid, do: 'move', by: [0, 0, r(-Math.max(ph * 6, 1.5))], at: [0.2, 0.8]}, {id: oid, do: 'rotate', by: [35, 0, 0], at: [0.2, 0.8]}); break;
        case 'lift': acts.push({id: oid, do: 'move', by: [0, 0, r(Math.max(ph, size * 0.6))], at: [0.15, 0.7]}); break;
        case 'slide_out': acts.push({id: oid, do: 'loosen', by: [0, 0, r(ph * 0.7)], turns: 0.4, wobble: 6, amount: r(ph * 0.03), at: [0.1, 0.9]}); break;
        case 'spin': acts.push({id: oid, do: 'spin', turns: 2, at: [0.1, 0.9]}); break;
        case 'unscrew': acts.push({id: oid, do: 'loosen', turns: -3, by: [0, 0, r(ph * 0.5)], wobble: 3, amount: r(ph * 0.015), at: [0.1, 0.9]}); break;
        case 'squash': acts.push({id: oid, do: 'squash', amount: 0.4, at: [0.2, 0.8]}); break;
        case 'glow': acts.push({id: oid, do: 'color', to: [0.9, 0.08, 0.03], at: [0.1, 0.5]}, {id: oid, do: 'glow', to: 6, at: [0.1, 0.5]}); break;
        case 'cool': acts.push({id: oid, do: 'cool', at: [0.1, 0.8]}); break;
        case 'open': acts.push({id: oid, do: 'open', amount: -100, at: [0.15, 0.85]}); break;
        case 'tilt': acts.push({id: oid, do: 'rotate', by: [0, 70, 0], at: [0.15, 0.7]}); break;
        case 'roll': { // tips onto its side (axis along Y), rolls along +X on its radius; framed on its path, later lines find it there
          const by: V3 = [r(size * 4), 0, r(op ? PROPS[op.kind].w / 2 : size / 2)];
          acts.push({id: oid, do: 'rotate', by: [90, 0, 0], at: [0.05, 0.2]}, {id: oid, do: 'move', by, at: [0.2, 0.9]}, {id: oid, do: 'spin', axis: 'y', turns: 2, at: [0.2, 0.9]});
          if (pos[oid]) pos[oid] = [r(pos[oid][0] + by[0]), pos[oid][1], pos[oid][2]]; break;
        }
        case 'pulse': for (const [u0, u1, s] of [[0.1, 0.3, 1.15], [0.3, 0.5, 1], [0.5, 0.7, 1.15], [0.7, 0.9, 1]] as const) acts.push({id: oid, do: 'scale', to: s, at: [u0, u1]}); break;
        case 'swell': acts.push({id: oid, do: 'scale', to: 1.15, at: [0.15, 0.7]}); break;
        case 'shake': {
          acts.push({id: oid, do: 'shake', amount: r(size * 0.02), at: [0.08, 0.92]});
          objects.push({id: fxId, part: 'shakelines', material: 'paint_white', radius: r(size * 0.7), thickness: r(size * 0.025), loc: [loc[0], loc[1], r(loc[2] + ph / 2)], hidden: true});
          acts.push({id: fxId, do: 'show', at: [0.08, 0.1]}, {id: fxId, do: 'shake', amount: r(size * 0.03), at: [0.1, 0.9]}, {id: fxId, do: 'hide', at: [0.95, 0.97]}); break;
        }
        case 'sparks': case 'hit': {
          if (a === 'hit' && tgt && byId.has(tgt) && op && 'tool' in PROPS[op.kind] && pb.actor !== 'person') {  // tool lies above the target and strikes it twice
            const tp = pos[tgt], tt = top(tgt), L = PROPS[op.kind].h, rr = L / 24;
            const o2 = obj(oid)!; o2.rot = [0, 90, 0]; o2.loc = [r(tp[0] - L - rr * 0.2), tp[1], r(tt + rr * 4.4 + rr * 0.3)];
            for (const [u0, u1, deg] of [[0.1, 0.3, 60], [0.3, 0.4, 90], [0.5, 0.7, 60], [0.7, 0.8, 90]] as const) acts.push({id: oid, do: 'rotate', to: [0, deg, 0], at: [u0, u1]});
            if (byId.get(tgt)!.kind === 'nail') acts.push({id: tgt, do: 'move', by: [0, 0, r(-P(tgt).h * 0.3)], at: [0.4, 0.8]});
          }
          if (a === 'sparks' || op?.kind === 'torch') {
            objects.push({id: fxId, part: 'sparks', radius: r(size * 0.8), count: 50, loc: [loc[0], loc[1], r(op?.kind === 'torch' ? loc[2] : tz)], hidden: true});
            acts.push({id: fxId, do: 'show', at: [0.12, 0.14]}, {id: fxId, do: 'spin', turns: 3, at: [0.14, 0.9]}, {id: fxId, do: 'hide', at: [0.9, 0.92]});
          }
          break;
        }
        case 'crack': {
          const len = r(size * 0.45), hole = op?.kind === 'panel' ? size * 0.12 : 0; // a panel cracks out of its hole's corner
          objects.push({id: fxId, part: 'crack', material: 'crack', radius: r(len * 0.06), length: len, thickness: r(len * 0.03), branches: 2, anchor: 'start', depth: 1, loc: [r(loc[0] + (hole || -size * 0.1)), r(loc[1] + (hole || -size * 0.05)), r(tz + 0.001)], rot: [0, 0, hole ? 40 : 25], hidden: true});
          acts.push({id: fxId, do: 'show', at: [0.1, 0.12]}, {id: fxId, do: 'grow', axis: 'x', at: [0.12, 0.6]}); break;
        }
        case 'flow': {
          const sq = op?.shape === 'square';
          objects.push({id: fxId, part: 'flowlines', material: 'paint_blue', color: [0.1, 0.3, 0.85], radius: r(size * 0.12), length: r(size * 0.95), thickness: r(size * 0.005), count: 12, spacing: r(size * 0.05), shape: sq ? 'square' : 'round', loc: [loc[0], loc[1], r(tz + 0.002)], hidden: true});
          acts.push({id: fxId, do: 'show', at: [0.1, 0.12]}, {id: fxId, do: 'grow', axis: 'x', at: [0.12, 0.6]}, {id: fxId, do: 'hide', at: [0.97, 0.99]}); break;
        }
        case 'arrows': {
          for (const [j, deg] of [0, 90, 180, 270].entries()) {
            const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180), d0 = size * 0.6;
            objects.push({id: `${fxId}_${j}`, part: 'arrow', radius: r(size * 0.12), length: r(size * 0.35), thickness: r(size * 0.04), rot: [0, 0, deg], loc: [r(loc[0] + c * d0), r(loc[1] + s * d0), r(loc[2] + ph / 2)], hidden: true});
            acts.push({id: `${fxId}_${j}`, do: 'show', at: [0.1, 0.12]}, {id: `${fxId}_${j}`, do: 'move', by: [r(c * size * 0.3), r(s * size * 0.3), 0], at: [0.12, 0.8]}, {id: `${fxId}_${j}`, do: 'hide', at: [0.95, 0.97]});
          }
          break;
        }
        case 'swap': if (tgt && byId.has(tgt)) { if (!seen.has(tgt)) hidden.add(tgt); seen.add(tgt); off.add(oid); off.delete(tgt); acts.push({id: oid, do: 'hide', at: [0.3, 0.32]}, {id: tgt, do: 'show', at: [0.3, 0.32]}); } break;
        case 'walk': acts.push({id: oid, do: 'move', by: [r(size * 2), 0, 0], at: [0.1, 0.9]}); break;
        case 'drive': case 'fly': { // vehicles: along +X (fly also climbs); a hero on/in/under it rides along; later lines find it where it stopped
          const by: V3 = a === 'fly' ? [r(size * 1.2), 0, r(size * 0.3)] : [r(size * 1.5), 0, 0];
          acts.push({id: oid, do: 'move', by, at: [0.1, 0.9]}); rideBy[oid] = by; if (pos[oid]) pos[oid] = [r(pos[oid][0] + by[0]), pos[oid][1], r(pos[oid][2] + by[2])]; break;
        }
        case 'splash': {
          if (heroFocus && oid === focus) { heroSplash = true; break; } // splashes where the hero lands (below)
          const sz = Math.max(size, 1);
          objects.push({id: fxId, part: 'splash', radius: r(sz * 0.4), length: r(sz), loc: [loc[0], loc[1], loc[2]], hidden: true});
          acts.push({id: fxId, do: 'show', at: [0.1, 0.12]}, {id: fxId, do: 'appear', at: [0.12, 0.4]}, {id: fxId, do: 'hide', at: [0.95, 0.97]}); break;
        }
        case 'needle': if (obj(`${oid}_needle`)) acts.push({id: `${oid}_needle`, do: 'rotate', to: [0, 110, 0], at: [0.15, 0.7]}); break;
        default: break;
      }
    };
    if (section.has(fp.set) && (pb.shot === 'section') !== sectionOn) { sectionOn = !sectionOn; acts.push({id: 'section', do: 'move', to: [0, sectionOn ? fy : -1e6, 0], at: [0, 0.2]}); }
    const pos0 = {...pos}; // where things stand at the line's start (a drive moves pos)
    add(focus, pb.action, pb.target);
    { // a focus that drives/flies away is framed on the middle of its path (the ferry left an empty sea at 60 %)
      const d = pos[focus].map((v, j) => v - pos0[focus][j]), len = Math.hypot(...d);
      if (len > 0) { [fx, fy, fz] = [r(fx + d[0] / 2), r(fy + d[1] / 2), r(fz + d[2] / 2)]; w += len * 0.5; }
    }
    for (const x of pb.also ?? []) if (byId.has(x.id)) add(x.id, x.action, pb.target);
    // the recurring character (comedy): teleports to this line's spot at its first frame (the camera whips between sets), plays the pose,
    // keeps every state prop once added, rides a vehicle he is on/in/under
    if (heroOn) {
      const hb = pb.hero!, start = heroAt(hb, pos0), heroObj = obj('hero')!;
      if (!heroPos) { heroObj.loc = start; heroObj.anim = HERO_POSES[hb.pose]; heroPose = hb.pose; heroTurn = hb.turn ?? 0; if (heroTurn) heroObj.rot = [0, 0, heroTurn]; }
      else if (start.some((v, j) => Math.abs(v - heroPos![j]) > 1e-3) || (hb.turn ?? 0) !== heroTurn) {
        heroTurn = hb.turn ?? 0; acts.push({id: 'hero', do: 'place', to: start, rot: [0, 0, heroTurn], at: [0, 0.01]});
      }
      if (hb.pose !== heroPose) { heroPose = hb.pose; acts.push({id: 'hero', do: 'play', anim: HERO_POSES[hb.pose], at: [0.01, 0.03]}); }
      for (const s of hb.state ?? []) if (!heroStates.has(s)) { heroStates.add(s); acts.push({id: `hero_${s}`, do: 'show', at: [0, 0.02]}); }
      const ride = ['on', 'in', 'hang'].includes(hb.how ?? '') ? rideBy[hb.near] : undefined, g = hb.go ?? [0, 0, 0];
      const go: V3 = [r(g[0] + (ride?.[0] ?? 0)), r(g[1] + (ride?.[1] ?? 0)), r(g[2] + (ride?.[2] ?? 0))];
      if (hb.arc) {
        const half = (u: number): V3 => [r(go[0] / 2), r(go[1] / 2), r(go[2] / 2 + u)];
        acts.push({id: 'hero', do: 'move', by: half(hb.arc), at: [0.05, 0.45]}, {id: 'hero', do: 'move', by: half(-hb.arc), at: [0.45, 0.85]});
      } else if (go.some(v => v)) acts.push({id: 'hero', do: 'move', by: go, at: ride ? [0.1, 0.9] : [0.05, 0.95]});
      const end: V3 = [r(start[0] + go[0]), r(start[1] + go[1]), r(start[2] + go[2])];
      if (heroSplash) {
        const fxId = `hero_splash${k + 1}`;
        objects.push({id: fxId, part: 'splash', radius: 0.8, length: 2.4, loc: [end[0], end[1], 0], hidden: true});
        acts.push({id: fxId, do: 'show', at: [0.8, 0.82]}, {id: fxId, do: 'appear', at: [0.82, 0.95]}, {id: fxId, do: 'hide', at: [0.99, 1]});
      }
      // cartoon gags (ref G: every attempt backfires in a different way), all from existing parts / actions
      const gfx = `hero_${hb.gag}${k + 1}`, head: V3 = [end[0], end[1], r(end[2] + 1.62)]; // round the head: a ring above it left a close shot's frame
      switch (hb.gag) {
        case 'squash': acts.push({id: 'hero', do: 'squash', amount: 0.65, at: [0.35, 0.42]}, {id: 'hero', do: 'scale', to: 1, at: [0.85, 0.97]}); break; // pancake, pops back
        case 'spin': acts.push({id: 'hero', do: 'spin', turns: 4, at: [0.1, 0.85]}); break;
        case 'launch': acts.push({id: 'hero', do: 'move', by: [0, 0, 14], at: [0.4, 0.75]}); end[2] = r(end[2] + 14); break; // shot out of the top of the frame
        case 'shiver':
          acts.push({id: 'hero', do: 'shake', amount: 0.05, axis: 'x', at: [0.08, 0.92]});
          objects.push({id: gfx, part: 'shakelines', material: 'paint_white', radius: 0.7, thickness: 0.03, loc: [end[0], end[1], r(end[2] + 1.1)], hidden: true});
          acts.push({id: gfx, do: 'show', at: [0.08, 0.1]}, {id: gfx, do: 'shake', amount: 0.05, at: [0.1, 0.9]}, {id: gfx, do: 'hide', at: [0.95, 0.97]}); break;
        case 'boom': // blast: a big spark burst + a ring of arrows flying out, he is blown off his feet
          objects.push({id: gfx, part: 'sparks', radius: 1.6, count: 90, loc: [end[0], end[1], r(end[2] + 0.9)], hidden: true});
          acts.push({id: gfx, do: 'show', at: [0.1, 0.12]}, {id: gfx, do: 'spin', turns: 2, at: [0.12, 0.6]}, {id: gfx, do: 'hide', at: [0.6, 0.62]}, {id: 'hero', do: 'play', anim: HERO_POSES.fall, at: [0.12, 0.14]});
          heroPose = 'fall'; break;
        case 'dizzy': // stars circling his head: a small spark ring spinning above him for the whole line
          objects.push({id: gfx, part: 'sparks', radius: 0.35, count: 10, loc: head, hidden: true});
          acts.push({id: gfx, do: 'show', at: [0.05, 0.07]}, {id: gfx, do: 'spin', turns: 5, at: [0.07, 0.95]}, {id: gfx, do: 'hide', at: [0.97, 0.99]}); break;
        default: break;
      }
      heroPos = end;
      if (heroFocus) { w = Math.max(0.8, Math.hypot(...go) * 0.7); h = 1.8; /* a fall counts too: an overhead 2.9 m above the landing spot had him fall through the lens */ [fx, fy, fz] = [r((start[0] + end[0]) / 2), r((start[1] + end[1]) / 2), Math.min(start[2], end[2])]; }
    }
    // the agent: a gloved hand on the tool, or a worker on the set
    if (pb.actor === 'hand' && P(focus) && 'tool' in P(focus) && !objects.some(x => x.holds === focus)) objects.push({id: `${focus}_hand`, part: 'hand', holds: focus, length: r(h * 0.8)});
    if (pb.actor === 'person') {
      const [asset, anim] = TOOL_ANIM[pb.action] ?? ['man', 'Man_Idle'], who = actors.get(fp.set) ?? `${fp.set}_worker`;
      if (!actors.has(fp.set)) {
        actors.set(fp.set, who); const tool = props.find(p => p.set === fp.set && 'tool' in PROPS[p.kind]);
        if (tool && asset === 'man' && !objects.some(x => x.holds === tool.id)) hidden.add(tool.id); // the worker carries his own copy
        const off = Math.max(w * 0.35, 0.7); // beside the focus and a little towards the camera, so a wide/medium shot holds both
        objects.push({id: who, part: 'asset', asset, anim, loc: [r(fx - off), r(fy - off * 0.5), 0], rot: [0, 0, 60], ...(tool && asset === 'man' ? {hold: tool.kind as SpecObject['hold']} : {})});
      } else acts.push({id: who, do: 'play', anim, at: [0.02, 0.05]});
    }
    // camera: size of what must read, framing per shot, never under the floor
    const tool = pb.action === 'hit' && !!pb.target && byId.has(pb.target) && 'tool' in P(focus) && pb.actor !== 'person';
    const shot: Shot = pb.shot === prevShot ? SHOT_ALT[pb.shot] : pb.shot; // variety rule: never the same shot twice in a row
    const worker = pb.actor === 'person' && w > 5 && shot !== 'wide' ? obj(actors.get(fp.set)!) : undefined; // next to a plane the person is the subject
    const subj = worker ? 3 : Math.max(tool ? Math.max(P(focus).h, P(pb.target!).w) * 1.5 : Math.max(w, h * 9 / 16, pb.actor === 'person' ? 1.2 : 0),
      shot === 'wide' ? (heroFocus ? 2.5 : stageW[fp.set] * 0.45) : 0); // wide = the place, not just the prop; on the hero: him + what is behind (a whole runway made him a dot)
    const f = FILL[shot], dist = subj * f.lens / (20.25 * (shot === 'wide' && w > 50 ? 0.65 : f.frac)); // a landscape hero fills the wide shot
    const cz = worker ? 1.1 : fp.kind === 'airplane' ? top(focus) * 0.55 : fp.kind === 'mountain' ? h * 0.3 : tool ? top(pb.target!) + P(focus).h * 0.15 : fz + Math.min(h, w * 2) / 2;
    const pitch = Math.max(f.pitch, (Math.asin(Math.max(-1, Math.min(1, (0.15 * subj - cz) / dist))) * 180) / Math.PI);
    out.push({start: r(beats[k].start), end: r(beats[k].end), text: beats[k].text,
      // style.cutSec 0 = one gliding camera (ref C); a jump to another set always whips (a glide would show the empty space between islands)
      move: prevFocus && (byId.get(prevFocus)!.set !== fp.set || (o.cutSec !== 0 && prevFocus !== focus)) ? 'whip' : 'glide',
      // a hit frames the hand, the tool and the target
      shot: {preset: shot, target: worker ? [worker.loc![0], worker.loc![1], r(cz)] : [tool ? r(pos[pb.target!][0] - P(focus).h * 0.4) : fx, fy, r(cz)], dist: r(dist), yaw: f.yaw, pitch: r(pitch), lens: f.lens, ...(pb.action === 'shake' ? {shake: 0.006} : {})},
      ...(acts.length ? {actions: acts} : {})});
    prevFocus = focus; prevShot = shot;
  }
  // a dropping prop starts above its spot; hidden ones (and their effects) start invisible
  for (const x of objects) if (hidden.has(x.id)) {
    x.hidden = true;
    if (out.some(b => b.actions?.some(a => a.id === x.id && a.do === 'move' && Array.isArray(a.to)))) x.loc = [x.loc![0], x.loc![1], r(x.loc![2] + P(x.id).h * 3 + 0.3)];
  }
  // variety rule: a beat that repeats the previous framing swings to the other side and changes distance
  for (let pass = 0; pass < 3; pass++) for (const n of framingRepeats({beats: out})) {
    const sh = out[n - 1].shot; sh.yaw = -(sh.yaw ?? 0) + (pass + 1) * 25; sh.dist = r(sh.dist * (pass % 2 ? 0.6 : 1.6)); delete sh.preset;
  }
  const sky = sets.some(s => s.stage === 'sky'), outdoor = sets.some(s => ['runway', 'street', 'mountain', 'sky'].includes(s.stage));
  const looks = hero ? [LIGHTS[0], LIGHTS[1], LIGHTS[3]] : LIGHTS, sunK = hero ? 4 : outdoor ? 5 : 2.5; // toon: no dark back light
  out.forEach((b, k) => { const l = looks[k % looks.length]; b.light = {...l, sun_strength: r(l.sun_strength * sunK), sun_color: [...l.sun_color]}; });
  const world = sky ? {ground: 'clouds' as const, cloud_scale: 0.35, cloud_strength: 0.9, gradient: [[0.004, 0.03, 0.2], [0.12, 0.3, 0.66]] as [V3, V3], sky_strength: 1.2}
    : {ground: 'none' as const, sky_strength: outdoor ? 0.4 : 0.25, ...(outdoor ? {haze: 0.35, look: 'AgX - Punchy'} : {})}; // default haze washes terrain out
  const minW = Math.min(...Object.values(stageW), ...(sky ? [38] : []));
  if (hero) return Spec.parse({fps: 24, size: [1080, 1920], fstop: 5.6, toon: true, // comedy: bright cartoon daylight, deep focus, ink lines
    world: {look: 'AgX - Punchy', sun_elevation: 50, sun_rotation: 140, sun_strength: 4, sun_angle: 4, ground: 'none', sky_strength: 1,
      gradient: [[0.32, 0.6, 0.95], [0.78, 0.9, 1]] as [V3, V3], haze: 0.2}, objects, beats: out});
  return Spec.parse({fps: 24, size: [1080, 1920], fstop: 2.8, wear_dist: r(Math.max(0.01, minW * 0.02)),
    // outdoors: a low warm late-afternoon sun with long shadows (ref A's golden look), not a flat noon
    world: {look: 'AgX - Medium High Contrast', sun_elevation: outdoor ? 24 : 35, sun_rotation: 140, sun_strength: outdoor ? 5 : 2.5, sun_angle: 3,
      ...(outdoor ? {sun_color: [1, 0.86, 0.68] as V3} : {}), reflect: 'aircraft_workshop', ...world},
    ...(section.size ? {section: {y: -1e6}} : {}), objects, beats: out});
}
