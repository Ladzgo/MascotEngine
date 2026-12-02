// Script -> 3D scene. The LLM picks WHAT is on screen per line from a fixed vocabulary (sets on a stage, props, one shot, one action,
// who does it); compilePlan() does all the geometry (layout in real metres, stage size, camera numbers, keyframe windows, effect
// objects), so the model never writes coordinates. Every set is its own island (a stage: studio, workshop, hangar, street...) far
// from the others; the camera flies between them.
import {z} from 'zod';
import {catalog, type Asset} from './assets.js';
import {Spec, cameraGrammar, cameraPose, focusAt, focusErrors, framingRepeats, locsOf, MIN_CAMERA_RATE, openingAction, project, screenCover, shotMotion, type SpecObject, type SpecBeat} from './spec.js';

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
  car: {w: 4.2, h: 1.5, mat: 'paint_white', asset: 'car'}, bus: {w: 11, h: 3, mat: 'paint_blue'}, boat: {w: 4, h: 1.6, mat: 'paint_white', asset: 'boat'}, ferry: {w: 40, h: 14, mat: 'paint_white', asset: 'ferry'},
  port: {w: 40, h: 20, mat: 'paint_white', asset: 'port'}, bed: {w: 2.1, h: 0.9, mat: 'paint_white', asset: 'bed'}, helicopter: {w: 10, h: 3.5, mat: 'paint_white', asset: 'helicopter'},
  suitcase: {w: 0.5, h: 0.6, mat: 'paint_white', asset: 'suitcase'}, bike: {w: 1.2, h: 0.75, mat: 'paint_white'}, splash: {w: 3, h: 3, mat: 'paint_white'}, crowd: {w: 6, h: 1.8, mat: 'paint_white'},
  gauge: {w: 0.5, h: 0.5, mat: 'chrome'}, sign: {w: 3, h: 0.6, mat: 'paint_white'}, phone: {w: 0.08, h: 0.16, mat: 'dark_metal'}, card: {w: 0.14, h: 0.2, mat: 'paint_white'},
  // everyday / historical (world medieval_kitchen): procedural PBR parts (build.py) and CC0 Poly Haven models
  meat: {w: 0.3, h: 0.1, mat: 'meat'}, ham: {w: 0.45, h: 0.18, mat: 'meat'}, bread: {w: 0.28, h: 0.15, mat: 'pastry'}, coins: {w: 0.12, h: 0.06, mat: 'gold'},
  pile: {w: 0.18, h: 0.06, mat: 'rubber'}, sack: {w: 0.32, h: 0.42, mat: 'burlap'}, jar: {w: 0.18, h: 0.28, mat: 'terracotta'}, map: {w: 0.7, h: 0.01, mat: 'parchment'},
  balance: {w: 1.0, h: 1.2, mat: 'brass'} /* a merchant's floor scale: a sack fits its pan */, book: {w: 0.4, h: 0.04, mat: 'leather'}, fire: {w: 0.7, h: 0.6, mat: 'hot'},
  table: {w: 1.13, h: 0.8, mat: 'wood', asset: 'table'}, long_table: {w: 2.26, h: 0.8, mat: 'wood'} /* two village tables end to end (the painted one read blue) */, crate: {w: 0.8, h: 0.35, mat: 'wood', asset: 'crate'},
  pot: {w: 0.3, h: 0.29, mat: 'brass', asset: 'brass_pot'}, goblet: {w: 0.1, h: 0.2, mat: 'brass', asset: 'goblet'}, candle: {w: 0.1, h: 0.22, mat: 'wood', asset: 'candle'},
  candelabra: {w: 0.45, h: 0.5, mat: 'brass', asset: 'candelabra'}, lantern: {w: 0.25, h: 0.5, mat: 'wood', asset: 'lantern'}, chest: {w: 0.45, h: 0.3, mat: 'wood', asset: 'chest'},
  cask: {w: 0.75, h: 0.87, mat: 'wood', asset: 'cask'}, basket: {w: 0.38, h: 0.22, mat: 'wood', asset: 'basket'}, bowl: {w: 0.3, h: 0.09, mat: 'wood', asset: 'bowl'},
  plate: {w: 0.27, h: 0.04, mat: 'wood', asset: 'plate'}, board: {w: 0.45, h: 0.04, mat: 'wood', asset: 'board'}, jug: {w: 0.25, h: 0.21, mat: 'wood', asset: 'jug'},
  bucket: {w: 0.3, h: 0.3, mat: 'wood', asset: 'bucket'}, stool: {w: 0.45, h: 0.44, mat: 'wood', asset: 'stool'}, apple: {w: 0.09, h: 0.085, mat: 'wood', asset: 'apple'},
  hydrant: {w: 0.35, h: 0.8, mat: 'paint_white', asset: 'hydrant'}, barrier: {w: 1.55, h: 0.84, mat: 'concrete', asset: 'road_barrier'},
  onion: {w: 0.09, h: 0.086, mat: 'wood', asset: 'onion'}, ship: {w: 0.4, h: 0.4, mat: 'wood', asset: 'ship'}, books: {w: 0.55, h: 0.24, mat: 'wood', asset: 'books'},
  // kit depth (A4.19): CC0 Poly Haven models per world, real sizes measured in Blender
  pomegranate: {w: 0.115, h: 0.115, mat: 'wood', asset: 'pomegranate'}, spinning_wheel: {w: 1.03, h: 0.97, mat: 'wood', asset: 'spinning_wheel'}, hatchet: {w: 0.1, h: 0.29, mat: 'wood', asset: 'hatchet'},
  ceramic_pot: {w: 0.66, h: 0.37, mat: 'terracotta', asset: 'ceramic_pot'},
  vice: {w: 0.3, h: 0.2, mat: 'steel', asset: 'vice'}, hand_plane: {w: 0.33, h: 0.2, mat: 'steel', asset: 'hand_plane'}, saw: {w: 0.63, h: 0.17, mat: 'steel', asset: 'handsaw'},
  oil_can: {w: 0.27, h: 0.24, mat: 'steel', asset: 'oil_can'}, hand_drill: {w: 0.49, h: 0.125, mat: 'steel', asset: 'hand_drill'} /* lies on its side (catalog rot) */,
  welder: {w: 0.84, h: 1.56, mat: 'painted_steel', asset: 'welding_cart'}, tool_cart: {w: 1.27, h: 0.97, mat: 'painted_steel', asset: 'tool_cart'}, gas_tank: {w: 0.34, h: 0.55, mat: 'painted_steel', asset: 'gas_tank'},
  hand_truck: {w: 0.69, h: 1.4, mat: 'steel', asset: 'hand_truck'}, ladder: {w: 0.66, h: 2.14, mat: 'aluminium', asset: 'ladder'},
  lamp_post: {w: 1, h: 4.5, mat: 'dark_metal', asset: 'street_lamp'}, utility_box: {w: 0.52, h: 1.12, mat: 'painted_steel', asset: 'utility_box'}, trash_bag: {w: 0.53, h: 0.58, mat: 'rubber', asset: 'trash_bag'},
  tyre: {w: 0.6, h: 0.6, mat: 'rubber', asset: 'tyre'},
  boulder: {w: 1.83, h: 1.0, mat: 'rock', asset: 'boulder'}, log: {w: 3.05, h: 0.29, mat: 'wood', asset: 'log'}, rocks: {w: 8, h: 1.77, mat: 'rock', asset: 'mossy_rocks'},
  stump: {w: 0.8, h: 0.6, mat: 'wood', asset: 'tree_stump'}, cliff: {w: 3, h: 3, mat: 'rock', asset: 'rock'},
  ammo_box: {w: 0.26, h: 0.18, mat: 'painted_steel', asset: 'ammo_box'}, generator: {w: 0.82, h: 0.58, mat: 'painted_steel', asset: 'generator'}, jerrycan: {w: 0.34, h: 0.32, mat: 'rubber', asset: 'jerrycan'},
  multimeter: {w: 0.22, h: 0.28, mat: 'dark_metal', asset: 'multimeter'}, circuit_board: {w: 0.4, h: 0.08, mat: 'dark_metal', asset: 'circuit_board'},
  bulb: {w: 0.06, h: 0.1, mat: 'chrome', asset: 'bulb'}, pocket_watch: {w: 0.06, h: 0.076, mat: 'brass', asset: 'pocket_watch'},
  // a key object with its key detail (s3-coins: the reeded edge was never on screen, only a stack): one coin, reeded edge, a clipped one
  // (id with clip/shav/smooth/bitten) has a shaved smooth sector; a metal file (the hatchet stood in for it)
  coin: {w: 0.04, h: 0.04, mat: 'chrome'}, file: {w: 0.03, h: 0.3, mat: 'steel', tool: true},
  // a bench model of a one-cylinder 4-stroke engine: glass bore, piston, rod, crank, two valves, spark plug, combustion flash (how-it-works topics)
  engine: {w: 0.24, h: 0.3, mat: 'dark_metal'},
  // world office (money, savings, bills, paperwork): procedural desk things (build.py) + CC0 laptop / desk lamp; a chart = bars that grow
  piggy_bank: {w: 0.2, h: 0.15, mat: 'plastic_yellow'}, banknotes: {w: 0.156, h: 0.03, mat: 'paint_white'}, calculator: {w: 0.08, h: 0.015, mat: 'plastic_yellow'},
  pencil: {w: 0.18, h: 0.008, mat: 'plastic_yellow'}, paper: {w: 0.21, h: 0.003, mat: 'paint_white'}, envelope: {w: 0.22, h: 0.006, mat: 'paint_white'},
  // world space: not to scale (a 1 m Earth, a 0.3 m Moon on its orbit, a 1.6 m white Sun)
  sun: {w: 1.6, h: 1.6, mat: 'sun_glow'}, earth: {w: 1, h: 1, mat: 'earth'}, moon: {w: 0.3, h: 0.3, mat: 'moon'},
  chart: {w: 0.3, h: 0.24, mat: 'paint_blue'}, laptop: {w: 0.33, h: 0.23, mat: 'dark_metal', asset: 'laptop'}, desk_lamp: {w: 0.25, h: 0.45, mat: 'dark_metal', asset: 'desk_lamp'},
  // world lab (perfume, chemistry, cosmetics): procedural glass parts (build.py; color = the liquid) and CC0 Poly Haven models
  perfume: {w: 0.09, h: 0.15, mat: 'glass'}, beaker: {w: 0.1, h: 0.14, mat: 'glass'}, dropper: {w: 0.02, h: 0.09, mat: 'glass'} /* a 9 cm pipette: at 13 cm it out-sized the bottle */,
  chemistry_set: {w: 1.08, h: 0.43, mat: 'glass', asset: 'chemistry_set'}, bunsen_burner: {w: 0.14, h: 0.17, mat: 'brass', asset: 'bunsen_burner'},
  microscope: {w: 0.5, h: 0.46, mat: 'dark_metal', asset: 'microscope'}, magnifier: {w: 0.13, h: 0.27, mat: 'brass', asset: 'magnifier'},
  lemon: {w: 0.07, h: 0.095, mat: 'wood', asset: 'lemon'}, vase: {w: 0.21, h: 0.4, mat: 'terracotta', asset: 'vase'}, bust: {w: 0.3, h: 0.51, mat: 'stone', asset: 'bust'},
} as const;
const PRIMITIVES = new Set(['box', 'cylinder', 'sphere', 'sheet', 'panel', 'asset']);
/** One world per video (user, 2026-11-30): one stage, one palette, one light mood; variety comes from the camera and which corner is in frame.
 *  kit = the only prop kinds the planner may use in that world. Comedy plans (hero) are exempt: they jump locations by design. */
export const WORLDS = {
  medieval_kitchen: {stage: 'kitchen', about: 'a medieval stone kitchen with a hearth, a market corner and a long hall table: food, spices, trade, coins, books',
    kit: ['meat', 'ham', 'bread', 'coins', 'coin', 'file', 'pile', 'sack', 'jar', 'map', 'balance', 'book', 'fire', 'pot', 'table', 'long_table', 'crate', 'goblet', 'candle', 'candelabra', 'lantern',
      'chest', 'cask', 'basket', 'bowl', 'plate', 'board', 'jug', 'bucket', 'stool', 'apple', 'onion', 'ship', 'books', 'pomegranate', 'spinning_wheel', 'hatchet', 'ceramic_pot']},
  workshop: {stage: 'workshop', about: 'a wooden workbench: small mechanical parts and hand tools',
    kit: ['nail', 'screw', 'nut', 'rivet', 'hammer', 'torch', 'rivet_gun', 'wrench', 'spring', 'sheet', 'panel', 'box', 'cylinder', 'sphere', 'pipe', 'device', 'drawer', 'arrow', 'barrel', 'beam', 'gauge', 'crate', 'smoke', 'vice', 'hand_plane', 'saw', 'oil_can', 'hand_drill', 'coin', 'file', 'engine']},
  hangar: {stage: 'hangar', about: 'an aircraft hangar: airliners, skin panels, rivets, tools',
    kit: ['airplane', 'panel', 'sheet', 'rivet', 'nail', 'screw', 'hammer', 'rivet_gun', 'wrench', 'torch', 'person', 'arrow', 'door', 'box', 'cylinder', 'barrel', 'beam', 'gauge', 'pipe', 'spring', 'welder', 'tool_cart', 'gas_tank', 'hand_truck', 'ladder', 'engine']},
  street: {stage: 'street', about: 'a city street: road, manholes, buildings, cars, people',
    kit: ['manhole', 'shaft', 'building', 'car', 'bus', 'person', 'sign', 'tree', 'wall', 'barrel', 'arrow', 'crowd', 'bike', 'phone', 'pipe', 'beam', 'door', 'hydrant', 'barrier', 'helicopter', 'lamp_post', 'utility_box', 'trash_bag', 'tyre']},
  // no 'mountain' prop in any kit: the stage is the mountain, and the prop (a smooth ico massif) read as a tan sand heap next to a building
  // (c5/bl-bunker-grid.png); rock on screen = cliff / rocks / boulder (CC0 scans)
  mountain: {stage: 'mountain', about: 'rocky mountain terrain with a forest (the stage itself is the mountain): cabins, smoke, cliffs, boulders',
    kit: ['tree', 'cabin', 'smoke', 'door', 'building', 'person', 'arrow', 'spring', 'pipe', 'wall', 'boulder', 'log', 'rocks', 'stump', 'cliff']},
  bunker: {stage: 'cave', about: 'a rock tunnel / bunker interior: blast doors, springs, pipes, crates, rock (cliff, rocks, boulder)',
    kit: ['door', 'building', 'spring', 'pipe', 'box', 'crate', 'beam', 'barrel', 'person', 'arrow', 'wall', 'gauge', 'cylinder', 'ammo_box', 'generator', 'jerrycan', 'gas_tank', 'cliff', 'rocks', 'boulder']},
  lab: {stage: 'lab', about: 'a bright lab / vanity counter with a tiled wall and a shelf of tinted bottles: perfume, scents, oils, chemistry, cosmetics, liquids',
    kit: ['perfume', 'beaker', 'dropper', 'jar', 'chemistry_set', 'bunsen_burner', 'microscope', 'magnifier', 'lemon', 'vase', 'bust', 'apple', 'pomegranate',
      'bowl', 'book', 'books', 'candle', 'pocket_watch', 'bulb', 'arrow']},
  studio: {stage: 'studio', about: 'a product-shot set (coloured sweep, white display plinth): technical parts and gadgets',
    kit: ['nail', 'screw', 'nut', 'rivet', 'spring', 'sheet', 'panel', 'box', 'cylinder', 'sphere', 'pipe', 'device', 'arrow', 'gauge', 'airplane', 'door', 'manhole', 'shaft', 'multimeter', 'circuit_board', 'bulb', 'pocket_watch', 'coin', 'engine']},
  office: {stage: 'office', about: 'a home-office desk by a window (walnut top, plaster wall, book shelf): money, savings, interest, bills, cards, budgets, paperwork, pencils, time',
    kit: ['piggy_bank', 'banknotes', 'coins', 'coin', 'calculator', 'chart', 'pencil', 'paper', 'envelope', 'laptop', 'phone', 'pocket_watch', 'books', 'book', 'jar', 'desk_lamp', 'arrow', 'box', 'balance', 'card']},
  space: {stage: 'space', about: 'outer space: black sky full of stars, the glowing Sun, the Earth with oceans and continents, the cratered Moon (it orbits the Earth)',
    kit: ['sun', 'earth', 'moon']}, // no arrows / spheres: the planner made arrows the focus of 5 of 12 moon lines and parked a gold ball on the Earth
} as const satisfies Record<string, {stage: string; about: string; kit: readonly string[]}>;
export type World = keyof typeof WORLDS;
/** topic words -> world, deterministic first (2026-12-01: the planner put the Cheyenne Mountain bunker on grass in world mountain).
 *  [strong, weak]: a strong word scores 3 and makes the world fixed, a weak (context) word 1; the best score wins, ties go to the first. */
const WORLD_WORDS: Record<World, [RegExp, RegExp?]> = {
  bunker: [/\bbunkers?\b|\bcaves?\b|\bcaverns?\b|\btunnels?\b|\bunderground\b|\bblast doors?\b/g, /\bshelters?\b|\brock\b/g],
  medieval_kitchen: [/\bkitchens?\b|\bcook(s|ed|ing)?\b|\bmedieval\b|\bspices?\b|\bbread\b|\bfeasts?\b|\bhearth\b/g, /\bfood\b|\bmeat\b|\bmerchants?\b/g],
  hangar: [/\b(air)?planes?\b|\baircraft\b|\bairliners?\b|\bjetliners?\b|\bjets?\b|\bhangars?\b|\bfuselage\b|\bflights?\b/g, /\bwings?\b|\bpilots?\b/g],
  street: [/\bstreets?\b|\bcity\b|\bmanholes?\b|\bsidewalks?\b|\btraffic\b|\bbridges?\b|\broads?\b/g, /\bcars?\b|\bbus\b|\btires?\b|\btyres?\b/g],
  workshop: [/\bworkshops?\b|\bworkbench\b|\btools?\b|\bgarage\b/g, /\bhammer\b|\bnails?\b|\bscrews?\b|\bbolts?\b|\bnuts?\b|\bdrill/g],
  lab: [/\bperfumes?\b|\bfragrances?\b|\bcolognes?\b|\bscents?\b|\blab(oratory|s)?\b|\bchemistry\b|\bchemicals?\b|\bexperiments?\b|\bcosmetics?\b|\bpotions?\b|\bessential oils?\b/g,
    /\bsmells?\b|\boils?\b|\bliquids?\b|\bbottles?\b|\bmolecules?\b/g],
  studio: [/\bstudio\b|\bcircuits?\b|\belectronics?\b/g],
  space: [/\bmoons?\b|\bthe sun\b|\bplanets?\b|\borbit(s|ing|al)?\b|\bouter space\b|\bin space\b|\bastronauts?\b|\bsolar\b|\blunar\b|\bgalax(y|ies)\b|\bspin(s|ning)? on its axis/g,
    /\bearth\b|\bstars?\b|\bsunlight\b|\bspace\b/g],
  office: [/\bsavings?\b|\binvest(ing|ment|ments|or|ors)?\b|\binterest rates?\b|\bcompound interest\b|\bloans?\b|\bdebts?\b|\bmortgages?\b|\bbudget(s|ing)?\b|\bbank accounts?\b|\bsalar(y|ies)\b|\btax(es)?\b|\bcredit cards?\b|\bpiggy banks?\b|\bretire(ment)?\b|\b401\(?k\)?|\broth\b|\bsubscriptions?\b|\bbills\b|\bpaychecks?\b|\bpencils?\b|\bdesks?\b|\boffices?\b|\bpaperwork\b|\binflation\b/g,
    /\bmoney\b|\bdollars?\b|\bcash\b|\bprices?\b|\bcosts?\b|\bpay(s|ing)?\b|\bbanks?\b|\bwallets?\b/g],
  mountain: [/\bforests?\b|\blog cabins?\b|\bwildfires?\b|\bpines?\b|\bcliffs?\b|\bhik(e|ing)\b|\bsequoias?\b/g, /\bmountains?\b|\bcabins?\b|\btrees?\b/g],
};
/** the world the script's words ask for; strong = a strong word hit it, so the planner gets it fixed and the lint enforces it */
export function worldFor(lines: {text?: string; see?: string}[]): {world: World; strong: boolean} | undefined {
  const t = lines.map(l => `${l.text ?? ''} ${l.see ?? ''}`).join(' ').toLowerCase();
  let best: {world: World; strong: boolean; score: number} | undefined;
  for (const [w, [strong, weak]] of Object.entries(WORLD_WORDS) as [World, [RegExp, RegExp?]][]) {
    const s = t.match(strong)?.length ?? 0, score = s * 3 + (weak ? t.match(weak)?.length ?? 0 : 0)
      + FETCHED.filter(a => a.fetched!.worlds.includes(w) && noun(a.name).test(t)).length; // a fetched model's words are weak words of its worlds
    if (score > (best?.score ?? 0)) best = {world: w, strong: s > 0, score};
  }
  return best && {world: best.world, strong: best.strong};
}
/** the light mood of a world: one key light for the whole video */
const MOOD: Record<World, {sun_elevation: number; sun_rotation: number; sun_strength: number; sun_color: [number, number, number]}> = {
  medieval_kitchen: {sun_elevation: 30, sun_rotation: 200, sun_strength: 0.6, sun_color: [0.75, 0.82, 1]},  // dim cool window light; the hearth fire is the key
  workshop: {sun_elevation: 35, sun_rotation: 140, sun_strength: 2.5, sun_color: [1, 0.9, 0.78]}, hangar: {sun_elevation: 55, sun_rotation: 215, sun_strength: 4, sun_color: [0.78, 0.87, 1]} /* cold daylight from high up */,
  street: {sun_elevation: 11, sun_rotation: 195, sun_strength: 16, sun_color: [1, 0.58, 0.3]} /* golden hour from the left, a little in front: long shadows across the road (from behind the camera it lit everything flat) */, mountain: {sun_elevation: 24, sun_rotation: 140, sun_strength: 5, sun_color: [1, 0.86, 0.68]},
  bunker: {sun_elevation: 35, sun_rotation: 70, sun_strength: 1.5, sun_color: [0.8, 0.88, 1]}, studio: {sun_elevation: 35, sun_rotation: 140, sun_strength: 2.5, sun_color: [1, 0.95, 0.9]},
  lab: {sun_elevation: 40, sun_rotation: 150, sun_strength: 2, sun_color: [1, 0.95, 0.88]},
  office: {sun_elevation: 18, sun_rotation: 200, sun_strength: 2.5, sun_color: [1, 0.78, 0.55]}, // low warm evening sun through the window
  space: {sun_elevation: 8, sun_rotation: 100, sun_strength: 6, sun_color: [1, 0.98, 0.95]}, // white sunlight from the side: a day half and a night half
};
/** light preset per world (A4.16): the CC0 HDRI that lights + reflects in materials (camera rays keep the art-directed sky), AgX look, exposure.
 *  The street's golden hour lives in compilePlan's sceneWorld, the firelit kitchen in its own branch; hangar (aircraft_workshop), mountain
 *  (forest_day) and kitchen (interior_warm) presets were tried 2026-12-01 and looked the same as the default, so they are not here. */
export const LOOK: Partial<Record<World, {look?: string; reflect?: string; reflect_strength?: number; exposure?: number; sun_angle?: number}>> = {
  bunker: {look: 'AgX - High Contrast', reflect: 'foundry', reflect_strength: 0.5, exposure: -0.5}, // cave: darker, harder, industrial reflections
  studio: {look: 'AgX - Base Contrast', reflect: 'studio_small', reflect_strength: 1, exposure: 0.3}, // clean product shot: softbox reflections, bright
  lab: {look: 'AgX - Base Contrast', reflect: 'studio_small', reflect_strength: 1, exposure: 0.1}, // softbox highlights on the glass
  office: {look: 'AgX - Base Contrast', reflect: 'interior_warm', reflect_strength: 0.8, exposure: 0}, // warm room light in the coins and the lacquered desk
  workshop: {reflect: 'workshop_warm', reflect_strength: 0.6}, // warm workshop light in the metal
  hangar: {look: 'AgX - High Contrast', reflect: 'aircraft_workshop', reflect_strength: 0.5, exposure: -0.3, sun_angle: 1}, // cold, high windows: crisp truss shadows (world fog for light shafts went black with speckles)
  medieval_kitchen: {look: 'AgX - High Contrast', reflect: 'interior_warm', reflect_strength: 0.5, exposure: -0.4}, // warm hearth: dark corners, warm bounce in brass
};
/** words in a MUST SHOW note that name a prop kind (default: the kind's own name); lintPlan wants one of them on screen in that line */
const NOUNS: Partial<Record<string, RegExp>> = {
  meat: /\bmeat\b|\bcuts?\b|\bsteak|\bbeef\b|\bpork\b/, ham: /\bham\b|\bhams\b/, bread: /\bbread\b|\bloaf|\bloaves/, coins: /\bcoins\b|\bmoney\b|\bgold\b/, coin: /\bcoin\b|\bcoin's\b|\bdollar\b|\bedges?\b|\brims?\b|\bridges?\b|\breeded\b|\bmilled\b/,
  sun: /\bthe sun\b|\bsunlight\b|\bsun's\b|\bsolar\b/, earth: /\bearth\b|\bplanets?\b|\bglobe\b/, moon: /\bmoons?\b|\blunar\b/,
  piggy_bank: /\bpiggy banks?\b|\bsavings?\b|\bsav(e|es|ing)\b/, banknotes: /\bbanknotes?\b|\bbills\b|\bcash\b|\bdollars?\b|\bpaychecks?\b|\bsalar(y|ies)\b/,
  calculator: /\bcalculat/, chart: /\bcharts?\b|\bgraphs?\b|\bcompound(s|ing)?\b|\bgrowth\b|\breturns?\b/, pencil: /\bpencils?\b|\bgraphite\b/,
  paper: /\bpapers?\b|\bdocuments?\b|\bforms?\b|\bcontracts?\b|\breceipts?\b|\bpaperwork\b/, envelope: /\benvelopes?\b|\bletters?\b|\bmail\b/,
  laptop: /\blaptops?\b|\bcomputers?\b|\bonline\b/, desk_lamp: /\bdesk lamps?\b/,
  engine: /\bengines?\b|\bpistons?\b|\bcylinders? head|\bcrank(shaft)?s?\b|\bfour.stroke|\b4.stroke|\bcombustion\b|\bspark plugs?\b|\bvalves? (open|close)/,
  file: /\bfiles?\b|\bfiling\b|\brasps?\b|\bscrap(e|es|ed|ing)\b|\bshav(e|es|ed|ing)\b/,
  pile: /\bpeppercorns?\b|\bsalt\b|\bcloves?\b|\bcinnamon\b|\bspices?\b/, sack: /\bsacks?\b|\bbags?\b/, jar: /\bjars?\b|\bspices?\b/, map: /\bmaps?\b|\broute\b/,
  balance: /\bscales?\b|\bbalance\b|\bweighs?\b/, book: /\bbooks?\b/, books: /\bbooks\b|\blibrary\b/, fire: /\bfire\b|\bhearth\b|\bflames?\b|\bsmok/, pot: /\bpots?\b|\bcauldron/,
  long_table: /\bbanquet|\blong table|\bfeast/, table: /\btables?\b/, goblet: /\bgoblets?\b|\bcups?\b|\bwine\b/, candle: /\bcandles?\b/, chest: /\bchests?\b|\bspice box|\bbox\b/,
  cask: /\bbarrels?\b|\bcasks?\b/, plate: /\bplates?\b|\bdish/, ship: /\bships?\b|\bsea\b|\bvoyage/, person: /\bperson\b|\bworkers?\b|\bm[ae]n\b|\bwom[ae]n\b|\bpeople\b|\bsomeone\b|\bcrews?\b|\bhe\b|\bshe\b|\bthey\b|\bfirefighters?\b/,
  // kit depth (A4.19); a kind's own name already matches (pomegranate, ladder, stump, generator)
  spinning_wheel: /\bspinning wheels?\b|\bspindles?\b|\bwool\b|\byarn\b/, hatchet: /\bhatchets?\b|\baxes?\b|\bcleavers?\b/, ceramic_pot: /\bceramic|\bamphoras?\b|\burns?\b|\bclay pots?\b/,
  vice: /\bvices?\b|\bvises?\b|\bclamps?\b/, hand_plane: /\bhand planes?\b|\bwood planes?\b|\bplaning\b|\bshavings?\b/, saw: /\bhand ?saws?\b|\bsaws\b|\bsawing\b|\bsawdust\b/,
  oil_can: /\boil cans?\b|\boil(ed|ing|s)?\b|\blubric|\bgrease\b/, hand_drill: /\bdrill(s|ed|ing)?\b/, welder: /\bweld/, tool_cart: /\btool carts?\b|\btrolleys?\b|\btool chests?\b/,
  gas_tank: /\bgas (tanks?|bottles?|cylinders?)\b|\bpropane\b|\bfuel tanks?\b/, hand_truck: /\bhand trucks?\b|\bdolly\b|\bdollies\b/,
  lamp_post: /\blamp ?posts?\b|\bstreet ?(lights?|lamps?)\b|\blamps?\b/, utility_box: /\butility box|\belectric(al)? (cabinet|box)|\bjunction box|\bfuse box/,
  trash_bag: /\btrash\b|\brubbish\b|\bgarbage\b|\bbin bags?\b/, tyre: /\btyres?\b|\btires?\b/, boulder: /\bboulders?\b|\brockfall\b|\blandslide\b/,
  log: /\blogs?\b|\btree trunks?\b|\btimber\b/, rocks: /\brocks\b|\bscree\b|\brubble\b/, cliff: /\bcliffs?\b|\brock face|\bcrags?\b/, ammo_box: /\bammo\b|\bammunition\b/,
  jerrycan: /\bjerry ?cans?\b|\bfuel cans?\b|\bwater cans?\b|\bcanisters?\b/, multimeter: /\bmultimeters?\b|\bvoltmeters?\b|\bvoltage\b/,
  circuit_board: /\bcircuit|\bpcbs?\b|\bchips?\b|\bmotherboards?\b/,
  perfume: /\bperfumes?\b|\bbottles?\b|\bfragrances?\b|\bcolognes?\b|\bscents?\b/, beaker: /\bbeakers?\b|\bflasks?\b|\bsolvents?\b|\balcohol\b|\bethanol\b|\bmix(es|ing|ture)?\b/,
  dropper: /\bdroppers?\b|\bpipettes?\b|\bdrops?\b|\bessential oils?\b/, chemistry_set: /\bchemistry\b|\btest tubes?\b|\bglassware\b/,
  bunsen_burner: /\bburners?\b|\bbunsen\b/, microscope: /\bmicroscopes?\b|\bmolecules?\b/, magnifier: /\bmagnif|\bloupe\b/, lemon: /\blemons?\b|\bcitrus\b|\blimes?\b/,
  vase: /\bvases?\b|\bflowers?\b|\bfloral\b|\broses?\b/, bust: /\bbusts?\b|\bstatues?\b/, bulb: /\bbulbs?\b|\bfilament/, pocket_watch: /\bpocket watch|\bclocks?\b|\bclockwork\b|\bwatch face/,
};
/** models fetch.ts added to the catalog (Poly Haven / Objaverse / Sketchfab, CC0 or CC-BY): each one a prop kind of its own at its measured
 *  size, in its worlds' kits, named by its tags in MUST SHOW notes and in worldFor; fetch.ts registers a new one at run time */
const FETCHED: Asset[] = [];
export function registerFetched(a: Asset): void {
  if (!a.fetched || !a.height || a.name in PROPS) return;
  FETCHED.push(a);
  (PROPS as unknown as Record<string, {w: number; h: number; mat: string; asset: string}>)[a.name] = {w: a.fetched.w, h: a.height, mat: 'steel', asset: a.name};
  for (const w of a.fetched.worlds) if (w in WORLDS) (WORLDS[w as World].kit as unknown as string[]).push(a.name);
  NOUNS[a.name] ??= new RegExp(a.tags.map(t => `\\b${t.replace(/[^a-z0-9 ]/gi, '')}s?\\b`).join('|'));
}
catalog().forEach(registerFetched);
/** a person in the narration (repairPlan); "they" only counts in a MUST SHOW note (in narration it is mostly the parts: "they shake") */
const PERSON_WORDS = /\bperson\b|\bworkers?\b|\bm[ae]n\b|\bwom[ae]n\b|\bpeople\b|\bsomeone\b|\bcrews?\b|\bhe\b|\bshe\b|\bfirefighters?\b/;
const noun = (kind: string) => NOUNS[kind] ?? new RegExp(`\\b${kind.replace(/_/g, ' ')}s?\\b`);
/** the kit kinds a MUST SHOW note names (one of them must be on screen in that line) */
export const mustShow = (see: string | undefined, kit: readonly string[]) => see ? kit.filter(k => !PRIMITIVES.has(k) && noun(k).test(see.toLowerCase())) : [];
export type PropKind = keyof typeof PROPS;
/** PBR variants per kind when the plan names no material: picked by the prop id, so two pipes (or two videos' pipes) differ */
export const MAT_VARIANTS: Partial<Record<PropKind, string[]>> = {
  box: ['wood', 'dark_wood', 'corrugated'], pipe: ['steel', 'galvanized', 'rust', 'copper'], cylinder: ['steel', 'galvanized', 'painted_steel', 'rust'],
  sheet: ['aluminium', 'galvanized', 'matte_alu'], manhole: ['cast_iron'], door: ['steel', 'painted_steel', 'galvanized'], spring: ['chrome', 'steel', 'painted_steel'],
  barrel: ['painted_steel', 'rust', 'galvanized', 'plastic_yellow'], beam: ['rust', 'painted_steel', 'galvanized'], wall: ['brick', 'concrete', 'corrugated', 'plaster', 'stone'],
  panel: ['aluminium', 'matte_alu', 'primer', 'painted_steel'], nut: ['chrome', 'galvanized', 'brass'], screw: ['chrome', 'galvanized', 'brass', 'steel'],
  nail: ['steel', 'galvanized'], drawer: ['dark_wood', 'wood'],
};
/** a world's own PBR palette for its generic kit props (overrides MAT_VARIANTS): rusty bunker, clean studio, painted hangar */
export const WORLD_MATS: Partial<Record<World, Partial<Record<PropKind, string[]>>>> = {
  street: {barrel: ['painted_steel', 'rust', 'plastic_yellow'], pipe: ['rust', 'galvanized', 'painted_steel'], wall: ['brick', 'plaster', 'concrete'],
    beam: ['rust', 'painted_steel'], door: ['painted_steel', 'dark_wood', 'steel']},
  hangar: {barrel: ['painted_steel', 'galvanized'], box: ['painted_steel', 'corrugated'], cylinder: ['painted_steel', 'galvanized', 'steel'],
    pipe: ['galvanized', 'steel'], door: ['painted_steel', 'corrugated'], beam: ['painted_steel', 'galvanized'], wall: ['corrugated', 'concrete']},
  workshop: {box: ['wood', 'dark_wood'], cylinder: ['steel', 'brass', 'copper'], pipe: ['copper', 'steel', 'brass'], barrel: ['painted_steel', 'rust'],
    sheet: ['steel', 'galvanized', 'copper'], beam: ['dark_wood', 'steel'], drawer: ['dark_wood', 'wood']},
  bunker: {door: ['steel', 'painted_steel', 'rust'], pipe: ['rust', 'galvanized', 'painted_steel'], box: ['corrugated', 'painted_steel', 'rust'],
    barrel: ['rust', 'painted_steel'], beam: ['rust', 'painted_steel'], wall: ['concrete', 'stone'], cylinder: ['rust', 'painted_steel', 'galvanized']},
  mountain: {wall: ['stone', 'dark_wood'], door: ['rust', 'steel'], pipe: ['rust', 'galvanized']},
  studio: {box: ['paint_white', 'matte_alu'], cylinder: ['chrome', 'matte_alu', 'paint_blue'], pipe: ['chrome', 'steel'], barrel: ['paint_white', 'plastic_yellow'],
    sheet: ['aluminium', 'matte_alu'], door: ['matte_alu', 'steel']},
};
export function matVariant(kind: PropKind, pid: string, world?: World): string {
  const v = (world && WORLD_MATS[world]?.[kind]) || MAT_VARIANTS[kind];
  return v ? v[[...pid].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % v.length] : PROPS[kind].mat;
}
export const STAGES = ['studio', 'workshop', 'hangar', 'runway', 'street', 'mountain', 'cave', 'sky', 'room', 'water', 'kitchen', 'lab', 'office', 'space'] as const;
export const PLAN_ACTIONS = ['none', 'appear', 'vanish', 'drop', 'fall', 'lift', 'slide_out', 'spin', 'unscrew', 'shake', 'squash', 'grow', 'glow', 'cool', 'open', 'hide',
  'hit', 'tilt', 'roll', 'pulse', 'swell', 'crack', 'sparks', 'arrows', 'flow', 'swap', 'walk', 'drive', 'fly', 'splash', 'needle', 'drip', 'evaporate', 'orbit', 'strike', 'inspect', 'still'] as const; // still = deliberately static: the verb table does not fill it
/** the recurring character's poses -> clip name suffix on the Quaternius 'human' rig (Idle, Run, Walk, Jump, Death, Punch, Working) */
export const HERO_POSES = {idle: 'Idle', run: 'Run', walk: 'Walk', jump: 'Jump', fall: 'Death', punch: 'Punch', work: 'Working', sit: 'Sitting', clap: 'Clapping'} as const;
/** the comedy hero (ref G: stylised, blue t-shirt): Quaternius 'man' recoloured in assets.json (face, hair, clothes); the plain 'human' mannequin read as a test dummy */
export const HERO_ASSET = 'man';
/** clip names that differ per rig (the matcher takes the first clip ending with the name: 'Jump' also hit Man_RunningJump); a missing clip keeps the last pose */
const RIG_CLIPS: Record<string, Partial<Record<keyof typeof HERO_POSES, string>>> = {man: {jump: 'Man_Jump', work: 'Man_SwordSlash', idle: 'Man_Idle'}};
export const heroClip = (asset: string, pose: keyof typeof HERO_POSES) => RIG_CLIPS[asset]?.[pose] ?? HERO_POSES[pose];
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
  gag: z.enum(['squash', 'spin', 'launch', 'shiver', 'boom', 'dizzy', 'bounce', 'tumble', 'stretch']).optional().catch(undefined),
});
export type Gag = NonNullable<z.infer<typeof HeroBeat>['gag']>;
export const SHOTS = ['wide', 'medium', 'close', 'macro', 'overhead', 'low', 'section', 'dutch'] as const;
type Shot = (typeof SHOTS)[number];
type Action = (typeof PLAN_ACTIONS)[number];

const id = z.string().regex(/^[a-z][a-z0-9_]{0,23}$/);
export const Plan = z.object({
  /** comedy track: one recurring stylised character (asset, default 'human') who appears in the lines that have "hero"; toon look */
  hero: z.object({asset: z.string().optional()}).optional(),
  /** the one themed world of the whole video (WORLDS): its stage for every set, its kit for every prop, its light mood */
  world: z.enum(Object.keys(WORLDS) as [World, ...World[]]).optional(),
  sets: z.array(z.object({id, stage: z.enum(STAGES).catch('studio')})).min(1).max(24),
  props: z.array(z.object({
    id, kind: z.custom<PropKind>(k => typeof k === 'string' && Object.hasOwn(PROPS, k), {message: 'unknown prop kind'}), set: z.string(), // checked at parse time: fetched kinds join at run time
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
    /** camera move for a line where no prop moves (repairPlan picks one): push in, pull out, orbit round, rise up */
    camera: z.enum(['push', 'pull', 'orbit', 'rise']).optional().catch(undefined),
    /** the shot from the opposite side (mirrored yaw): the vision self-heal's second try */
    flip: z.boolean().optional(),
  })).min(1),
});
export type Plan = z.infer<typeof Plan>;

/** Scene style per script shape (Episode.style.shape, src/draft/story.ts). */
export const SHAPE_HINT: Record<string, string> = {
  fix_chain: 'This is a problem -> fix chain about how an object works: the props are the parts, show each fix on the same parts, close/macro/section shots for the mechanism, a wide shot of the real-world place for the hook and the payoff.',
  story_you_see: 'This is a story with people in one place: person props and actor "person", the place as the stage, wide and medium shots, the fact beat as a close-up.',
  question_bust: 'This answers a question: show the thing asked about, then the reason as a close or section shot.',
  backfire_chain: `This is an absurd escalating comedy. Add "hero": {} at the top: ONE recurring character in almost every line.
The WHOLE gag chain happens in ONE place (one street corner, one workshop, one kitchen): one "world", 1-3 sets = corners of that place, its props only.
The escalation comes from what goes wrong there, not from travelling; the hero stays, the camera varies (wide, low, dutch, close on his face, overhead). Per line with the character add
"hero": {"pose": ${Object.keys(HERO_POSES).join('|')}, "near": "<prop id in that line's set>", "how": "beside|front|on|in|hang", "go": [x, y, z] metres travelled (optional), "arc": jump height (optional), "turn": yaw degrees (optional), "state": ["spiral_eyes"|"headband"|"wet"] added from this line on}
and "focus": "hero" when the line is about what he does. Inserts: a "phone" with "text" (lock screen with the deadline) or a "gauge" with action "needle", shot close. Never a line about words alone: a "sign" (BUS STOP) is only ever in "also", next to the action. Reactions = close on the hero; never the same shot twice in a row.
Vehicles of the world (car, bike, helicopter) "drive" / "fly"; a hero "on"/"in"/"hang" rides along. Big events: action "splash", a "crowd" prop.
Every backfire needs its OWN kind of gag - never the same one twice within 4 lines: a hero "gag" (squash = flattened like a pancake, spin = whirls round, launch = shot into the sky, shiver = freezing/scared shaking, boom = blast knocks him over, dizzy = stars circle his head, bounce = boings off the ground three times, tumble = flips head over heels, stretch = yanked tall and thin like rubber), a splash, a fall, a crowd, a sign, a gauge needle into the red, a phone insert, a vehicle driving off without him.`,
};

/** Few-shot: plans in this vocabulary for the two hand-tuned episodes (episodes/bl-rivet, bl-window: their specs were hand-written from these). */
const EXAMPLE_RIVET = {
  world: 'hangar', sets: [{id: 'wing', stage: 'hangar'}, {id: 'bench', stage: 'hangar'}],
  props: [{id: 'plane', kind: 'airplane', set: 'wing'}, {id: 'skin', kind: 'sheet', set: 'bench'}, {id: 'nail', kind: 'nail', set: 'bench', place: 'in:skin'},
    {id: 'hammer', kind: 'hammer', set: 'bench'}, {id: 'rivet', kind: 'rivet', set: 'bench', place: 'in:skin'}, {id: 'gun', kind: 'rivet_gun', set: 'bench'}],
  beats: [{i: 1, focus: 'plane', shot: 'wide', action: 'none'}, {i: 2, focus: 'hammer', target: 'nail', shot: 'close', action: 'hit', actor: 'hand'},
    {i: 3, focus: 'nail', shot: 'macro', action: 'slide_out', also: [{id: 'skin', action: 'shake'}]}, {i: 4, focus: 'nail', shot: 'section', action: 'none'},
    {i: 5, focus: 'gun', target: 'rivet', shot: 'medium', action: 'hit', actor: 'hand'}, {i: 6, focus: 'rivet', shot: 'section', action: 'squash'},
    {i: 7, focus: 'plane', shot: 'low', action: 'none'}],
};
const EXAMPLE_BREAD = {
  world: 'medieval_kitchen', sets: [{id: 'hearth', stage: 'kitchen'}, {id: 'table', stage: 'kitchen'}],
  props: [{id: 'fire', kind: 'fire', set: 'hearth'}, {id: 'pot', kind: 'pot', set: 'hearth'}, {id: 'bench', kind: 'table', set: 'table'},
    {id: 'loaf', kind: 'bread', set: 'table', place: 'on:bench'}, {id: 'board', kind: 'board', set: 'table', place: 'on:bench'}, {id: 'coins', kind: 'coins', set: 'table', place: 'on:bench'},
    {id: 'sack_flour', kind: 'sack', set: 'hearth'}],
  beats: [{i: 1, focus: 'loaf', shot: 'close', action: 'none'}, {i: 2, focus: 'fire', shot: 'medium', action: 'glow'}, {i: 3, focus: 'sack_flour', shot: 'low', action: 'none'},
    {i: 4, focus: 'loaf', shot: 'macro', action: 'crack'}, {i: 5, focus: 'coins', shot: 'overhead', action: 'grow'}, {i: 6, focus: 'bench', shot: 'wide', action: 'none'}],
};
const EXAMPLE = {
  world: 'hangar', sets: [{id: 'flight', stage: 'hangar'}, {id: 'lab', stage: 'hangar'}, {id: 'gate', stage: 'hangar'}],
  props: [{id: 'jet', kind: 'airplane', set: 'gate'}, {id: 'comet', kind: 'airplane', set: 'flight'},
    {id: 'panel_sq', kind: 'panel', set: 'lab', shape: 'square'}, {id: 'panel_rd', kind: 'panel', set: 'lab', shape: 'round', place: 'on:panel_sq'}],
  beats: [{i: 1, focus: 'jet', shot: 'wide', action: 'none'}, {i: 2, focus: 'jet', shot: 'close', action: 'arrows'},
    {i: 3, focus: 'panel_sq', shot: 'overhead', action: 'flow'}, {i: 4, focus: 'panel_sq', shot: 'macro', action: 'crack'},
    {i: 5, focus: 'comet', shot: 'dutch', action: 'shake'}, {i: 6, focus: 'panel_sq', shot: 'medium', action: 'swap', target: 'panel_rd'}],
};

/** Comedy few-shot (backfire_chain): the whole chain at one street corner, the hero stays, the camera and the gag change every line */
export const EXAMPLE_COMEDY = {
  hero: {}, world: 'street', sets: [{id: 'corner', stage: 'street'}, {id: 'kerb', stage: 'street'}, {id: 'crossing', stage: 'street'}],
  props: [{id: 'phone', kind: 'phone', set: 'corner', text: '7:58\nBUS\n8:00'}, {id: 'bin', kind: 'barrel', set: 'corner'}, {id: 'bike', kind: 'bike', set: 'corner'},
    {id: 'stop', kind: 'sign', set: 'crossing', text: 'BUS STOP'}, {id: 'hydrant', kind: 'hydrant', set: 'kerb'}, {id: 'hole', kind: 'shaft', set: 'crossing'},
    {id: 'lid', kind: 'manhole', set: 'crossing', place: 'on:hole'}, {id: 'bus', kind: 'car', set: 'crossing'}, {id: 'fans', kind: 'crowd', set: 'crossing'}],
  beats: [{i: 1, focus: 'phone', shot: 'close', action: 'none', hero: {pose: 'idle', near: 'bin', how: 'front'}},
    {i: 2, focus: 'hero', shot: 'wide', action: 'none', hero: {pose: 'run', near: 'bike', go: [3, 0, 0]}},
    {i: 3, focus: 'hero', shot: 'dutch', action: 'none', hero: {pose: 'idle', near: 'bike', how: 'on', gag: 'tumble'}},
    {i: 4, focus: 'hydrant', shot: 'medium', action: 'splash', hero: {pose: 'idle', near: 'hydrant', gag: 'shiver', state: ['wet']}},
    {i: 5, focus: 'hero', shot: 'low', action: 'none', hero: {pose: 'jump', near: 'lid', gag: 'launch'}},
    {i: 6, focus: 'bus', shot: 'medium', action: 'drive', hero: {pose: 'run', near: 'stop'}, also: [{id: 'stop', action: 'none'}]},
    {i: 7, focus: 'hero', shot: 'close', action: 'none', hero: {pose: 'idle', near: 'fans', gag: 'dizzy', state: ['spiral_eyes']}, also: [{id: 'fans', action: 'none'}]}],
};

/** What makes a good 3D beat (docs/BLENDER.md has the same list): the planner prompt carries it, compilePlan + cameraGrammar enforce what they can */
export const GOOD_BEAT = [
  'one subject: the focus is the thing the line is about, and it fills the frame on close/macro (never bare floor or a wall)',
  'nothing between the camera and the focus: a tool + gloved hand only in the line that uses it, the worker/hero beside, not in front',
  'it moves: every line has an action on the focus (or a reveal) that a muted viewer understands',
  'flat things (sheet, panel, map, cover) from above; layers (sheet on sheet) and insides via section; big things (a plane) in close-up = their surface',
  'show the invisible: stress = hot spots / flow lines / cracks at the hole corners, pressure = arrows; one hole holds one fastener at a time',
  'one world, one light; variety by shot and corner, never the same shot twice in a row; the opening line is the strongest image',
] as const;
/** world: fixed by the script's words (worldFor); the planner gets only that one */
export function planPrompt(materials: readonly string[], assets: string[] = [], shape?: string, world?: World): string {
  const comedy = shape === 'backfire_chain';
  const worlds = `${world ? `ONE WORLD for the whole video, FIXED by the script: put "world": "${world}" at the top (no other world). It is:` : `ONE WORLD for the whole video: put "world": one of ${Object.keys(WORLDS).join(', ')} at the top. Worlds:`}
${Object.entries(WORLDS).filter(([k]) => !world || k === world).map(([k, w]) => `- ${k} (stage ${w.stage}): ${w.about}. Props ONLY from: ${w.kit.join(', ')}`).join('\n')}
Every set uses that world's stage: the sets are corners of the SAME place (the hearth, the shelf, the table, the door), one palette, one light, one mood. Variety comes from the camera (shot, which corner is in frame), never from changing the place.
Props must belong to the world and to the line: when a MUST SHOW note names a thing the kit has (meat, coins, map, scale, sack, jar, book, fire...), that line's focus (or "also") IS that prop. The same hero props recur across lines (the same pepper sack, the same table, the same coins): plan 6-14 props, not one per line. People are not in the historical kit: show what a person does through the objects (a lifted cloth = the cut "lift", a weighing = "tilt" on the balance).
`;
  return `${shape && SHAPE_HINT[shape] ? `${SHAPE_HINT[shape]}\n` : ''}You storyboard a 3D explainer Short (9:16) rendered in Blender. Each "set" is a corner of the video's one place.
${worlds}For the numbered narration lines choose the sets and props once, then for EVERY line (one beat per line, "i" = the line number): the prop on screen ("focus"), a shot, an action and who does it, so a viewer with the sound off sees exactly what the line (and its MUST SHOW note) says.
Stages: studio (product-shot sweep with a display plinth: technical parts, gadgets), lab (lab / vanity counter: perfume, glassware, oils, chemistry), office (home-office desk: money, savings, bills, paperwork, pencils), workshop (wooden workbench: small parts and hand tools), hangar (aircraft indoors), runway (airport outdoors), street (city road, people, manholes), mountain (rocky terrain, forest), cave (rock tunnel interior), sky (in flight above the clouds, no floor), kitchen (medieval stone kitchen with a burning hearth).
Prop kinds (real sizes are automatic): ${Object.keys(PROPS).join(', ')}. Historical props: meat (a raw cut; id with "spoiled" = grey), ham (cured, with bone), pile (a heap of grains: id with pepper/salt/cinnamon picks the colour), sack (burlap sack, id with "pepper" = full of peppercorns), map (parchment with a dotted trade route India -> Europe; "grow" = it unrolls), balance (beam scale: the first prop placed "on:" it sits in the sinking pan), coins (a gold stack; "grow" = it stacks up), chest (a small iron-bound box: "lift" shows it off), fire (open fire), long_table (banquet table). Tools a hand or person can hold: hammer, torch, rivet_gun, wrench. "panel" = a skin panel with a hole ("shape": square or round). "shaft" = an open hole going down under a manhole. ${assets.length ? `"asset" props need "asset": one of ${assets.join(', ')}.` : ''}
place: "row" (default, side by side), "on:<id>" (stands on top of it), "in:<id>" (inside it, or driven into it: a nail in a sheet, a person in a shaft), "under:<id>" (holds it up: springs under a building).
Materials (optional): ${materials.join(', ')}.
Shots: wide (whole place), medium, close, macro (extreme detail), overhead, low (looking up: big, heavy), section (cut-away showing the inside), dutch (tilted: danger). Never the same shot twice in a row.
Actions: ${PLAN_ACTIONS.join(', ')}. hit = the focus tool strikes "target"; swap = the focus disappears and "target" appears in its place; drip = drops fall from the dropper into the beaker and a tinted layer rises in it (mixing, adding oils, concentration); evaporate = a vapour wisp rises off the focus (scent released, evaporation, fading); orbit = the moon goes round the earth; strike = a lightning bolt hits the focus (storms); inspect = a magnifying glass glides over the focus (check, examine, you see); crack = a dark crack grows across the focus; sparks = a spark burst; arrows = force/air arrows push out of the focus; flow = force lines run across a panel and bend around its hole; pulse = swells and shrinks again; swell = grows and stays; fall = drops down through/off; roll = rolls away like a wheel; walk = the person walks; still = nothing moves on purpose (a "none" gets the line's verb).
The line's verb picks the action: slides/pops/works out -> slide_out, unscrews -> unscrew, cracks/splits -> crack, shakes/vibrates/rattles -> shake, heats/glows/melts -> glow, squashes/flattens -> squash, falls/collapses -> fall, lifts/rises -> lift, spins/twists -> spin, swells/expands -> swell, pushes/pressure/blast -> arrows, stress flows -> flow, welds -> sparks; "none" only for a line where nothing moves.
actor: "hand" = a gloved hand holds the focus tool (close-ups), "person" = a worker on the set does the action (wide/medium); default none.
also (optional): up to 3 more {"id", "action"} happening in the same line.
Each beat SHOWS its line: the line's noun is the focus and its verb the action. A line about a detail of a thing (a coin's edge, rim, ridges, a groove, a pattern) = macro / close on that thing ("coin" = one coin, "coins" = a stack); damage (clipped, shaved, missing, smooth spot) = a prop whose id says it (coin_clipped). Never a stand-in: no hatchet for a file, no stack for one coin - use the kit kind or leave the thing out. A line about a person or history = a period prop of the world (book, map, candle), not the main object again.
camera (optional): push / pull / orbit / rise - the camera move for a line where no prop moves (every line must move: a prop action or a camera move).
Rules: one world, 1-3 sets (corners of it)${comedy ? '; the hero stays in that one place and the gag chain happens there' : ''}; compare variants (square vs round, before vs after) as two props side by side in the SAME set; a prop kind must really be that thing (no "device" for a crane, no "sheet" for a manhole cover); things you cannot model (labels, numbers, tags) are left out: show them with the action instead (heavy = low shot + fall); every set holds the focus of at least one line; a line whose words or MUST SHOW name a person (person, worker, he, she, they, people) shows one: actor "person"${comedy ? ' or the hero' : ''} with a medium/wide/low shot; on:/in:/swap/hit only between props of the same set.
A good beat (check every line): ${GOOD_BEAT.map((g, j) => `${j + 1}) ${g}`).join('; ')}.
Output ONLY JSON in this form. Examples from OTHER episodes (copy the form, not their sets or props):
${comedy ? `"You have 2 minutes to catch the bus." ${JSON.stringify(EXAMPLE_COMEDY)}
"Why are planes riveted, not nailed?" ${JSON.stringify(EXAMPLE_RIVET)}` : `"Why are planes riveted, not nailed?" ${JSON.stringify(EXAMPLE_RIVET)}
"Why are airplane windows round?" ${JSON.stringify(EXAMPLE)}
"Why was medieval bread so hard?" ${JSON.stringify(EXAMPLE_BREAD)}`}`;
}

/** Verb in the line -> action / hero pose: the LLM often leaves a line static ("the nail backs out" with action none, "you sprint" idle).
 *  compilePlan fills only an empty action (none) / an idle pose; first match wins (specific before generic). hit/swap need a target: not here. */
export const VERB_ACTIONS: [RegExp, Action][] = [
  [/\bunscrew|\bscrew(s|ed)? (out|off)|\bthreads? back|\bbacks? off/, 'unscrew'],
  [/\b(slides?|slid|backs?|works?|worked|creeps?|shakes?) (out|loose)|\bpops? out|\bloosen|\bpulls? out/, 'slide_out'],
  [/\bcrack|\bsplit|\bfractur|\bbreaks?\b|\bsnaps?\b|\btears?\b/, 'crack'],
  [/\bsplash/, 'splash'],
  [/\bcheck(s|ed|ing)?\b|\binspect|\bexamin|\blooks? closely\b|\bmagnif|\byou (can )?see\b|\bspot(s|ted)? (it|the|a)\b/, 'inspect'],
  [/\blightning\b|\bthunderbolts?\b|\bstruck by\b|\bbolts? (hit|strike)/, 'strike'],
  [/\borbit(s|ing)?\b|\bcircles? (the|around)\b|\bgoes (a)?round the\b|\brevolv/, 'orbit'],
  [/\bevaporat|\bvapou?rs?\b|\b(is|are|gets?) released\b|\breleases?\b|\bdiffus|\bwafts?\b/, 'evaporate'],
  [/\bdrips?\b|\bdripping\b|\bdrops? (in|into)\b|\bpours?\b|\bmix(es|ed|ing)?\b|\bblends?\b|\bdilut|\badds? (a few|more|drops|oil)/, 'drip'],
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
  [/\bshak(?!es? (his|her|their|its) head)|\bvibrat|\brattl|\bwobbl|\bjitter|\btrembl|\bbuzz/, 'shake'],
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
  [/\bbounc|\bboing|\brebound|\btrampoline/, 'bounce'],
  [/\btumbl|\bsomersault|\bcartwheel|\bhead over heels|\bflips? over/, 'tumble'],
  [/\bstretch|\byank|\bpulled (up|apart)|\brubber/, 'stretch'],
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

/** key detail words per kind (repairPlan / lintPlan): a line using them is about that detail and must show it up close */
export const DETAIL: Partial<Record<PropKind, RegExp>> = {coin: /\bedges?\b|\brims?\b|\bridges?\b|\breeded\b|\bmilled\b|\bgrooves?\b|\bpattern\b|\bsmooth spot\b/};
/** words that the detail is damaged (show the damaged variant: a clipped coin) and the prop ids that are that variant */
/** the act of shaving metal off (a file rasps it); the passive "was shaved" is a state (DAMAGE) */
const SHAVE = /\bshav(e|es|ing)\b|\bshaved (off|away|metal|silver|gold|bits)|\bclip(s|ping)? (off|away|metal|silver|gold|bits)|\bscrap(e|es|ing)\b|\brasp|\bfil(e|es|ing) (off|down|away)\b/;
/** ridges being put on a coin's edge (compilePlan: the rim turns from smooth to reeded in the shot) */
const RIDGED = /\b(add(s|ed|ing)?|cut|put|press(es|ed)?|stamp(s|ed)?|gave|gives?|got)\b[^.]*\b(ridges|reeding|grooves|milled edges?)\b/;
const DAMAGE = /\bsmooth\b|\bmissing\b|\bdestroyed\b|\bshaved\b|\bbitten\b|\bclipped\b|\bworn\b/, DAMAGED = /clip|shav|smooth|bitten|cut/;
/** camera yaw on the rim of a coin compiled standing with rot [90, 0, 55] (face normal at (sin 55, -cos 55)): square to it is -35; 15 deg
 *  towards the face so the ridges catch highlights and the rim reads as the edge of a coin */
const COIN_EDGE_YAW = -20;
/** where a prop a repair adds stands: a small one on the set's table / workbench prop when there is one (s3-coins: the added coins stood on
 *  the flagstones under the table), else in the row */
const restOn = (props: Plan['props'], set: string, k: PropKind): {place?: string} => {
  const t = PROPS[k].h < 0.4 ? props.find(p => p.set === set && ['table', 'long_table', 'board', 'crate'].includes(p.kind) && !p.place) : undefined;
  return t ? {place: `on:${t.id}`} : {};
};
const lineOf = (l?: {text?: string; see?: string}) => `${l?.text ?? ''} ${l?.see ?? ''}`.toLowerCase();
/** a line where nothing moves on screen: no prop action (nor one from its verb), no also action, no hero, no worker, no camera move */
export const staticBeat = (b: Plan['beats'][number], l?: {text?: string; see?: string}) =>
  !b.camera && !b.hero && b.actor !== 'person' && ['none', 'still'].includes(withVerbs(b, l?.text ?? '', l?.see).action) && !(b.also ?? []).some(x => !['none', 'still'].includes(x.action));
/** the camera grammar move for a static line, by shot: a wide orbits, a low shot rises, a close-up pushes in, the rest orbit (never the
 *  previous line's move) */
const CAMERA_MOVE: Record<Shot, NonNullable<Plan['beats'][number]['camera']>[]> = {wide: ['orbit', 'pull'], low: ['rise', 'orbit'], close: ['push', 'orbit'], macro: ['push', 'orbit'],
  medium: ['orbit', 'push'], dutch: ['orbit', 'push'], overhead: ['orbit', 'pull'], section: ['push', 'orbit']};
/** the prop a line is about (its set is where the camera goes): the focus, or where the hero is when the camera frames him */
const beatProp = (b: Plan['beats'][number]) => b.focus === 'hero' && b.hero ? b.hero.near : b.focus;

/** the 3D model a prop loads (catalog name), if any */
const propAsset = (p: Plan['props'][number]): string | undefined =>
  p.kind === 'asset' ? p.asset : p.kind === 'person' ? p.asset ?? HERO_ASSET : (PROPS[p.kind] as {asset?: string}).asset;
/** props that are only words on a slab: as the focus they fill the frame with a plain coloured card (cg-flight "LIGHTS ON", "PASS PORT") */
const TEXT_PROPS = new Set(['card', 'sign']);

/** Mechanical repairs before the lint (the top planner error on bl-manhole / bl-bunker re-plans: "on:/in: must name a prop of its own set"):
 *  a prop placed on / in / under a prop of another set moves to that set (it stands where its base is), and sets left empty are dropped. */
/** the framings closest to each shot, best first (repairPlan's fix for a repeated shot keeps the line's intent: a macro stays near) */
const NEAR_SHOT: Record<(typeof SHOTS)[number], (typeof SHOTS)[number][]> = {macro: ['close', 'dutch', 'low'], close: ['macro', 'dutch', 'medium', 'low'], medium: ['low', 'dutch', 'close', 'wide'], wide: ['overhead', 'low', 'medium'], overhead: ['wide', 'medium'], low: ['medium', 'dutch', 'close'], dutch: ['medium', 'low', 'close'], section: []};
export function repairPlan(plan: Plan, lines: {text?: string; see?: string}[] = []): Plan {
  const props = plan.props.map(p => ({...p}));
  for (const p of props) if (p.kind === 'car' && /\bbus|^bus/.test(p.id)) p.kind = 'bus'; // a car with id "bus" is the procedural 11 m bus, not a sedan
  for (let pass = 0; pass < props.length; pass++) for (const p of props) { // passes: a chain (springs in a building in the rock) follows its root
    const base = props.find(q => q.id === p.place?.match(/^(on|in|under):(.+)$/)?.[2] && q.id !== p.id);
    if (base && base.set !== p.set) p.set = base.set;
  }
  // a line about a person (MUST SHOW "a worker", "he", "they"; narration "he", "people") shows one: the hero, else a worker on the set;
  // a close/macro would crop him out, so it opens to a shot its neighbours do not use (2nd top re-plan error: "MUST SHOW names person")
  const kit = plan.world ? WORLDS[plan.world].kit as readonly string[] : [], kind = new Map(props.map(p => [p.id, p.kind as string]));
  const beats = plan.beats.map(b => ({...b})), replaced = new Set<string>(); // replaced = props a repair took a line away from
  if (plan.hero || kit.includes('person')) beats.forEach((b, k) => {
    const l = lines[b.i - 1], ids = [b.focus, b.target, ...(b.also ?? []).map(x => x.id)];
    if (!l || !(noun('person').test((l.see ?? '').toLowerCase()) || PERSON_WORDS.test((l.text ?? '').toLowerCase()))) return;
    if (b.hero || b.actor === 'person' || ids.some(i => ['person', 'crowd'].includes(kind.get(i ?? '') ?? ''))) return;
    if (plan.hero && kind.has(b.focus)) b.hero = {pose: 'idle', near: b.focus}; else if (!plan.hero) b.actor = 'person'; else return;
    if (['close', 'macro'].includes(b.shot)) b.shot = (['medium', 'low', 'dutch'] as const).find(s => beats[k - 1]?.shot !== s && beats[k + 1]?.shot !== s)!;
  });
  // self-heal the lint errors the LLM repeats on every retry (s3-parfume 12-01, 3 answers each): the MUST SHOW prop is not in the shot
  // (focus it, adding it to the focus set if the plan has none), a shot of primitives only (add the plan's most used real prop beside it)
  const kitAll = (plan.world ? WORLDS[plan.world].kit : Object.keys(PROPS)) as readonly string[];
  const real = (k?: string) => !!k && !PRIMITIVES.has(k);
  beats.forEach(b => {
    const shot = () => { // = lintPlan's "shown": the ids, what stands on/in them, a person actor or hero
      const ids = [b.focus, b.target, b.hero?.near, ...(b.also ?? []).map(x => x.id)].filter((i): i is string => !!i && kind.has(i));
      const linked = props.filter(p => ids.some(i => p.place?.endsWith(`:${i}`) || props.find(q => q.id === i)?.place?.endsWith(`:${p.id}`))).map(p => p.kind as string);
      return [...ids.map(i => kind.get(i)!), ...linked, ...(b.actor === 'person' || b.hero ? ['person'] : [])];
    };
    const named = mustShow(lines[b.i - 1]?.see, kitAll), home = props.find(p => p.id === b.focus)?.set ?? props[0]?.set;
    // a line that names a tool and strikes with something else (s3-coins: a hatchet as the file) gets the named tool, never a stand-in
    const tool = b.action === 'hit' ? named.find(k => 'tool' in PROPS[k as PropKind]) : undefined;
    if (tool && kind.get(b.focus) !== tool && home) {
      const t = props.find(q => q.kind === tool) ?? (() => { const q = {id: props.some(x => x.id === tool) ? `${tool}_tool` : tool, kind: tool as PropKind, set: home}; props.push(q); kind.set(q.id, tool); return q; })();
      replaced.add(b.focus); b.focus = t.id; b.actor ??= 'hand';
    } else if (named.length && !shot().some(k => named.includes(k)) && home) {
      let p = props.find(q => named.includes(q.kind));
      if (!p) { p = {id: `${named[0]}_auto${b.i}`, kind: named[0] as PropKind, set: home, ...restOn(props, home, named[0] as PropKind)}; props.push(p); kind.set(p.id, p.kind); }
      replaced.add(b.focus); b.focus = p.id;
    }
    const ks = shot();
    if (ks.length && !ks.some(real) && !b.hero && b.actor !== 'person') {
      const count = (id: string) => beats.filter(x => x.focus === id).length;
      const best = (ps: typeof props) => ps.filter(p => real(p.kind)).sort((x, y) => count(y.id) - count(x.id))[0];
      const extra = best(props.filter(p => p.set === home));
      if (extra && (b.also ?? []).length < 3) b.also = [...(b.also ?? []), {id: extra.id, action: 'none'}];
      else { const other = best(props); if (other) { b.focus = other.id; b.also = undefined; } } // no real prop on this set: look at the plan's main one
    }
  });
  // every line a different shot (s3-why-coins 12-01: "shot macro repeats line 6" on all 3 answers): a repeat takes the nearest other framing
  // its neighbours do not use (a person line never goes close/macro: it would crop him out)
  beats.forEach((b, k) => {
    if (k === 0 || b.shot !== beats[k - 1].shot || b.shot === 'section') return;
    const person = !!b.hero || b.actor === 'person';
    b.shot = [...NEAR_SHOT[b.shot], ...SHOTS].find(s => s !== 'section' && s !== beats[k - 1].shot && s !== beats[k + 1]?.shot && !(person && ['close', 'macro'].includes(s))) ?? b.shot;
  });
  // a line that shaves / files / scrapes something IS a file rasping it (s3-coins mute test: "a wand hovers above coins, no visible change"):
  // the file (added when the kit has one and the plan not) strikes the line's thing, held by a hand, in close-up (compilePlan: strokes, filings)
  if (!plan.hero && kitAll.includes('file')) beats.forEach((b, k) => {
    if (/\?\s*$/.test(lines[b.i - 1]?.text?.trim() ?? '') || !SHAVE.test(asserted(lineOf(lines[b.i - 1]))) || (b.action === 'hit' && kind.get(b.focus) === 'file')) return;
    const tgt = kind.get(b.focus) && !('tool' in PROPS[kind.get(b.focus) as PropKind]) ? b.focus : props.find(p => p.kind === 'coin')?.id ?? props.find(p => p.kind === 'coins')?.id;
    if (!tgt) return;
    let f = props.find(p => p.kind === 'file');
    if (!f) { const set = props.find(p => p.id === tgt)!.set; f = {id: props.some(p => p.id === 'file') ? 'rasp' : 'file', kind: 'file', set, ...restOn(props, set, 'file')}; props.push(f); kind.set(f.id, 'file'); }
    Object.assign(b, {focus: f.id, action: 'hit', target: tgt, actor: 'hand'});
    if (!['close', 'medium'].includes(b.shot) || b.shot === beats[k - 1]?.shot) b.shot = beats[k - 1]?.shot === 'close' ? 'medium' : 'close';
  });
  // key detail (s3-coins: the reeded edge, the point of the video, was never on screen - only a stack): a line about a kind's key detail looks
  // at that prop (added when the plan has none) in macro / close; damage words show its damaged variant (a clipped coin beside it). A tool
  // line keeps its tool and strikes the detail prop instead.
  if (!plan.hero) for (const [k, re] of Object.entries(DETAIL) as [PropKind, RegExp][]) {
    const hits = kitAll.includes(k) ? beats.filter(b => re.test(lineOf(lines[b.i - 1]))) : [];
    if (!hits.length) continue;
    const add = (id: string) => {
      const set = props.find(p => p.kind === k)?.set ?? props.find(p => p.id === hits[0].focus)?.set ?? props[0].set;
      const q = {id: props.some(p => p.id === id) ? `${id}_${k}` : id, kind: k, set, ...restOn(props, set, k)}; props.push(q); kind.set(q.id, k); return q;
    };
    const whole = props.find(p => p.kind === k && !DAMAGED.test(p.id)) ?? add(k);
    let hurt = props.find(p => p.kind === k && DAMAGED.test(p.id));
    for (const b of hits) {
      const p = DAMAGE.test(lineOf(lines[b.i - 1])) ? (hurt ??= add(`${k}_clipped`)) : whole;
      if (b.action === 'hit' && 'tool' in PROPS[(kind.get(b.focus) ?? 'box') as PropKind]) { b.target = p.id; continue; }
      b.focus = p.id; b.also = b.also?.filter(x => x.id !== p.id);
    }
    for (const b of hits) if (b.focus === whole.id || b.focus === hurt?.id) { // a macro / close stays (the vision self-heal may have picked it)
      const prev = beats[beats.indexOf(b) - 1]?.shot;
      if (!['macro', 'close'].includes(b.shot)) b.shot = prev === 'macro' ? 'close' : 'macro'; else if (b.shot === prev) b.shot = b.shot === 'macro' ? 'close' : 'macro';
    }
  }
  // an arrow is a sign, never the subject: its line looks at the thing next to it (the line before / after) and the arrows act on that
  // (a lone blue arrow lying on the hangar floor read as nothing, s3-why-airplane-windows 2)
  beats.forEach((b, k) => {
    if (kind.get(b.focus) !== 'arrow' || b.hero) return;
    const near = [beats[k - 1], beats[k + 1], ...beats].find(q => q && kind.has(q.focus) && kind.get(q.focus) !== 'arrow');
    if (!near) return;
    b.focus = near.focus; b.also = b.also?.filter(x => kind.get(x.id) !== 'arrow');
    if (['none', 'swell', 'pulse', 'still'].includes(b.action)) b.action = 'arrows';
  });
  // the bench engine is see-through (glass bore): a section only cut the bench away into a blue void under it (c9/pe-grid.png)
  beats.forEach((b, k) => {
    // a section of a thing with no inside (an arrow) cut the hangar wall away into a blue void; a low shot of a flat sheet sees its edge only
    const k0 = kind.get(b.focus) ?? '';
    const person = !!b.hero || b.actor === 'person'; // a person in the line: no close-up (it crops him out)
    const alts = (b.shot === 'low' ? ['dutch', 'medium', 'overhead', 'close'] : ['close', 'medium', 'dutch', 'low']).filter(s => !(person && s === 'close')) as Shot[];
    if ((b.shot === 'section' && ['engine', 'arrow', 'sign', 'card', 'phone', 'crowd', 'smoke', 'splash', 'person', 'coin', 'pencil', 'paper'].includes(k0)) || (b.shot === 'low' && FLAT_KINDS.has(k0)))
      b.shot = alts.find(s => beats[k - 1]?.shot !== s && beats[k + 1]?.shot !== s) ?? alts[0];
  });
  // exposure guard: an overhead on a metal prop in a dark interior mirrors the black ceiling (s3-coins 4: the gold stack as black blobs): medium
  if (plan.world === 'medieval_kitchen' || plan.world === 'bunker') beats.forEach((b, k) => {
    if (b.shot === 'overhead' && ['gold', 'brass', 'chrome', 'steel', 'copper'].includes(PROPS[(kind.get(b.focus) ?? 'box') as PropKind].mat))
      b.shot = (['medium', 'dutch', 'low'] as const).find(s => beats[k - 1]?.shot !== s && beats[k + 1]?.shot !== s)!;
  });
  // every line moves (s3-parfume's vision check: "static shot ... no movement"): a line where nothing moves gets a camera move
  beats.forEach((b, k) => { if (staticBeat(b, lines[b.i - 1])) b.camera = CAMERA_MOVE[b.shot].find(m => m !== beats[k - 1]?.camera)!; });
  // every set holds the focus of a line: a set no line looks at is dropped with its props (compilePlan never built it anyway)
  const focused = new Set(beats.map(b => kind.has(beatProp(b)) ? props.find(p => p.id === beatProp(b))!.set : ''));
  // a stand-in a repair replaced (the hatchet once the file came) is in no line: it goes, unless something stands on / in / under it
  const used = new Set(beats.flatMap(b => [b.focus, b.target, b.hero?.near, ...(b.also ?? []).map(x => x.id)]));
  for (let n = 0; n !== used.size; ) { n = used.size; for (const p of props) { const base = p.place?.match(/^(?:on|in|under):(.+)$/)?.[1]; if (used.has(p.id) && base) used.add(base); } }
  const kept = props.filter(p => focused.has(p.set) && (used.has(p.id) || !replaced.has(p.id))), keep = kept.length ? kept : props; // no valid focus at all: the lint says so
  return {...plan, props: keep, beats, sets: plan.sets.filter(s => keep.some(p => p.set === s.id))};
}

/** Plan problems the LLM should fix (sent back on the retry); an empty list = usable. assets = catalog names (a model outside it cannot load). */
export function lintPlan(plan: Plan, lines: {text?: string; see?: string}[] = [], assets?: readonly string[]): string[] {
  const set = new Map(plan.props.map(p => [p.id, p.set])), err: string[] = [];
  for (let i = 1; i <= lines.length; i++) if (!plan.beats.some(b => b.i === i)) err.push(`line ${i} has no beat: answer one beat per narration line`);
  // cg-flight shipped a white mannequin, text-card beats and blank frames: these are errors, never silent fallbacks
  if (plan.hero?.asset && plan.hero.asset !== HERO_ASSET) err.push(`hero.asset ${plan.hero.asset}: the hero is always the recoloured '${HERO_ASSET}': write "hero": {}`);
  for (const p of plan.props) {
    const a = propAsset(p);
    if (p.kind === 'asset' && !a) err.push(`prop ${p.id}: an "asset" prop needs "asset": a catalog model`);
    else if (a === 'human') err.push(`prop ${p.id}: asset human is the plain white mannequin: use ${HERO_ASSET}`);
    else if (a && assets && !assets.includes(a)) err.push(`prop ${p.id}: model ${a} is not in the asset catalog: pick another kind`);
  }
  for (const b of plan.beats) {
    const fp = plan.props.find(p => p.id === b.focus);
    if (fp && TEXT_PROPS.has(fp.kind)) err.push(`line ${b.i}: focus ${b.focus} is a ${fp.kind}: a text card is not a shot, show the thing or the hero (words go on a sign beside the action, in "also")`);
    if (fp?.kind === 'phone' && (b.shot === 'macro' || !fp.text)) err.push(`line ${b.i}: phone ${b.focus} ${fp.text ? 'in macro fills the frame with a plain screen: use close' : 'has no "text": a blank black screen'}`);
  }
  // one world per video, comedy too (user: cg-flight's 16 sets in 4 places read as chaos): one stage, props from its kit, the MUST SHOW thing on screen
  const kindOf = new Map(plan.props.map(p => [p.id, p.kind as string]));
  {
    const w = plan.world && WORLDS[plan.world];
    const want = worldFor(lines);
    if (want?.strong && plan.world && plan.world !== want.world) err.push(`world ${plan.world} contradicts the script: its words say ${want.world} (${WORLDS[want.world].about}): use "world": "${want.world}"`);
    if (!w) err.push(`no "world": pick ONE of ${Object.keys(WORLDS).join(', ')} for the whole video`);
    else {
      const stages = [...new Set(plan.sets.map(s => s.stage))];
      if (stages.some(s => s !== w.stage)) err.push(`world ${plan.world}: every set must use stage ${w.stage} (got ${stages.join(', ')}): one place, one mood`);
      for (const p of plan.props) if (!(w.kit as readonly string[]).includes(p.kind)) err.push(`prop ${p.id}: kind ${p.kind} is not in the ${plan.world} kit (${w.kit.join(', ')})`);
    }
    const kit = (w?.kit ?? Object.keys(PROPS)) as readonly string[];
    for (const b of plan.beats) {
      const ids = [b.focus, b.target, b.hero?.near, ...(b.also ?? []).map(x => x.id)].filter((x): x is string => !!x && kindOf.has(x)); // hero.near: he is framed with the prop he is at
      // what stands on/in the shown props (or carries them) is in frame too (the shaft under its cover); a worker actor is a person on screen
      const linked = plan.props.filter(p => ids.some(i => p.place?.endsWith(`:${i}`) || plan.props.find(q => q.id === i)?.place?.endsWith(`:${p.id}`))).map(p => p.kind as string);
      const shown = [...ids.map(x => kindOf.get(x)!), ...linked, ...(b.actor === 'person' || b.hero || ids.some(x => kindOf.get(x) === 'crowd') ? ['person'] : [])];
      const named = mustShow(lines[b.i - 1]?.see, kit);
      if (named.length && !shown.some(k => named.includes(k))) err.push(`line ${b.i}: MUST SHOW names ${named.join('/')} but the line shows ${shown.join(', ') || 'nothing'}: focus that prop`);
      const stage = plan.sets.find(s => s.id === set.get(b.focus))?.stage;
      if (shown.length && shown.every(k => PRIMITIVES.has(k)) && (stage === 'studio' || named.length)) err.push(`line ${b.i}: only primitive shapes (${shown.join(', ')})${stage === 'studio' ? ' on a void' : ''}: show the real thing`);
    }
  }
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
    for (const [k, re] of Object.entries(DETAIL) as [string, RegExp][]) if (!plan.hero && plan.world && (WORLDS[plan.world].kit as readonly string[]).includes(k) && re.test(lineOf(lines[b.i - 1]))
      && set.get(b.focus) !== undefined && plan.props.find(p => p.id === (b.action === 'hit' ? b.target : b.focus))?.kind !== k) err.push(`line ${b.i}: it is about the ${k}'s ${lineOf(lines[b.i - 1]).match(re)![0]}: focus a ${k} (macro / close), not ${plan.props.find(p => p.id === b.focus)?.kind}`);
    if (staticBeat(b, lines[b.i - 1])) err.push(`line ${b.i}: nothing moves (action ${b.action}, no also action): give the focus an action or "camera": push / pull / orbit / rise`);
  }
  // variety rule (user): every line a different shot, gags don't repeat; the place stays (one world): the camera changes, not the set
  plan.beats.forEach((b, k) => {
    const p = plan.beats[k - 1];
    if (p && b.shot === p.shot && b.shot !== 'section') err.push(`line ${b.i}: shot ${b.shot} repeats line ${p.i}: pick another shot`);
    if (b.hero?.gag && plan.beats.slice(Math.max(0, k - 3), k).some(q => q.hero?.gag === b.hero!.gag)) err.push(`line ${b.i}: gag ${b.hero.gag} was used 3 lines ago or less: pick another gag`);
  });
  return err;
}

const r = (x: number) => Math.round(x * 1000) / 1000;
/** the segment o + t d (0 <= t <= tMax) passes through the box (slab test; starting inside counts) */
export function rayHitsBox(o: readonly number[], d: readonly number[], [lo, hi]: [V3, V3], tMax = 1): boolean {
  let t0 = 0, t1 = tMax;
  for (let j = 0; j < 3; j++) {
    if (Math.abs(d[j]) < 1e-9) { if (o[j] < lo[j] || o[j] > hi[j]) return false; continue; }
    const a = (lo[j] - o[j]) / d[j], b = (hi[j] - o[j]) / d[j];
    t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
    if (t0 > t1) return false;
  }
  return true;
}
/** build.py balance_ends: (x, z) of the beam ends of a balance of height L tilted `tilt` degrees (+ = the -X pan sinks) */
const BALANCE_TILT = 12;
export const balanceEnds = (L: number, tilt: number): [number, number][] => { const h = L * 0.42, a = tilt * Math.PI / 180; return [[-h * Math.cos(a), L * 0.95 - h * Math.sin(a)], [h * Math.cos(a), L * 0.95 + h * Math.sin(a)]]; };
type V3 = [number, number, number];
/** a worker's clip per action (Quaternius rigs in scripts/blender/assets.json) */
const TOOL_ANIM: Partial<Record<Action, [string, string]>> = {hit: ['man', 'Man_SwordSlash'], lift: ['person', 'PickUp'], walk: ['man', 'Man_Walk'], roll: ['man', 'Man_Walk'], shake: ['person', 'RecieveHit'], tilt: ['person', 'PickUp']};
/** kinds that are long or wide but thin front to back (their framing box is 0.3 m deep, not w) */
const THIN = new Set<string>(['pipe', 'beam', 'wall', 'door', 'gauge', 'sign', 'phone', 'card']);
/** flat things: read from above, never from a low angle (their edge is all a low camera sees) */
const FLAT_KINDS = new Set<string>(['panel', 'sheet', 'map', 'paper', 'envelope', 'manhole', 'banknotes', 'book', 'card', 'chart']);
const CUTTABLE = new Set(['box', 'sheet', 'panel', 'mountain', 'building', 'cylinder', 'nail', 'screw', 'rivet', 'shaft']);
/** framing per shot: preset + how much of the frame width the subject fills */
/** storm words (an outdoor world turns dark and cool, the lightning bolts light it) and that mood */
const STORMY = /\blightning\b|\bthunder(storm)?s?\b|\bstorms?\b|\bstorm-prone\b/;
const STORM = {sun_strength: 1.2, sun_color: [0.6, 0.7, 1] as V3, sun_elevation: 30, exposure: -0.4, // not near-black between bolts (the exposure guard) haze: 0.5, sky_strength: 0.15,
  gradient: [[0.02, 0.025, 0.03], [0.09, 0.1, 0.12]] as [V3, V3], look: 'AgX - High Contrast', bloom: true};
/** the four strokes' words, in cycle order (a line naming one shows that half turn of the bench engine) */
export const STROKES = [/\bsucks?\b|\bintake\b|\bdraws? in\b|\binhales?\b/, /\bsqueez|\bcompress/, /\bspark\b|\bfires?\b|\bexplod|\bignit|\bblast|\bcombust|\bpower stroke/,
  /\bexhaust\b|\bpushes (the )?(burnt |spent )?gas(es)? out\b/];
/** chart bar heights as a share of the chart height, left to right */
export const CHART_BARS = [0.3, 0.48, 0.7, 1] as const;
/** the bench engine's geometry for width w on a floor at z0: crank throw rc, rod l, bore R, piston height pH, crank centre cz, piston origin
 *  offset below its pin, glass bore from zc0 to zc1, piston top at top dead centre */
export function engineGeo(w: number, z0: number) {
  const rc = w * 0.14, l = w * 0.42, R = w * 0.2, pH = R * 1.1, cz = z0 + w * 0.06 + rc + w * 0.08, off = -pH * 0.35;
  const tdcTop = cz + rc + l + off + pH;
  return {rc, l, R, pH, cz, off, tdcTop, zc0: cz - rc + l + off - w * 0.02, zc1: tdcTop + R * 0.35};
}
/** the f-stop whose depth of field (~ 2 N c d^2 / f^2, circle of confusion 0.03 mm) covers half the subject's depth around the focus point, max
 *  f/22 (a 14 cm beaker close at f/5.4 from 0.5 m had 1 cm in focus: the whole frame read blurred) */
export const dofStop = (subjM: number, lensMm: number, distM: number) => Math.min(22, (subjM * 1000 / 2) * lensMm ** 2 / (2 * 0.03 * (distM * 1000) ** 2));
const FILL: Record<Shot, {lens: number; frac: number; yaw: number; pitch: number; fstop: number}> = { // fstop: shallow focus on close/macro, deep on wide
  wide: {lens: 28, frac: 0.35, yaw: -38, pitch: 12, fstop: 8}, medium: {lens: 50, frac: 0.6, yaw: -28, pitch: 12, fstop: 4}, close: {lens: 85, frac: 0.85, yaw: -18, pitch: 10, fstop: 1.8},
  macro: {lens: 100, frac: 1.4, yaw: -10, pitch: 6, fstop: 2}, overhead: {lens: 35, frac: 0.6, yaw: -10, pitch: 70, fstop: 8}, low: {lens: 35, frac: 0.5, yaw: -30, pitch: -10, fstop: 5.6},
  section: {lens: 85, frac: 0.75, yaw: 0, pitch: 2, fstop: 5.6}, dutch: {lens: 40, frac: 0.55, yaw: 25, pitch: 10, fstop: 4},
};
/** wide shot: how far the focus sits below the frame centre (fraction of the half height; 1/3 = the lower third line). Lower where the set
 *  above the props is short (workshop pegboard, hangar trusses: at 1/3 the top filled with sky / roof beams), 0 on the horizonless studio. */
export const WIDE_LIFT: Partial<Record<World, number>> = {workshop: 0.2, hangar: 0.2, bunker: 0.15, studio: 0, lab: 0.2, office: 0.2};
/** set dressing per world (compilePlan): CC0 kit models that fill the space behind the planned props (studio stays a clean product shot) */
export const DRESS: Partial<Record<World, PropKind[]>> = {
  hangar: ['tool_cart', 'gas_tank', 'ladder', 'welder', 'hand_truck'], workshop: ['vice', 'oil_can', 'hand_plane', 'saw', 'hand_drill', 'crate'],
  street: ['hydrant', 'barrier', 'utility_box', 'trash_bag', 'tyre', 'lamp_post'], bunker: ['crate', 'ammo_box', 'generator', 'jerrycan', 'gas_tank'],
  mountain: ['boulder', 'log', 'stump', 'rocks'], medieval_kitchen: ['cask', 'basket', 'jug', 'candle', 'pot', 'bowl', 'stool', 'ceramic_pot'],
  lab: ['chemistry_set', 'microscope', 'vase', 'bunsen_burner', 'books', 'lemon'],
  office: ['desk_lamp', 'books', 'laptop', 'pocket_watch'],
};
/** how far behind the set centre the dressing may stand, in stage depths d (build.py stage_mesh: pegboard 0.7 d, tiled wall 0.75 d, hangar
 *  wall 1.6 d, kitchen wall >= 0.55 d, cave arch) */
const DRESS_BACK: Partial<Record<string, number>> = {workshop: 0.6, lab: 0.65, office: 0.65, hangar: 1.4, kitchen: 0.5, cave: 0.35, street: 0.5, mountain: 2};
/** hero-object framing (user, 2026-12-01): the focus fills at least this share of the frame HEIGHT on these shots */
export const HERO_FILL: Partial<Record<Shot, number>> = {medium: 0.35, dutch: 0.35, wide: 0.2, overhead: 0.3}; // dutch = a tilted medium; overhead: the comedy bus was a dot
/** camera grammar: a reveal pushes in, a wide shot orbits slowly, everything else drifts (never static) */
const REVEAL: string[] = ['appear', 'grow', 'drop', 'swap'];
/** a line that repeats the previous line's shot gets this one instead (section stays: the cutaway is the point; its yaw swings below) */
export const SHOT_ALT: Record<Shot, Shot> = {wide: 'low', medium: 'dutch', close: 'macro', macro: 'close', overhead: 'medium', low: 'medium', section: 'section', dutch: 'medium'};
/** per-beat key light, cycled so no two beats in a row share one (user: every beat a different light); strength x the world's sun */
export const LIGHTS = [
  {sun_elevation: 24, sun_rotation: 140, sun_strength: 1, sun_color: [1, 0.86, 0.68]},   // warm late afternoon from the front left
  {sun_elevation: 55, sun_rotation: 215, sun_strength: 1.1, sun_color: [1, 0.97, 0.93]}, // high white noon from the right
  {sun_elevation: 12, sun_rotation: 330, sun_strength: 0.8, sun_color: [1, 0.68, 0.42]}, // low back light: rims, long shadows towards the camera
  {sun_elevation: 35, sun_rotation: 70, sun_strength: 0.7, sun_color: [0.8, 0.88, 1]},   // cool overcast side light
] as const;

/** Plan + beat timing -> a validated build.py spec without framing repeats. */
export function compilePlan(plan: Plan, beats: {start: number; end: number; text: string; see?: string}[], materials: readonly string[], o: {cutSec?: number} = {}): Spec {
  const props = plan.props.filter((p, k) => plan.props.findIndex(q => q.id === p.id) === k).map(p => ({...p})); // copies: compile rewrites place / kind
  let sets = plan.sets.filter((s, k) => plan.sets.findIndex(q => q.id === s.id) === k);
  for (const p of props) if (!sets.some(s => s.id === p.set)) p.set = sets[0].id;
  const world = plan.world;
  if (world) sets = sets.map(s => ({...s, stage: WORLDS[world].stage})); // one place, one mood
  const focused = new Set(plan.beats.map(b => props.find(p => p.id === beatProp(b))?.set ?? props[0].set));
  sets = sets.filter(s => focused.has(s.id)); // a set no line looks at is not built
  for (const p of props.splice(0)) if (focused.has(p.set)) props.push(p);
  for (const p of props) if (p.kind === 'sheet' && /window|hole|cutout/.test(p.id)) { p.kind = 'panel'; p.shape ??= /round|circle|oval/.test(p.id) ? 'round' : 'square'; } // a "window" sheet has its opening
  for (const p of props) p.shape ??= /square/.test(p.id) ? 'square' : /round|circle/.test(p.id) ? 'round' : undefined;
  for (const p of props) if (p.kind === 'manhole' && !p.place) { // a cover sits in the hole of its shape
    const sh = props.find(q => q.kind === 'shaft' && q.set === p.set && (q.shape ?? 'round') === (p.shape ?? 'round') && !props.some(c => c.kind === 'manhole' && c.place === `on:${q.id}`));
    if (sh) p.place = `on:${sh.id}`;
  }
  // things "on:" a base too small to hold them side by side stand beside it in the row (s3-parfume: a clock and a beaker on one bottle
  // overlapped, the beaker's glass swallowed the clock and its macro was a grey blur); the smallest stay on top, the first one always does
  for (const b of props) if (!['balance', 'shaft'].includes(b.kind)) {
    let used = 0;
    for (const p of props.filter(q => q.place === `on:${b.id}`).sort((x, y) => PROPS[x.kind].w - PROPS[y.kind].w)) {
      if (used && used + PROPS[p.kind].w > PROPS[b.kind].w * 0.95) delete p.place; else used += PROPS[p.kind].w;
    }
  }
  const byId = new Map(props.map(p => [p.id, p]));
  const P = (pid: string) => PROPS[byId.get(pid)!.kind];
  const section = new Set(plan.beats.filter(b => b.shot === 'section').map(b => (byId.get(b.focus) ?? props[0]).set));
  // the floor is cut only for a solid cutaway: under a flat panel's cut the hangar floor showed its slab edge and black below (bl-window 5)
  const cutFloor = new Set(plan.beats.filter(b => b.shot === 'section' && !['sheet', 'panel'].includes(byId.get(b.focus)?.kind ?? '')).map(b => (byId.get(b.focus) ?? props[0]).set));
  // ---- layout: per set a row of props on its stage; sets far apart along -Y
  const pos: Record<string, V3> = {}, lidH: Record<string, number> = {}, stageW: Record<string, number> = {}, setY: Record<string, number> = {}, grow: Record<string, number> = {};
  let y = 0, prevW = 0;
  for (const s of sets) {
    const rel = (p: Plan['props'][number]) => { const m = p.place?.match(/^(on|in|under):(.+)$/); return m && byId.has(m[2]) && m[2] !== p.id ? {how: m[1], base: m[2]} : null; };
    // depth of a stack (a sack on a balance on a table = 2); a cycle or a base in another set = Infinity -> stands in the row
    const depth = (p: Plan['props'][number], seen: string[] = []): number => { const m = rel(p); if (!m) return 0; const b = byId.get(m.base)!; return seen.includes(p.id) || b.set !== p.set ? Infinity : 1 + depth(b, [...seen, p.id]); };
    // a crowd stands at the row's -X end: drive / fly / roll / walk all move along +X, so no vehicle path crosses it (a bus drove through the fans)
    const mine = props.filter(p => p.set === s.id), row = mine.filter(p => !Number.isFinite(depth(p)) || !rel(p)).sort((a, b) => Number(b.kind === 'crowd') - Number(a.kind === 'crowd'));
    let x = 0; const xs: Record<string, number> = {};
    for (const p of row) { const w = PROPS[p.kind].w * 1.4; xs[p.id] = x + w / 2; x += w; }
    const W = Math.max(x * 1.3, ...mine.map(p => Math.max(PROPS[p.kind].h * 3, PROPS[p.kind].w * 1.4)), plan.hero ? 6 : 0, world === 'medieval_kitchen' ? 4 : 0); // the character needs room to act; a kitchen needs room for its hearth
    y -= prevW ? 15 * (prevW + W) : 0; prevW = W; stageW[s.id] = W; setY[s.id] = y;
    const tallest = Math.max(0, ...mine.filter(p => p.place !== 'air').map(p => PROPS[p.kind].h));  // 'air' clears the set's tallest prop
    for (const p of row) pos[p.id] = [r(xs[p.id] - x / 2), y, p.place === 'air' ? r(Math.max(6, tallest + 4) + PROPS[p.kind].h) : 0];
    const stacked = mine.filter(q => !row.includes(q)).sort((a, b) => Number(rel(b)!.how === 'under') - Number(rel(a)!.how === 'under') || depth(a) - depth(b));
    for (const p of stacked) {  // under: first (it lifts the base), then on: / in: (one level is enough)
      const {how, base} = rel(p)!, bp = pos[base], bh = byId.get(base)!.kind === 'shaft' ? 0 : P(base).h;
      if (how === 'under') { // a spring under a building: sized to the base (giant springs), the base rides on top
        grow[p.id] = Math.max(1, (bh * 0.15) / PROPS[p.kind].h); pos[p.id] = [bp[0], bp[1], bp[2]]; bp[2] = r(bp[2] + PROPS[p.kind].h * grow[p.id]); continue;
      }
      const h = PROPS[p.kind].h, big = ['mountain', 'building', 'cabin', 'box'].includes(byId.get(base)!.kind) && h < bh;
      if (how === 'on' && byId.get(base)!.kind !== 'shaft') { // several things on one table stand side by side; on a balance the first one sits in the sinking pan
        const sib = stacked.filter(q => rel(q)!.how === 'on' && rel(q)!.base === base), j = sib.indexOf(p), bw = P(base).w;
        if (byId.get(base)!.kind === 'balance') { const [ex, ez] = balanceEnds(bh, BALANCE_TILT)[j === 0 ? 0 : 1]; pos[p.id] = [r(bp[0] + ex + (j > 1 ? (j - 1.5) * 0.06 : 0)), bp[1], r(bp[2] + ez - bh * 0.45 + bh * 0.0125)]; continue; }
        const ws = sib.map(q => PROPS[q.kind].w), tot = ws.reduce((a, b) => a + b, 0), gap = Math.max(0, (bw * 0.9 - tot) / sib.length), k = Math.min(1, bw * 0.95 / tot);
        const x0 = ws.slice(0, j).reduce((a, b) => a + b + gap, 0) + ws[j] / 2 - (tot + gap * (sib.length - 1)) / 2; // side by side by width (overlap only when they cannot fit)
        pos[p.id] = [r(bp[0] + x0 * k), bp[1], r(bp[2] + bh)]; continue;
      }
      if (how === 'in' && big && !section.has(s.id)) { pos[p.id] = [r(bp[0] + P(base).w * 0.3), r(bp[1] - P(base).w * 0.6), bp[2]]; continue; } // inside an opaque thing without a cutaway = invisible: stand in front
      if (how === 'in' && byId.get(base)!.kind === 'shaft') { pos[p.id] = [bp[0], bp[1], r(bp[2] - 2.95)]; continue; } // stands on the shaft floor (shaft part: 3 m deep)
      // a sheet laid on the base is a second layer the fastener goes through (bl-rivet skin_top on skin: the hit buried the nail under it)
      const lid = lidH[base] = Math.max(0, ...mine.filter(q => q.place === `on:${base}` && ['sheet', 'panel'].includes(q.kind)).map(q => PROPS[q.kind].h));
      pos[p.id] = [bp[0], bp[1], r(how === 'on' ? bp[2] + bh : big ? bp[2] + bh * 0.05 : bp[2] + bh + lid - h * (p.kind === 'rivet' ? 0.6 : 0.7))]; // a rivet's head sits on the surface (its shank is 0.6 h)
    }
  }
  // ---- objects
  const objects: SpecObject[] = [];
  for (const s of sets) if (s.stage !== 'sky') objects.push({id: `${s.id}_stage`, part: 'stage', preset: s.stage, size: [r(stageW[s.id]), r(stageW[s.id] * 0.7)], loc: [0, setY[s.id], 0], ...(cutFloor.has(s.id) && ['street', 'hangar', 'workshop', 'runway'].includes(s.stage) ? {cut: true} : {})}); // solid floors only: a cut terrain surface shows sky
  // two sheets laid on each other read as two layers: painted top skin over a primer-green one (old hand-made bl-rivet); same metal = one slab
  const layer = (p: Plan['props'][number]) => !['sheet', 'panel'].includes(p.kind) ? undefined
    : byId.get(p.place?.match(/^on:(.+)$/)?.[1] ?? '')?.kind.match(/^(sheet|panel)$/) ? 'paint_white' : props.some(q => q.place === `on:${p.id}` && ['sheet', 'panel'].includes(q.kind)) ? 'primer' : undefined;
  // hangar sheets / panels are aircraft skin: painted white whatever the plan says (the hand-made bl-window skin; a planned 'aluminium'
  // panel mirrored the dark hangar and read olive-black on the floor, its blue force lines lost: regression check 12-01)
  const skinMat = (p: Plan['props'][number]) => world === 'hangar' && ['sheet', 'panel'].includes(p.kind) ? layer(p) ?? 'paint_white' : undefined;
  const mat = (p: Plan['props'][number]) => (skinMat(p) ?? (materials.includes(p.material ?? '') ? p.material : layer(p) ?? matVariant(p.kind, p.id, world))) as SpecObject['material'];
  // one coin metal per video (the first coin's: its plan material, gold by id, else brushed silver - a chrome mirror blew out white)
  const coinMetal = () => { const c = props.find(q => q.kind === 'coin'); return (c && materials.includes(c.material ?? '') ? c.material : c && /gold/.test(c.id) ? 'gold' : 'aluminium') as SpecObject['material']; };
  for (const p of props) {
    const {w, h} = PROPS[p.kind], [px, py, pz] = pos[p.id];
    const base = {id: p.id, loc: [px, py, pz] as V3, material: mat(p), ...(section.has(p.set) && CUTTABLE.has(p.kind) ? {cut: true} : {}), ...(grow[p.id] ? {scale: r(grow[p.id])} : {})};
    const at = (dz: number): V3 => [px, py, r(pz + dz)];
    switch (p.kind) {
      case 'nail': case 'screw': objects.push({...base, part: p.kind, radius: r(h / 9), length: h}); break;
      case 'nut': objects.push({...base, part: 'nut', radius: w / 2, length: h, bevel: r(h * 0.06)}); break;
      case 'rivet': objects.push({...base, part: 'rivet', radius: r(h / 5), length: r(h * 0.6)}); // set in a sheet: its shank tail below the sheet bucks (old hand-made bl-rivet)
        if (p.place?.startsWith('in:')) objects.push({id: `${p.id}_tail`, part: 'cylinder', material: base.material, radius: r(h / 5 * 0.85), length: r(h * 0.3), rot: [180, 0, 0], loc: [0, 0, 0.001], parent: p.id, ...(base.cut ? {cut: true} : {})});
        break;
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
      // aircraft skin: rivet rows along the edges (old hand-made bl-window panels), on every panel and on sheets in the hangar
      case 'sheet': objects.push({...base, part: 'box', size: [w, r(w * 0.66), h], loc: at(h / 2), bevel: r(h * 0.1), ...(world === 'hangar' ? {rivets: r(w / 28)} : {})}); break;
      case 'panel': {
        const sq = p.shape === 'square', hole = r(w * 0.12);
        objects.push({...base, part: 'box', size: [w, r(w * 0.7), h], loc: at(h / 2), bevel: r(h * 0.15), rivets: r(w / 28), ...(sq ? {} : {holes: [[0, 0]], hole_radius: hole})});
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
      case 'person': if (world && byId.get(p.place?.match(/^in:(.+)$/)?.[1] ?? '')?.kind === 'shaft') {
        // a worker down a shaft, implied (the low-poly figures look like toys next to PBR): hard hat on the floor, a glove on a ladder rung, a work lamp
        const sr = PROPS.shaft.w / 2 - 0.03, rung = -sr * 0.4 - 6 * sr * 0.6, fl = pz + 0.02;
        objects.push({id: p.id, part: 'sphere', material: 'plastic_yellow', radius: 0.14, scale: [1, 1.1, 0.8], loc: [r(px - sr * 0.3), r(py - sr * 0.2), r(fl)]},
          {id: `${p.id}_brim`, part: 'cylinder', material: 'plastic_yellow', radius: 0.17, length: 0.012, loc: [r(px - sr * 0.3), r(py - sr * 0.2), r(fl)]},
          {id: `${p.id}_hand`, part: 'hand', radius: 0.02, length: 0.3, sleeve: [0.95, 0.45, 0.05], rot: [0, 90, 0], loc: [r(px + 0.05), r(py + sr * 0.9 - 0.03), r(pz + 2.95 + rung)]},
          {id: `${p.id}_lamp`, part: 'box', material: 'lamp', color: [1, 0.8, 0.5], size: [0.1, 0.06, 0.12], loc: [r(px + sr * 0.45), r(py - sr * 0.45), r(fl + 0.06)]},
          {id: `${p.id}_glow`, part: 'light', kind: 'point', energy: 10, color: [1, 0.75, 0.45], loc: [r(px + sr * 0.4), r(py - sr * 0.4), r(fl + 0.3)]});
        break;
      } // falls through
      case 'asset': objects.push({...base, part: 'asset', asset: p.kind === 'person' ? (p.asset ?? 'man') : (p.asset ?? 'crate'), material: undefined, rot: [0, 0, 20]}); break;
      case 'arrow': { // a measuring arrow: id "diag" = 1.41 x (a square's diagonal vs its side), turn = yaw, color = paint
        // on a shaft: a measuring arrow from the hole's front-left corner, its side long (diag: corner to corner)
        const hole = p.place?.startsWith('on:') ? byId.get(p.place.slice(3)) : undefined, side = hole?.kind === 'shaft' ? (PROPS.shaft.w - 0.06) : 0;
        const L = r((side || w) * (/diag/.test(p.id) ? 1.41 : 1));
        objects.push({...base, part: 'arrow', radius: r(w * 0.3), length: L, loc: side ? [r(px - side / 2), r(py - side / 2 - (/diag/.test(p.id) ? 0 : 0.12)), r(pz + 0.03)] : at(h), ...(p.turn ? {rot: [0, 0, p.turn] as V3} : {}), ...(p.color ? {color: p.color} : {})}); break;
      }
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
      // historical kit: the id names the content ("pepper_sack", "salt_pile", "spoiled_meat")
      case 'meat': case 'ham': {
        const bad = /spoil|rott|grey|gray|bad/.test(p.id);
        objects.push({...base, part: 'meat', material: 'meat', radius: r(w / 2 / (p.kind === 'ham' ? 1.6 : 1)), ...(p.kind === 'ham' ? {bone: true, color: [0.5, 0.16, 0.1] as V3} : {}), ...(bad ? {color: [0.11, 0.1, 0.05] as V3} : {})}); break; // spoiled: grey-green-brown, dull
      }
      case 'long_table': objects.push({...base, part: 'asset', asset: 'table', height: h, material: undefined, loc: [r(px - w / 4), py, pz]}, {id: `${p.id}_2`, part: 'asset', asset: 'table', height: h, loc: [r(px + w / 4), py, pz]}); break;
      case 'bread': objects.push({...base, part: 'bread', material: 'pastry', radius: r(w / 2.5)}); break;
      // one coin type per video: next to a single coin the stack is the same coin (its metal, its size), not a different gold one
      case 'coins': { const one = props.find(q => q.kind === 'coin'); objects.push({...base, part: 'coins', material: one ? coinMetal() : 'gold', radius: one ? r(PROPS.coin.w / 2) : 0.018, count: 14}); break; }
      case 'pile': objects.push({...base, part: 'pile', radius: w / 2, length: h, thickness: /salt/.test(p.id) ? 0.0028 : 0.0045, material: /salt/.test(p.id) ? 'paint_white' : 'rubber',
        color: p.color ?? (/salt/.test(p.id) ? [0.92, 0.92, 0.9] : /cinnamon|clove|nutmeg/.test(p.id) ? [0.42, 0.2, 0.09] : /saffron/.test(p.id) ? [0.85, 0.3, 0.05] : [0.06, 0.045, 0.03])}); break;
      case 'sack': objects.push({...base, part: 'sack', material: 'burlap', radius: w / 2, length: h, ...(/pepper|spice|corn/.test(p.id) ? {fill: [0.06, 0.045, 0.03] as V3} : /salt|flour|grain/.test(p.id) ? {fill: [0.9, 0.88, 0.82] as V3} : {})}); break;
      case 'jar': objects.push({...base, part: 'jar', material: 'terracotta', radius: w / 2, length: h, ...(p.color ? {color: p.color} : {})}); break;
      // a coin stands on its edge, turned so its face and its reeded rim both show (lying flat the rim was a 3 mm line)
      // 120 fine shallow ridges in bright brushed metal: they read through the raking light (48 deep teeth read as a gear)
      case 'coin': objects.push({...base, part: 'coin', material: coinMetal(), ...(coinMetal() === 'aluminium' ? {color: [0.9, 0.9, 0.92] as V3} : {}), radius: w / 2, length: r(w * 0.11), count: 120,
        ...(/clip|shav|smooth|bitten|cut/.test(p.id) ? {clip: true} : {}), loc: at(w / 2), rot: [90, 0, 55]}); break;
      case 'file': objects.push({...base, part: 'file', radius: w / 2, length: h, loc: at(w * 0.3), rot: [0, 90, 0]}); break; // lies on the table
      case 'engine': { // the bench engine model; ENGINE_GEO has the numbers the 'crank' action needs; the crank web is <id>_crank
        const g = engineGeo(w, pz), id = p.id, dm = 'dark_metal' as const;
        objects.push({...base, part: 'box', size: [r(w * 1.1), r(w * 0.6), r(w * 0.06)], loc: at(w * 0.03), material: dm},
          {id: `${id}_bearing`, part: 'box', size: [r(w * 0.3), r(w * 0.06), r(g.cz - pz)], loc: [px, r(py + w * 0.11), r((g.cz + pz) / 2)], material: dm},
          ...[-1, 1].map(s => ({id: `${id}_post${s > 0 ? 'r' : 'l'}`, part: 'box' as const, size: [r(w * 0.04), r(w * 0.04), r(g.zc1 - pz)] as V3, loc: [r(px + s * g.R * 1.7), py, r((g.zc1 + pz) / 2)] as V3, material: dm})),
          {id: `${id}_crank`, part: 'box', size: [r(g.rc * 0.8), r(w * 0.05), r(g.rc * 2.4)], loc: [px, r(py + w * 0.05), r(g.cz)], material: 'forged'},
          {id: `${id}_pin`, part: 'cylinder', radius: r(g.rc * 0.25), length: r(w * 0.09), rot: [90, 0, 0], loc: [px, r(py + w * 0.06), r(g.cz + g.rc)], material: 'chrome'},
          {id: `${id}_rod`, part: 'box', size: [r(w * 0.045), r(w * 0.03), r(g.l)], loc: [px, py, r(g.cz + g.rc + g.l / 2)], material: 'steel'},
          {id: `${id}_piston`, part: 'cylinder', radius: r(g.R * 0.94), length: r(g.pH), loc: [px, py, r(g.cz + g.rc + g.l + g.off)], material: 'chrome'},
          {id: `${id}_bore`, part: 'cylinder', radius: r(g.R), length: r(g.zc1 - g.zc0), loc: [px, py, r(g.zc0)], material: 'glass'},
          {id: `${id}_head`, part: 'box', size: [r(g.R * 2.8), r(g.R * 2.8), r(w * 0.07)], loc: [px, py, r(g.zc1 + w * 0.035)], material: dm},
          {id: `${id}_intake`, part: 'cylinder', radius: r(g.R * 0.28), length: r(g.R * 0.12), loc: [r(px - g.R * 0.45), py, r(g.zc1 - g.R * 0.12)], material: 'paint_blue', color: [0.15, 0.35, 0.9]},
          {id: `${id}_exhaust`, part: 'cylinder', radius: r(g.R * 0.28), length: r(g.R * 0.12), loc: [r(px + g.R * 0.45), py, r(g.zc1 - g.R * 0.12)], material: 'paint_blue', color: [0.85, 0.15, 0.1]},
          {id: `${id}_plug`, part: 'cylinder', radius: r(g.R * 0.12), length: r(w * 0.09), loc: [px, py, r(g.zc1 + w * 0.07)], material: 'paint_white'},
          {id: `${id}_fire`, part: 'cylinder', radius: r(g.R * 0.92), length: r(g.R * 0.33), loc: [px, py, r(g.tdcTop)], material: 'hot', hidden: true});
        break;
      }
      case 'bus': objects.push({...base, part: 'bus', radius: 1.25, length: w, material: 'paint_blue', ...(p.color ? {color: p.color} : {})}); break;
      case 'sun': case 'earth': objects.push({...base, part: 'sphere', radius: r(w / 2), loc: at(w / 2), material: PROPS[p.kind].mat}); break;
      case 'moon': { // on its orbit round the set's Earth: parented to a pivot at the Earth's centre (the 'orbit' action turns the pivot)
        const e = props.find(q => q.kind === 'earth' && q.set === p.set);
        if (!e) { objects.push({...base, part: 'sphere', radius: r(w / 2), loc: at(w / 2), material: 'moon'}); break; }
        // on the side away from the Sun (on the Sun's side the Moon sat in its glow and every moon close-up was a white disc, c9/pmo-grid2.png)
        const sun = props.find(q => q.kind === 'sun' && q.set === p.set), side = sun && pos[sun.id][0] < pos[e.id][0] ? 1 : -1;
        const er = PROPS.earth.w / 2, c: V3 = [pos[e.id][0], pos[e.id][1], r(pos[e.id][2] + er)], R = r(er * 2 * side);
        // loc stays in world coordinates while compiling (the framing reads it); the space return makes it local to the pivot
        objects.push({id: `${p.id}_pivot`, part: 'sphere', radius: 0.001, loc: c, hidden: true}, {...base, part: 'sphere', radius: r(w / 2), loc: [r(c[0] + R), c[1], c[2]], parent: `${p.id}_pivot`, material: 'moon'});
        pos[p.id] = [r(c[0] + R), c[1], r(c[2] - w / 2)];
        break;
      }
      case 'piggy_bank': objects.push({...base, part: 'piggy_bank', radius: r(w / 2), length: h, material: 'plastic_yellow', ...(p.color ? {color: p.color} : {})}); break;
      case 'banknotes': case 'calculator': case 'paper': case 'envelope': objects.push({...base, part: p.kind, radius: r(w / 2), length: h, ...(p.color ? {color: p.color} : {})}); break;
      case 'pencil': objects.push({...base, part: 'pencil', radius: r(h / 2), length: w, rot: [0, 0, 15]}); break;
      case 'chart': { // a bar chart on a white card: four bars rising left to right (CHART_BARS); the 'grow' family raises them one after another
        objects.push({...base, part: 'box', size: [r(w * 1.05), r(w * 0.35), r(w * 0.02)], loc: at(w * 0.01), material: 'paint_white', color: [0.94, 0.93, 0.9]});
        CHART_BARS.forEach((f, j) => objects.push({id: `${p.id}_bar${j}`, part: 'cylinder', segments: 4, radius: r(w * 0.1), length: r(h * f), rot: [0, 0, 45],
          loc: [r(px + (j - 1.5) * w * 0.24), py, r(pz + w * 0.02)], material: 'paint_blue', color: (p.color as V3 | undefined) ?? [0.15 + j * 0.05, 0.45 + j * 0.1, 0.85 - j * 0.15]}));
        break;
      }
      case 'perfume': case 'beaker': objects.push({...base, part: p.kind, material: 'glass', radius: w / 2, length: h, ...(p.color ? {color: p.color} : {})}); break;
      case 'dropper': objects.push({...base, part: 'dropper', material: 'glass', radius: r(w / 3), length: h, ...(p.color ? {color: p.color} : {})}); break;
      case 'map': objects.push({...base, part: 'map', material: 'parchment', size: [w, r(w * 0.68)]}); break;
      case 'balance': objects.push({...base, part: 'balance', material: 'brass', length: h, tilt: props.some(q => q.place === `on:${p.id}`) ? BALANCE_TILT : 0}); break;
      case 'book': objects.push({...base, part: 'book', material: 'leather', size: [w, r(w * 0.7)]}); break;
      case 'fire': objects.push({...base, part: 'fire', material: undefined, radius: r(w / 2)}, {id: `${p.id}_light`, part: 'light', kind: 'point', energy: 400, color: [1, 0.5, 0.18], loc: at(h)}); break;
      default: if ('asset' in PROPS[p.kind]) objects.push({...base, part: 'asset', asset: (PROPS[p.kind] as {asset: string}).asset, height: h, material: undefined, ...(p.turn ? {rot: [0, 0, p.turn]} : {})});
    }
  }
  // ---- set dressing: up to two kit models behind every prop standing in the row (mid layer close behind, back layer further and to the
  // side), never overlapping a prop or each other, inside the set's back wall - a compiled frame was a lone object on a bare floor where the
  // hand-made bl-window / bl-rivet had a full bench / hangar behind it. Behind = +Y, away from every camera (the cameras look towards +Y).
  const dressKinds = world && !plan.hero ? DRESS[world] ?? [] : []; // the comedy chain plays on its own props
  const taken: [number, number, number, number][] = props.filter(p => pos[p.id]).map(p => { const {w} = PROPS[p.kind], g = grow[p.id] ?? 1, [x, y] = pos[p.id], dy = THIN.has(p.kind) ? 0.15 : w * g / 2; return [x - w * g / 2, x + w * g / 2, y - dy, y + dy]; });
  for (const s of dressKinds.length ? sets : []) {
    const d = stageW[s.id] * 0.7, back = setY[s.id] + (DRESS_BACK[s.stage] ?? 1) * d;
    // none behind a flat thing: it is seen from above, and a green cart behind the skin panel filled every overhead (s3-why-airplane-windows)
    for (const p of props.filter(q => q.set === s.id && !q.place && pos[q.id] && !['arrow', 'smoke', 'sign', 'card', 'splash', 'crowd'].includes(q.kind) && !FLAT_KINDS.has(q.kind))) {
      const hsh = [...p.id].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7), {w: pw} = PROPS[p.kind], [px, py] = pos[p.id];
      const kinds = dressKinds.filter(k => !props.some(q => q.kind === k)), dpy = THIN.has(p.kind) ? 0.15 : pw / 2;
      let placed = 0;
      for (let j = 0; j < kinds.length && placed < 2; j++) {
        const k = kinds[(hsh + j) % kinds.length], {w, h} = PROPS[k], side = (hsh + placed) % 2 ? 1 : -1;
        if (h > Math.max(pw, PROPS[p.kind].h) * 5) continue; // to scale: a 22 cm candle behind a 4 cm coin read as a black stick across its macro
        const x = px + side * (placed ? pw * 0.3 + w * 0.6 : pw * 0.15), y = py + dpy + w * (placed ? 1.4 : 0.6) + 0.05;
        const b: [number, number, number, number] = [x - w * 0.55, x + w * 0.55, y - w * 0.55, y + w * 0.55];
        if (b[3] > back || taken.some(t => b[0] < t[1] && b[1] > t[0] && b[2] < t[3] && b[3] > t[2])) continue;
        taken.push(b); placed++;
        objects.push({id: `dress_${p.id}_${k}`, part: 'asset', asset: (PROPS[k] as {asset: string}).asset, height: h, loc: [r(x), r(y), 0], rot: [0, 0, (hsh + j * 47) % 360 - 180]});
      }
    }
  }
  const obj = (oid: string) => objects.find(x => x.id === oid);
  const top = (pid: string) => pos[pid][2] + (P(pid) === PROPS.airplane ? 6 : P(pid).h) + (lidH[pid] ?? 0); // + a sheet layer laid on it
  // ---- the recurring character (comedy track): one rigged asset that every hero line moves and poses
  const hero = plan.hero, rideBy: Record<string, V3> = {}, heroStates = new Set<string>(), heroAsset = HERO_ASSET; // never the plain mannequin, whatever the plan says (lint flags it)
  let heroPos: V3 | undefined, heroTurn = 0, heroPose = '';
  if (hero) {
    const states = [...new Set(plan.beats.flatMap(b => b.hero?.state ?? []))];
    objects.push({id: 'hero', part: 'asset', asset: heroAsset, anim: heroClip(heroAsset, 'idle'), loc: [0, 0, 0], ...(states.length ? {props: states} : {})});
  }
  const heroAt = (hb: NonNullable<Plan['beats'][number]['hero']>, at: Record<string, V3>): V3 => {
    const [px, py, pz] = at[hb.near], {w: pw} = P(hb.near);
    switch (hb.how ?? (byId.get(hb.near)?.kind === 'crowd' ? 'front' : 'beside')) { // beside a crowd he stood in its edge, people cut into him
      case 'on': return [px, py, r(top(hb.near))];
      case 'in': return [px, py, r(pz + P(hb.near).h * 0.25)];
      case 'hang': return [px, py, r(pz - 1.9)];
      case 'swim': return [r(px - pw / 2 - 1), r(py - 0.5), -1.1]; // shoulders out of the water next to it
      case 'front': return [px, r(py - Math.max(pw, 1) * 0.7), pz];
      default: return [r(px - pw / 2 - 0.5), r(py - 0.3), pz];
    }
  };
  // ---- beats
  const out: SpecBeat[] = [], refs: Set<string>[] = [], caps: number[] = [], heroPts: V3[][] = [], hidden = new Set<string>(), seen = new Set<string>(), off = new Set<string>(), actors = new Map<string, string>();
  let sectionOn = false, prevFocus = '', prevShot = '';
  const stackH: Record<string, number> = {}; // a coin stack's height factor so far (it keeps growing line after line)
  const hotOf: Record<string, string[]> = {}; // live stress hot spots per sheet / panel (a later 'cool' fades them)
  const struck = new Set<string>(); // tools a hit lifted above their target: they float there, so they are on screen only in their lines
  const firstUse = (oid: string, a: Action) => { if (['appear', 'drop', 'grow'].includes(a) && !seen.has(oid)) hidden.add(oid); seen.add(oid); };
  for (let k = 0; k < beats.length; k++) {
    const pb = withVerbs(plan.beats.find(b => b.i === k + 1) ?? plan.beats[Math.min(k, plan.beats.length - 1)], beats[k].text, beats[k].see);
    const heroOn = !!hero && !!pb.hero && byId.has(pb.hero.near), heroFocus = heroOn && pb.focus === 'hero';
    const focus = heroFocus ? pb.hero!.near : byId.has(pb.focus) ? pb.focus : props[0].id, fp = byId.get(focus)!;
    const g = grow[focus] ?? 1; // giant springs under a building: frame them at their grown size
    let w: number = P(focus).w * g, h: number = P(focus).h * g, [fx, fy, fz] = pos[focus], heroSplash = false, pathOff = [0, 0, 0, 0];
    if (fp.kind === 'arrow' && byId.get(fp.place?.slice(3) ?? '')?.kind === 'shaft') w = PROPS.shaft.w * 1.7; // a measuring arrow: frame the whole hole + the diagonal
    if (fp.kind === 'gauge') fz = r(fz + 1 - h / 2); // the dial hangs at eye height (part loc z + 1): aimed at its foot a close showed bare floor
    const acts: NonNullable<SpecBeat['actions']> = [];
    const add = (oid: string, a: Action, tgt?: string) => {
      if (['appear', 'grow'].includes(a) && seen.has(oid) && !off.has(oid)) a = 'pulse';
      if (a === 'glow' && byId.get(oid) && 'asset' in PROPS[byId.get(oid)!.kind]) a = 'pulse';
      if (a === 'crack' && byId.get(oid)?.kind === 'coin') a = 'spin';
      if (a === 'spin' && byId.get(oid)?.kind === 'coin' && pb.shot === 'macro') a = 'none'; // the edge-on macro holds the rim square to the lens (the camera moves) // a crack bar lay across the top of a standing coin like a floating stick (s3-coins 8-11); its damage is the clipped variant // a model keeps its own textures (build.py cannot heat them): it throbs instead // already on screen: it swells, not pops out of nothing again (bl-window's plane re-grew 3x)
      if (off.has(oid) && !['appear', 'drop', 'grow'].includes(a)) acts.push({id: oid, do: 'show', at: [0, 0.02]}); // swapped/hidden earlier, needed again
      off.delete(oid);
      if (['vanish', 'hide'].includes(a)) off.add(oid);
      firstUse(oid, a);
      const op = byId.get(oid), ph = op ? PROPS[op.kind].h : h, loc = obj(oid)?.loc ?? [fx, fy, fz], fxId = `${oid}_fx${k + 1}`;
      const size = op ? Math.max(PROPS[op.kind].w, PROPS[op.kind].h) : w;
      const tz = op ? top(oid) : fz + h;
      if (a === 'none' && op?.kind === 'moon' && obj(`${oid}_pivot`)) a = 'orbit'; // a body in space is never parked: the Moon orbits,
      if (a === 'none' && op?.kind === 'earth') a = 'spin'; // the Earth turns (a 'still' line stays still)
      if (a === 'orbit') { // the Moon goes round the Earth (its pivot turns a third of a circle); the shot frames the whole orbit
        const moon = obj(`${oid}_pivot`) ? oid : props.find(q => q.kind === 'moon' && obj(`${q.id}_pivot`))?.id;
        if (!moon) { acts.push({id: oid, do: 'spin', turns: 0.5, axis: 'z', at: [0.08, 0.92]}); return; }
        const c = obj(`${moon}_pivot`)!.loc!, R = Math.abs((obj(moon)!.loc as number[])[0] - c[0]) + PROPS.moon.w / 2;
        // one whole orbit per line: the Moon is back where the next line's camera looks for it (a third of a turn left every later moon close-up empty)
        acts.push({id: `${moon}_pivot`, do: 'spin', turns: 1, axis: 'z', at: [0.06, 0.94]});
        if (oid === focus) { [fx, fy, fz] = [c[0], c[1], r(c[2] - PROPS.earth.w / 2)]; w = r(2 * R); h = r(PROPS.earth.w); }
        return;
      }
      const firstGrow = op?.kind === 'coins' && stackH[oid] === undefined && ['grow', 'appear'].includes(a);
      if (op?.kind === 'coins') stackH[oid] ??= 1;
      if (op?.kind === 'coins' && !firstGrow && ['grow', 'swell', 'pulse', 'appear'].includes(a)) { // money grows: the stack gets taller and
        // stays taller (a seen stack's grow became a pulse: "coins slightly shift" in the mute test)
        const s0 = stackH[oid], s1 = r(s0 * 1.4); stackH[oid] = s1;
        acts.push({id: oid, do: 'scale', to: [1, 1, s1], at: [0.12, 0.7], ease: 'weight'});
        if (oid === focus) h = h * s1;
        return;
      }
      // these play their own change for an appear / grow / drop: they stay on screen (firstUse hid them for a pop-in that never came: the pig was gone)
      if (['chart', 'piggy_bank'].includes(op?.kind ?? '') && ['appear', 'grow', 'drop'].includes(a)) hidden.delete(oid);
      if (op?.kind === 'chart' && !['still', 'hide', 'vanish', 'swap', 'fall', 'crack'].includes(a)) { // the bars rise one after another
        CHART_BARS.forEach((_, j) => acts.push({id: `${oid}_bar${j}`, do: 'scale', to: [1, 1, 0.001], at: [0, 0.01]},
          {id: `${oid}_bar${j}`, do: 'scale', to: [1, 1, 1], at: [r(0.08 + j * 0.16), r(0.3 + j * 0.16)], ease: 'weight'}));
        return;
      }
      if (op?.kind === 'piggy_bank' && ['none', 'drop', 'appear', 'grow', 'swell', 'pulse'].includes(a)) { // savings go in: a coin drops into the slot, the pig swells a little
        const cid = `${oid}_coin${k + 1}`, pw = PROPS.piggy_bank.w, top0 = pos[oid][2] + PROPS.piggy_bank.h * 0.97;
        objects.push({id: cid, part: 'coin', material: 'gold', radius: r(pw * 0.1), length: r(pw * 0.02), count: 60, rot: [90, 0, 0], loc: [r(pos[oid][0] - pw * 0.03), pos[oid][1], r(top0 + pw * 0.25)], hidden: true});
        if (oid === focus) h = Math.max(h, PROPS.piggy_bank.h + pw * 0.4); // the coin above the slot is in the frame
        acts.push({id: cid, do: 'show', at: [0.08, 0.09]}, {id: cid, do: 'move', by: [0, 0, r(-pw * 0.3)], at: [0.12, 0.45]}, {id: cid, do: 'hide', at: [0.45, 0.46]},
          {id: oid, do: 'scale', to: [1.08, 1.08, 1.08], at: [0.46, 0.7], ease: 'weight'});
        return;
      }
      if (op?.kind === 'engine' && !['still', 'hide', 'vanish', 'appear', 'grow', 'drop', 'swap', 'hit'].includes(a)) { // the engine runs: one full
        // 4-stroke cycle (2 turns: intake, compression, power with the flash, exhaust) over the line; a 'spin' / 'shake' / none line runs it too
        // a line that names one stroke shows just that half turn, slowly (sucks in = intake, squeezes = compression, fires = power, exhaust)
        const g = engineGeo(PROPS.engine.w, pos[oid][2]), st = STROKES.findIndex(re => re.test(beats[k].text.toLowerCase()));
        acts.push({id: `${oid}_crank`, do: 'crank', ...(st >= 0 ? {turns: 0.5, phase: st / 2, at: [0.1, 0.9] as [number, number]} : {turns: 2, at: [0.04, 0.96] as [number, number]}), link: {piston: `${oid}_piston`, rod: `${oid}_rod`, pin: `${oid}_pin`, radius: r(g.rc), rod_len: r(g.l),
          off: r(g.off), intake: `${oid}_intake`, exhaust: `${oid}_exhaust`, lift: r(g.R * 0.25), fire: `${oid}_fire`}});
        return;
      }
      switch (a) {
        case 'appear': acts.push({id: oid, do: 'show', at: [0.1, 0.12]}, {id: oid, do: 'appear', at: [0.12, 0.45], ease: 'weight'}); break;
        case 'grow': acts.push({id: oid, do: 'show', at: [0.1, 0.12]}, {id: oid, do: 'grow', axis: op?.kind === 'map' || op?.kind === 'arrow' ? 'x' : 'z', at: [0.12, 0.6]}); break; // a map unrolls sideways, an arrow extends
        case 'drop': acts.push({id: oid, do: 'show', at: [0.08, 0.1]}, {id: oid, do: 'move', to: loc, at: [0.1, 0.4]}); break;
        case 'vanish': acts.push({id: oid, do: 'vanish', at: [0.15, 0.5]}, {id: oid, do: 'hide', at: [0.5, 0.52]}); break;
        case 'hide': acts.push({id: oid, do: 'hide', at: [0.8, 0.85]}); break;
        case 'fall': { // down a shaft / hole: the long drop; off something: down onto the floor; on the floor already: it topples onto its side
          // (a crate on the floor "fell" 1.5 m into the ground and was gone - user: nothing floating / sinking)
          const z0 = pos[oid]?.[2] ?? 0, hole = op?.kind === 'manhole' || /^(on|in):/.test(op?.place ?? '') && ['shaft', 'manhole'].includes(byId.get(op!.place!.slice(3))?.kind ?? '');
          if (hole || !op) acts.push({id: oid, do: 'move', by: [0, 0, r(-Math.max(ph * 6, 1.5))], at: [0.2, 0.8]}, {id: oid, do: 'rotate', by: [35, 0, 0], at: [0.2, 0.8]});
          else if (z0 > 0.05) { // off the edge of what it stands on (straight down it fell through the table), then onto the floor
            const bw = op.place?.startsWith('on:') && byId.has(op.place.slice(3)) ? PROPS[byId.get(op.place.slice(3))!.kind].w : 0, dx = r(bw * 0.5 + PROPS[op.kind].w * 0.6);
            acts.push({id: oid, do: 'move', by: [dx, 0, 0], at: [0.15, 0.3]}, {id: oid, do: 'move', by: [0, 0, r(-z0)], at: [0.3, 0.55]}, {id: oid, do: 'rotate', by: [20, 0, 0], at: [0.3, 0.55]});
            pos[oid] = [r(pos[oid][0] + dx), pos[oid][1], 0];
          }
          // topples away from the camera (towards it, the crate filled the frame)
          else acts.push({id: oid, do: 'rotate', by: [85, 0, 0], at: [0.2, 0.55], ease: 'weight', antic: 0.05}, {id: oid, do: 'move', by: [0, 0, r(PROPS[op.kind].w * 0.45)], at: [0.2, 0.55]});
          break;
        }
        case 'lift': { // a 10 m building lifted by its own height left the frame (bl-bunker 6)
          const up = r(ph > 2 ? ph * 0.3 : Math.max(ph, size * 0.6));
          acts.push({id: oid, do: 'move', by: [0, 0, up], at: [0.15, 0.7], ease: 'weight'});
          // ... and a lifted thing is set down again at the line's end, so no later line shows it floating in the air (user: "nothing floating")
          if (ph <= 2) acts.push({id: oid, do: 'move', by: [0, 0, -up], at: [0.9, 0.99]});
          break;
        }
        case 'slide_out': acts.push({id: oid, do: 'loosen', by: [0, 0, r(ph * 0.7)], turns: 0.4, wobble: 6, amount: r(ph * 0.03), at: [0.1, 0.9]}); break;
        case 'spin': acts.push({id: oid, do: 'spin', turns: 2, at: [0.1, 0.9]}); break;
        case 'unscrew': acts.push({id: oid, do: 'loosen', turns: -3, by: [0, 0, r(ph * 0.5)], wobble: 3, amount: r(ph * 0.015), at: [0.1, 0.9]}); break;
        case 'squash': acts.push({id: obj(`${oid}_tail`) ? `${oid}_tail` : oid, do: 'squash', amount: 0.4, at: [0.2, 0.8], ease: 'weight'}); break; // a set rivet: the tail bucks, the head stays on the sheet
        case 'glow': {
          if (op && ['sheet', 'panel'].includes(op.kind)) { // stress, not a red-hot slab: hot spots where it concentrates (old hand-made bl-window) -
            // the corners of a square hole, the sides of a round one (smaller), the middle of a plain sheet
            const pw = PROPS[op.kind].w, hr = pw * 0.12, sq = obj(`${oid}_cut`), round = op.kind === 'panel' && !sq;
            const at: [number, number][] = sq ? [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => [a * hr, b * hr]) : round ? [[-hr * 1.1, 0], [hr * 1.1, 0]] : [[0, 0]];
            at.forEach(([dx, dy2], j) => {
              const hid = `${oid}_hot${k + 1}_${j}`;
              objects.push({id: hid, part: 'sphere', material: 'hot', color: [1, 0.04, 0.01], radius: r(pw * (round ? 0.02 : 0.035)), scale: [1, 1, 0.25], loc: [r(loc[0] + dx), r(loc[1] + dy2), r(tz)], hidden: true});
              acts.push({id: hid, do: 'show', at: [0.15, 0.17]}, {id: hid, do: 'appear', at: [0.17, 0.45], ease: 'weight'}); (hotOf[oid] ??= []).push(hid);
            });
            break;
          }
          acts.push({id: oid, do: 'color', to: [0.9, 0.08, 0.03], at: [0.1, 0.5]}, {id: oid, do: 'glow', to: 2, at: [0.1, 0.5]}); break; // 6 blew the coins out white (s3-coins 8)
        }
        case 'cool': if (hotOf[oid]?.length) { for (const hid of hotOf[oid].splice(0)) acts.push({id: hid, do: 'vanish', at: [0.15, 0.6]}, {id: hid, do: 'hide', at: [0.6, 0.62]}); break; }
          acts.push({id: oid, do: 'cool', at: [0.1, 0.8]}); break;
        case 'open': acts.push({id: oid, do: 'open', amount: -100, at: [0.15, 0.85], ease: 'weight'}); break;
        case 'tilt': if (op?.kind === 'balance' && obj(oid)) { // the beam tips (its tilt is baked into the mesh: twins at 6 / 12 / 18 deg take turns);
            // rotating the whole balance knocked it over (c9/pm-grid3.png). The next line finds it as it was.
            const b0 = obj(oid)!, t0 = b0.tilt ?? 0; let prev = oid;
            [6, 12, 18].forEach((d, j) => { const tid = `${oid}_tilt${k + 1}_${j}`, at0 = r(0.3 + j * 0.08); objects.push({...b0, id: tid, tilt: t0 + d, hidden: true});
              acts.push({id: tid, do: 'show', at: [at0, r(at0 + 0.01)]}, {id: prev, do: 'hide', at: [at0, r(at0 + 0.01)]}); prev = tid; });
            acts.push({id: prev, do: 'hide', at: [0.999, 1]}, {id: oid, do: 'show', at: [0.999, 1]}); break;
          }
          if (op && ['sheet', 'panel'].includes(op.kind)) { // a flat sheet flexes and settles back (tilted 70 deg it stood on edge for the rest of bl-window)
            acts.push({id: oid, do: 'rotate', by: [0, 12, 0], at: [0.15, 0.45], ease: 'weight'}, {id: oid, do: 'rotate', by: [0, -12, 0], at: [0.55, 0.85], ease: 'weight'}); break;
          }
          acts.push({id: oid, do: 'rotate', by: [0, op && ['pipe', 'beam'].includes(op.kind) ? -30 : 70, 0], at: [0.15, 0.7], ease: 'weight'}); break; // a lying pipe lifts its far end (+70 swung it into the floor)
        case 'roll': { // tips onto its side (axis along Y), rolls along +X on its radius; framed on its path, later lines find it there
          const by: V3 = [r(size * 4), 0, r(op ? PROPS[op.kind].w / 2 : size / 2)];
          acts.push({id: oid, do: 'rotate', by: [90, 0, 0], at: [0.05, 0.2]}, {id: oid, do: 'move', by, at: [0.2, 0.9]}, {id: oid, do: 'spin', axis: 'y', turns: 2, at: [0.2, 0.9]});
          if (pos[oid]) pos[oid] = [r(pos[oid][0] + by[0]), pos[oid][1], pos[oid][2]]; break;
        }
        // scale `to` is absolute: x the prop's own grown scale (bl-bunker 9: pulsing to 1 shrank the giant springs under a building to 30 cm)
        case 'pulse': for (const [u0, u1, s] of [[0.1, 0.3, 1.15], [0.3, 0.5, 1], [0.5, 0.7, 1.15], [0.7, 0.9, 1]] as const) acts.push({id: oid, do: 'scale', to: r(s * (grow[oid] ?? 1)), at: [u0, u1]}); break;
        case 'swell': acts.push({id: oid, do: 'scale', to: r(1.15 * (grow[oid] ?? 1)), at: [0.15, 0.7], ease: 'weight'}); break;
        case 'shake': {
          acts.push({id: oid, do: 'shake', amount: r(size * 0.02), at: [0.08, 0.92]});
          objects.push({id: fxId, part: 'shakelines', material: 'paint_white', radius: r(size * 0.7), thickness: r(size * 0.025), loc: [loc[0], loc[1], r(loc[2] + ph / 2)], hidden: true});
          acts.push({id: fxId, do: 'show', at: [0.08, 0.1]}, {id: fxId, do: 'shake', amount: r(size * 0.03), at: [0.1, 0.9]}, {id: fxId, do: 'hide', at: [0.95, 0.97]}); break;
        }
        case 'sparks': case 'hit': {
          if (a === 'hit' && tgt && byId.has(tgt) && op?.kind === 'file' && pb.actor !== 'person') {
            // a file rasps: blade flat across the target's top edge, four strokes along the edge, filings pile up below, and a coin shows its
            // shaved flat at the end (s3-coins mute test: a file swung like a hammer read "a wand hovers above coins, no visible change")
            const tp = pos[tgt], tt = top(tgt), L = PROPS.file.h, coin = byId.get(tgt)!.kind === 'coin', ang = coin ? 55 : 0;
            const t: V3 = [Math.cos(ang * Math.PI / 180), Math.sin(ang * Math.PI / 180), 0], n: V3 = [t[1], -t[0], 0], s = r(Math.max(P(tgt).w * 0.6, L * 0.12));
            const o2 = obj(oid)!; struck.add(oid); o2.rot = [90, 0, ang + 90]; // length along the edge, flat face down
            o2.loc = [r(tp[0] - t[0] * L * 0.68 - t[0] * s / 2), r(tp[1] - t[1] * L * 0.68 - t[1] * s / 2), r(tt + PROPS.file.w * 0.09)];
            for (let j = 0; j < 3; j++) acts.push({id: oid, do: 'move', by: [r(t[0] * s * (j % 2 ? -1 : 1)), r(t[1] * s * (j % 2 ? -1 : 1)), 0], at: [r(0.08 + j * 0.2), r(0.28 + j * 0.2)]});
            acts.push({id: oid, do: 'move', by: [r(-t[0] * L * 0.9), r(-t[1] * L * 0.9), r(P(tgt).h * 0.6)], at: [0.66, 0.8]}); // pulled back off: the 85 % frame shows the result
            const dust = `${tgt}_filings${k + 1}`, tm = obj(tgt)?.material, gold = tm === 'gold' || tm === 'brass';
            objects.push({id: dust, part: 'pile', radius: r(P(tgt).w * 0.35), length: r(P(tgt).w * 0.14), thickness: r(P(tgt).w * 0.03), material: gold ? 'brass' : 'matte_alu',
              color: gold ? [0.85, 0.62, 0.25] : [0.78, 0.78, 0.8], loc: [r(tp[0] + n[0] * P(tgt).w * 0.45), r(tp[1] + n[1] * P(tgt).w * 0.45), tp[2]], hidden: true});
            acts.push({id: dust, do: 'show', at: [0.1, 0.11]}, {id: dust, do: 'grow', axis: 'z', at: [0.11, 0.7]}, {id: dust, do: 'hide', at: [0.999, 1]});
            const co = obj(tgt);
            if (coin && co && !co.clip) { // the flat bite appears where the file worked; the next line finds the whole coin again
              const sid = `${tgt}_shaved${k + 1}`; objects.push({...co, id: sid, clip: true, hidden: true});
              acts.push({id: sid, do: 'show', at: [0.6, 0.61]}, {id: tgt, do: 'hide', at: [0.6, 0.61]}, {id: sid, do: 'hide', at: [0.999, 1]}, {id: tgt, do: 'show', at: [0.999, 1]});
            }
          } else if (a === 'hit' && tgt && byId.has(tgt) && op && 'tool' in PROPS[op.kind] && pb.actor !== 'person') {  // tool lies above the target and strikes it twice
            const tp = pos[tgt], tt = top(tgt), L = PROPS[op.kind].h, rr = L / 24;
            const o2 = obj(oid)!; struck.add(oid); o2.rot = [0, 90, 0]; o2.loc =[r(tp[0] - L - rr * 0.2), tp[1], r(tt + rr * 4.4 + rr * 0.3)];
            for (const [u0, u1, deg] of [[0.1, 0.3, 60], [0.3, 0.4, 90], [0.5, 0.7, 60], [0.7, 0.8, 90]] as const) acts.push({id: oid, do: 'rotate', to: [0, deg, 0], at: [u0, u1]});
            if (byId.get(tgt)!.kind === 'nail') acts.push({id: tgt, do: 'move', by: [0, 0, r(-P(tgt).h * 0.15)], at: [0.4, 0.8]}); // the head stays proud (sunk flush, the next macro had nothing to show)
          }
          if (a === 'sparks' || op?.kind === 'torch') {
            objects.push({id: fxId, part: 'sparks', radius: r(size * 0.8), count: 50, loc: [loc[0], loc[1], r(op?.kind === 'torch' ? loc[2] : tz)], hidden: true});
            acts.push({id: fxId, do: 'show', at: [0.12, 0.14]}, {id: fxId, do: 'spin', turns: 3, at: [0.14, 0.9]}, {id: fxId, do: 'hide', at: [0.9, 0.92]});
          }
          break;
        }
        case 'crack': {
          if (op?.kind === 'airplane' && obj(oid)) { // "broke apart": the jet splits behind the wing, the halves drift apart nose-down / tail-down
            const L = PROPS.airplane.w, o0 = obj(oid)!, fr = `${oid}_front${k + 1}`, bk = `${oid}_back${k + 1}`;
            objects.push({...o0, id: fr, split: 'front', split_x: -3, hidden: true}, {...o0, id: bk, split: 'back', split_x: -3, hidden: true});
            acts.push({id: oid, do: 'hide', at: [0.22, 0.23]}, {id: fr, do: 'show', at: [0.22, 0.23]}, {id: bk, do: 'show', at: [0.22, 0.23]},
              {id: fr, do: 'move', by: [r(L * 0.12), 0, r(-L * 0.04)], at: [0.25, 0.85], ease: 'weight'}, {id: fr, do: 'rotate', by: [0, 10, 0], at: [0.25, 0.85]},
              {id: bk, do: 'move', by: [r(-L * 0.1), 0, r(-L * 0.03)], at: [0.25, 0.85], ease: 'weight'}, {id: bk, do: 'rotate', by: [0, -8, 0], at: [0.25, 0.85]},
              {id: fr, do: 'hide', at: [0.999, 1]}, {id: bk, do: 'hide', at: [0.999, 1]}, {id: oid, do: 'show', at: [0.999, 1]});
            break;
          }
          // fatigue cracks from a rivet / nail / screw hole: three short cracks radiate across the sheet it sits in, from the fastener
          // (on the fastener itself a crack bar floated over a giant rivet head, s3-why-airplane-windows 4)
          const base = /^in:/.test(op?.place ?? '') ? op!.place!.slice(3) : '', fastener = ['rivet', 'nail', 'screw', 'bolt'].includes(op?.kind ?? '') && byId.has(base);
          if (fastener) {
            const bs = Math.max(PROPS[byId.get(base)!.kind].w, 0.2), cl = r(bs * 0.22), bz = r(top(base) + 0.001);
            [20, 145, 265].forEach((deg, j) => { objects.push({id: `${fxId}_${j}`, part: 'crack', material: 'crack', glow: true, radius: r(cl * 0.08), length: cl, thickness: r(cl * 0.06), branches: 1, anchor: 'start', depth: 1,
              loc: [loc[0], loc[1], bz], rot: [0, 0, deg], hidden: true});
              acts.push({id: `${fxId}_${j}`, do: 'show', at: [r(0.1 + j * 0.06), r(0.11 + j * 0.06)]}, {id: `${fxId}_${j}`, do: 'grow', axis: 'x', at: [r(0.11 + j * 0.06), r(0.6 + j * 0.06)]}); });
            if (oid === focus) { [fx, fy, fz] = [loc[0], loc[1], r(bz - 0.01)]; w = r(cl * 2.6); h = r(Math.max(ph, cl * 0.4)); }
            break;
          }
          // a panel cracks out of its hole's corner towards its own corner, thick, dark with a red-hot core, growing over the line; the shot
          // frames the hole and the whole crack path (a thin black line ran off the panel's edge out of a tiny dark hole)
          // (from the FRONT hole corner, -45 deg towards the camera: the close / macro framing below looks there)
          const len = r(size * 0.42), hole = op?.kind === 'panel' ? size * 0.12 : 0, ang = hole ? -45 : 25;
          const sx = r(loc[0] + (hole || -size * 0.1)), sy = r(loc[1] + (hole ? -hole : -size * 0.05));
          objects.push({id: fxId, part: 'crack', material: 'crack', glow: true, radius: r(len * 0.07), length: len, thickness: r(len * 0.045), branches: 3, anchor: 'start', depth: 1, loc: [sx, sy, r(tz + 0.001)], rot: [0, 0, ang], hidden: true});
          acts.push({id: fxId, do: 'show', at: [0.1, 0.12]}, {id: fxId, do: 'grow', axis: 'x', at: [0.12, 0.75]});
          break;
        }
        case 'flow': {
          const sq = op?.shape === 'square';
          // bold bright lines (0.5 % thick dark blue ones vanished at phone size, s3-why-airplane-windows 10)
          objects.push({id: fxId, part: 'flowlines', material: 'paint_blue', color: [0.05, 0.45, 1], radius: r(size * 0.12), length: r(size * 0.95), thickness: r(size * 0.011), count: 10, spacing: r(size * 0.06), shape: sq ? 'square' : 'round', loc: [loc[0], loc[1], r(tz + 0.002)], hidden: true, ...(pb.shot === 'section' ? {cut: true} : {})}); // a cutaway cuts its stress lines too
          acts.push({id: fxId, do: 'show', at: [0.1, 0.12]}, {id: fxId, do: 'grow', axis: 'x', at: [0.12, 0.6]}, {id: fxId, do: 'hide', at: [0.97, 0.99]}); break;
        }
        case 'arrows': {
          if (op && ['panel', 'sheet'].includes(op.kind)) { // stress on a sheet with a window: four big bright arrows push in from its corners onto the
            // hole's corners (the blue side arrows read as nothing at phone size, s3-why-airplane-windows 5)
            for (const [j, deg] of [45, 135, 225, 315].entries()) {
              const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180), d0 = size * 0.62, aid = `${fxId}_${j}`;
              objects.push({id: aid, part: 'arrow', material: 'plastic_yellow', color: [1, 0.42, 0.05], radius: r(size * 0.1), length: r(size * 0.28), thickness: r(size * 0.03),
                rot: [0, 0, deg + 180], loc: [r(loc[0] + c * d0), r(loc[1] + s * d0), r(tz + size * 0.02)], hidden: true});
              acts.push({id: aid, do: 'show', at: [0.08, 0.1]}, {id: aid, do: 'move', by: [r(-c * size * 0.22), r(-s * size * 0.22), 0], at: [0.1, 0.7], ease: 'weight'}, {id: aid, do: 'hide', at: [0.97, 0.99]});
            }
            break;
          }
          for (const [j, deg] of [0, 90, 180, 270].entries()) {
            const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180), d0 = size * 0.6;
            objects.push({id: `${fxId}_${j}`, part: 'arrow', radius: r(size * 0.12), length: r(size * 0.35), thickness: r(size * 0.04), rot: [0, 0, deg], loc: [r(loc[0] + c * d0), r(loc[1] + s * d0), r(loc[2] + ph / 2)], hidden: true});
            acts.push({id: `${fxId}_${j}`, do: 'show', at: [0.1, 0.12]}, {id: `${fxId}_${j}`, do: 'move', by: [r(c * size * 0.3), r(s * size * 0.3), 0], at: [0.12, 0.8]}, {id: `${fxId}_${j}`, do: 'hide', at: [0.95, 0.97]});
          }
          break;
        }
        case 'swap': if (tgt && byId.has(tgt)) {
          // a swap between two of one kind (square panel -> round panel) happens in place: the new one takes the old one's spot (shown at its own
          // spot it was off screen and the shot was an empty floor, s3-why-airplane-windows 9); later lines find it there
          const to = obj(tgt);
          if (byId.get(tgt)!.kind === op?.kind && to && obj(oid)?.loc && !seen.has(tgt)) { to.loc = [...obj(oid)!.loc!] as V3; pos[tgt] = [...pos[oid]] as V3; }
          if (!seen.has(tgt)) hidden.add(tgt); seen.add(tgt); off.add(oid); off.delete(tgt); acts.push({id: oid, do: 'hide', at: [0.3, 0.32]}, {id: tgt, do: 'show', at: [0.3, 0.32]}); } break;
        case 'walk': acts.push({id: oid, do: 'move', by: [r(size * 2), 0, 0], at: [0.1, 0.9]}); break;
        case 'drive': case 'fly': { // vehicles: along +X (fly also climbs); a hero on/in/under it rides along; later lines find it where it stopped
          const by: V3 = a === 'fly' ? [r(size * 1.2), 0, r(size * 0.3)] : [r(size * 1.5), 0, 0];
          acts.push({id: oid, do: 'move', by, at: [0.1, 0.9], ease: 'weight'}); rideBy[oid] = by; if (pos[oid]) pos[oid] = [r(pos[oid][0] + by[0]), pos[oid][1], r(pos[oid][2] + by[2])]; break;
        }
        case 'splash': {
          if (heroFocus && oid === focus) { heroSplash = true; break; } // splashes where the hero lands (below)
          const sz = Math.max(size, 1);
          objects.push({id: fxId, part: 'splash', radius: r(sz * 0.4), length: r(sz), loc: [loc[0], loc[1], loc[2]], hidden: true});
          acts.push({id: fxId, do: 'show', at: [0.1, 0.12]}, {id: fxId, do: 'appear', at: [0.12, 0.4]}, {id: fxId, do: 'hide', at: [0.95, 0.97]}); break;
        }
        case 'drip': { // lab: drops fall from the dropper (moved over the beaker) into the beaker and a tinted layer rises on its liquid
          // (s3-parfume mute test: "abstract shapes, no visible change"); without a beaker the thing just pulses
          const setOf = byId.get(oid)?.set, c = [tgt, oid, ...props.filter(p => p.set === setOf).map(p => p.id)].find(id => id && byId.get(id)?.kind === 'beaker');
          if (!c || !obj(c)?.loc) { acts.push({id: oid, do: 'scale', to: [1.12, 1.12, 1.12], at: [0.2, 0.5]}, {id: oid, do: 'scale', to: [1, 1, 1], at: [0.5, 0.8]}); break; }
          const cl = obj(c)!.loc!, cr = PROPS.beaker.w / 2, cL = PROPS.beaker.h, dp = props.find(p => p.set === setOf && p.kind === 'dropper');
          const tint: V3 = (dp?.color as V3 | undefined) ?? (byId.get(oid)?.color as V3 | undefined) ?? [1, 0.62, 0.15], tipZ = cl[2] + cL * 1.12;
          if (oid === focus && dp) h = Math.max(h, tipZ + PROPS.dropper.h * 0.45 - fz); // frame the dropper's tip + glass over the beaker too
          if (dp && obj(dp.id)?.loc) { // the dropper hangs over the beaker for this line, tip down, and goes back to its place at the end
            const dl = obj(dp.id)!.loc!, by: V3 = [r(cl[0] - dl[0]), r(cl[1] - dl[1]), r(tipZ - dl[2])];
            acts.push({id: dp.id, do: 'move', by, at: [0, 0.12]}, {id: dp.id, do: 'move', by: by.map(v => -v) as V3, at: [0.97, 1]});
          }
          for (let j = 0; j < 3; j++) { // three drops, one after the other
            const did = `${c}_drop${k + 1}_${j}`, t0 = 0.16 + j * 0.2;
            objects.push({id: did, part: 'sphere', radius: r(cr * 0.09), material: 'glass', color: tint, loc: [cl[0], cl[1], r(tipZ)], hidden: true});
            acts.push({id: did, do: 'show', at: [r(t0), r(t0 + 0.01)]}, {id: did, do: 'move', by: [0, 0, r(cL * 0.58 - cL * 1.12)], at: [r(t0 + 0.02), r(t0 + 0.12)]}, {id: did, do: 'hide', at: [r(t0 + 0.12), r(t0 + 0.13)]});
          }
          const lid = `${c}_layer${k + 1}`; // the new layer on top of the 55 % liquid
          objects.push({id: lid, part: 'cylinder', radius: r(cr * 0.955), length: r(cL * 0.25), material: 'glass', color: tint, loc: [cl[0], cl[1], r(cl[2] + cL * 0.58)], hidden: true});
          acts.push({id: lid, do: 'show', at: [0.27, 0.28]}, {id: lid, do: 'grow', axis: 'z', at: [0.28, 0.82]});
          break;
        }
        case 'inspect': { // "check / you see / examine": a magnifying glass glides in front of the thing and holds over it (the CC0 model
          // stands upright: lens on top); a still coin under a camera push read "no visible change"
          // lying on its side (rot Y 90: the handle points to -X, the lens disc still faces the camera), lens centre on the thing's centre;
          // upright, its black handle stood in front of the coin (c9/lens-grid.png)
          const mh = r(Math.max(size * 1.4, 0.08)), lid = `${oid}_lens${k + 1}`, /* its ring inside a close-up frame (2.2x was all lens) */ cy = loc[1] - Math.max(PROPS[op?.kind ?? 'box'].w * 0.6, 0.02), cz = tz - ph / 2;
          objects.push({id: lid, part: 'asset', asset: 'magnifier', height: mh, rot: [0, 90, 0], loc: [r(loc[0] - mh * 0.75 - size * 1.6), r(cy), r(cz)], hidden: true});
          acts.push({id: lid, do: 'show', at: [0.08, 0.09]}, {id: lid, do: 'move', by: [r(size * 1.6), 0, 0], at: [0.1, 0.55], ease: 'weight'}, {id: lid, do: 'hide', at: [0.999, 1]});
          break;
        }
        case 'strike': { // lightning: a jagged blue-white bolt from the sky onto the thing's top, twice (a flicker), with a flash of light
          const drop = r(Math.max(size * 2.5, 3)), top0 = tz, bid = `${oid}_bolt${k + 1}`, lid = `${oid}_flash${k + 1}`;
          // crack lies along X with its zigzag in Y: rot [90, 90, 0] runs it down -Z with the zigzag across the screen
          objects.push({id: bid, part: 'crack', radius: r(drop * 0.05), length: drop, thickness: r(drop * 0.006), branches: 4, anchor: 'start', depth: 1, rot: [90, 90, 0],
            material: 'lamp', color: [0.75, 0.85, 1], loc: [loc[0], loc[1], r(top0 + drop)], hidden: true},
            {id: lid, part: 'light', kind: 'point', energy: r(drop * drop * 150), /* 600 blew the road out white */ color: [0.7, 0.8, 1], loc: [r(loc[0] - drop * 0.2), r(loc[1] - drop * 0.3), r(top0 + drop * 0.5)], hidden: true});
          // the second flash spans 85 %: the start / end stills of the vision check then differ (no bolt -> bolt)
          for (const [t0, t1] of [[0.3, 0.4], [0.78, 0.9]]) for (const id of [bid, lid]) acts.push({id, do: 'show', at: [t0, r(t0 + 0.01)]}, {id, do: 'hide', at: [r(t1 - 0.01), t1]});
          if (oid === focus) h = Math.max(h, top0 - fz + drop * 0.85); // the bolt is in the frame
          break;
        }
        case 'evaporate': { // scent / vapour rises off the thing: three wavy tinted wisps with arrowheads grow up out of its top (a volumetric
          // column on the white lab wall was invisible); flowlines lie along X in XY: rot [90, -90, 0] stands them up facing the camera
          const tint: V3 = (byId.get(oid)?.color as V3 | undefined) ?? [0.95, 0.5, 0.2], len = r(size * 1.05);
          objects.push({id: fxId, part: 'flowlines', radius: r(size * 0.01), length: len, count: 3, spacing: r(size * 0.22), thickness: r(size * 0.018), wave: r(size * 0.05),
            material: 'paint_blue', color: tint, rot: [90, -90, 0], loc: [loc[0], loc[1], r(top(oid) + size * 0.03)], hidden: true});
          // they grow about their centre: rising by half their length in the same window keeps the lower end on the thing
          acts.push({id: fxId, do: 'show', at: [0.1, 0.11]}, {id: fxId, do: 'grow', axis: 'x', at: [0.11, 0.75]}, {id: fxId, do: 'move', by: [0, 0, r(len / 2)], at: [0.11, 0.75]}, {id: fxId, do: 'hide', at: [0.999, 1]});
          if (oid === focus) h = Math.max(h, top(oid) + len + size * 0.1 - fz); // frame the wisps too
          break;
        }
        case 'needle': if (obj(`${oid}_needle`)) acts.push({id: `${oid}_needle`, do: 'rotate', to: [0, 110, 0], at: [0.15, 0.7], ease: 'weight', antic: 0.05}); break;
        default: break;
      }
    };
    if (section.has(fp.set) && (pb.shot === 'section') !== sectionOn) { sectionOn = !sectionOn; acts.push({id: 'section', do: 'move', to: [0, sectionOn ? fy : -1e6, 0], at: [0, 0.2]}); }
    const pos0 = {...pos}; // where things stand at the line's start (a drive moves pos)
    add(focus, pb.action, pb.target);
    { // a damage line on the clipped coin shows the damage happen in the shot: the whole coin first, the shaved one from 45 % (a clipped coin
      // that just sat there read "coin appears same in both frames" to the vision check)
      const co = obj(focus);
      if (fp.kind === 'coin' && co?.clip && prevFocus !== focus && DAMAGE.test(beats[k].text.toLowerCase()) && !/\?\s*$/.test(beats[k].text.trim())) {
        const {clip: _c, ...whole} = co, wid = `${focus}_whole${k + 1}`;
        objects.push({...whole, id: wid, hidden: true});
        acts.push({id: wid, do: 'show', at: [0, 0.01]}, {id: focus, do: 'hide', at: [0, 0.01]}, {id: wid, do: 'hide', at: [0.45, 0.46]}, {id: focus, do: 'show', at: [0.45, 0.46]});
      } else if (fp.kind === 'coin' && co && !co.clip && RIDGED.test(beats[k].text.toLowerCase())) { // "mints added ridges": a smooth rim, reeded from 45 %
        const sid = `${focus}_smooth${k + 1}`;
        objects.push({...co, id: sid, count: 0, hidden: true});
        acts.push({id: sid, do: 'show', at: [0, 0.01]}, {id: focus, do: 'hide', at: [0, 0.01]}, {id: sid, do: 'hide', at: [0.45, 0.46]}, {id: focus, do: 'show', at: [0.45, 0.46]});
      }
    }
    { // a focus that drives/flies away is framed on the middle of its path (the ferry left an empty sea at 60 %)
      const d = pos[focus].map((v, j) => v - pos0[focus][j]), len = Math.hypot(...d);
      // the focus box stays on the vehicle (it rides with focus_id's move by; centred on the path it was counted twice: the comedy bus a dot)
      if (len > 0) { [fx, fy, fz] = [r(fx + d[0] / 2), r(fy + d[1] / 2), r(fz + d[2] / 2)]; w += len * 0.5; pathOff = [d[0] / 2, d[1] / 2, d[2] / 2, len * 0.5]; }
    }
    for (const x of pb.also ?? []) if (byId.has(x.id)) add(x.id, x.action, pb.target);
    // the recurring character (comedy): teleports to this line's spot at its first frame (the camera whips between sets), plays the pose,
    // keeps every state prop once added, rides a vehicle he is on/in/under
    if (heroOn) {
      const hb = pb.hero!, start = heroAt(hb, pos0), heroObj = obj('hero')!;
      if (!heroPos) { heroObj.loc = start; heroObj.anim = heroClip(heroAsset, hb.pose); heroPose = hb.pose; heroTurn = hb.turn ?? 0; if (heroTurn) heroObj.rot = [0, 0, heroTurn]; }
      else if (start.some((v, j) => Math.abs(v - heroPos![j]) > 1e-3) || (hb.turn ?? 0) !== heroTurn) {
        heroTurn = hb.turn ?? 0; acts.push({id: 'hero', do: 'place', to: start, rot: [0, 0, heroTurn], at: [0, 0.01]});
      }
      if (hb.pose !== heroPose) { heroPose = hb.pose; acts.push({id: 'hero', do: 'play', anim: heroClip(heroAsset, hb.pose), at: [0.01, 0.03]}); }
      for (const s of hb.state ?? []) if (!heroStates.has(s)) { heroStates.add(s); acts.push({id: `hero_${s}`, do: 'show', at: [0, 0.02]}); }
      const ride = ['on', 'in', 'hang'].includes(hb.how ?? '') ? rideBy[hb.near] : undefined, g = hb.go ?? [0, 0, 0];
      const go: V3 = [r(g[0] + (ride?.[0] ?? 0)), r(g[1] + (ride?.[1] ?? 0)), r(g[2] + (ride?.[2] ?? 0))];
      if (hb.arc) {
        const half = (u: number): V3 => [r(go[0] / 2), r(go[1] / 2), r(go[2] / 2 + u)];
        acts.push({id: 'hero', do: 'move', by: half(hb.arc), at: [0.05, 0.45]}, {id: 'hero', do: 'move', by: half(-hb.arc), at: [0.45, 0.85]});
      } else if (go.some(v => v)) acts.push({id: 'hero', do: 'move', by: go, at: ride ? [0.1, 0.9] : [0.05, 0.95], ...(ride ? {ease: 'weight' as const} : {})}); // rides the vehicle's weighted move
      const end: V3 = [r(start[0] + go[0]), r(start[1] + go[1]), r(start[2] + go[2])];
      if (heroSplash) {
        const fxId = `hero_splash${k + 1}`;
        objects.push({id: fxId, part: 'splash', radius: 0.8, length: 2.4, loc: [end[0], end[1], 0], hidden: true});
        acts.push({id: fxId, do: 'show', at: [0.8, 0.82]}, {id: fxId, do: 'appear', at: [0.82, 0.95]}, {id: fxId, do: 'hide', at: [0.99, 1]});
      }
      // cartoon gags (ref G: every attempt backfires in a different way), all from existing parts / actions
      const gfx = `hero_${hb.gag}${k + 1}`, head: V3 = [end[0], end[1], r(end[2] + 1.62)]; // round the head: a ring above it left a close shot's frame
      switch (hb.gag) {
        case 'squash': acts.push({id: 'hero', do: 'squash', amount: 0.65, at: [0.2, 0.5], ease: 'weight'}, {id: 'hero', do: 'scale', to: 1, at: [0.85, 0.97], ease: 'weight', antic: 0}); break; // pancake (stretches up first), pops back with a wobble
        case 'spin': acts.push({id: 'hero', do: 'spin', turns: 4, at: [0.1, 0.85]}); break;
        // crouch (anticipation), stretch as he shoots up; he leaves the frame late (shot at 0.4 the line held an empty street for its second half)
        case 'launch': acts.push({id: 'hero', do: 'squash', amount: 0.3, at: [0.42, 0.6], ease: 'weight', antic: 0, over: 0}, {id: 'hero', do: 'scale', to: [0.8, 0.8, 1.4], at: [0.6, 0.66]}, {id: 'hero', do: 'move', by: [0, 0, 14], at: [0.66, 0.86]}, {id: 'hero', do: 'scale', to: 1, at: [0.95, 0.97]});
          end[2] = r(end[2] + 14); break; // shot out of the top of the frame
        case 'shiver':
          acts.push({id: 'hero', do: 'shake', amount: 0.05, axis: 'x', at: [0.08, 0.92]});
          objects.push({id: gfx, part: 'shakelines', material: 'paint_white', radius: 0.7, thickness: 0.03, loc: [end[0], end[1], r(end[2] + 1.1)], hidden: true});
          acts.push({id: gfx, do: 'show', at: [0.08, 0.1]}, {id: gfx, do: 'shake', amount: 0.05, at: [0.1, 0.9]}, {id: gfx, do: 'hide', at: [0.95, 0.97]}); break;
        case 'boom': // blast: a big spark burst + a ring of arrows flying out, he is blown off his feet
          objects.push({id: gfx, part: 'sparks', radius: 1.6, count: 90, loc: [end[0], end[1], r(end[2] + 0.9)], hidden: true});
          acts.push({id: gfx, do: 'show', at: [0.1, 0.12]}, {id: gfx, do: 'spin', turns: 2, at: [0.12, 0.6]}, {id: gfx, do: 'hide', at: [0.6, 0.62]}, {id: 'hero', do: 'play', anim: heroClip(heroAsset, 'fall'), at: [0.12, 0.14]});
          heroPose = 'fall'; break;
        case 'dizzy': // stars circling his head: a small spark ring spinning above him for the whole line
          objects.push({id: gfx, part: 'sparks', radius: 0.35, count: 10, loc: head, hidden: true});
          acts.push({id: gfx, do: 'show', at: [0.05, 0.07]}, {id: gfx, do: 'spin', turns: 5, at: [0.07, 0.95]}, {id: gfx, do: 'hide', at: [0.97, 0.99]}); break;
        case 'bounce': // boing: three hops, each lower (1.2, 0.6, 0.25 m)
          for (const [k2, hh] of [1.2, 0.6, 0.25].entries()) { const u0 = 0.1 + k2 * 0.2; acts.push({id: 'hero', do: 'move', by: [0, 0, hh], at: [r(u0), r(u0 + 0.1)]}, {id: 'hero', do: 'move', by: [0, 0, -hh], at: [r(u0 + 0.1), r(u0 + 0.2)]}); }
          break;
        case 'tumble': // head over heels: one flip in the air
          acts.push({id: 'hero', do: 'move', by: [0, 0, 0.9], at: [0.15, 0.45]}, {id: 'hero', do: 'move', by: [0, 0, -0.9], at: [0.45, 0.75]}, {id: 'hero', do: 'rotate', by: [0, 360, 0], at: [0.15, 0.75]}); break;
        case 'stretch': // yanked like rubber: tall and thin, then snaps back
          acts.push({id: 'hero', do: 'scale', to: [0.7, 0.7, 1.6], at: [0.2, 0.4], ease: 'weight'}, {id: 'hero', do: 'scale', to: [1, 1, 1], at: [0.75, 0.88], ease: 'weight', antic: 0, over: 0.2}); break;
        default: break;
      }
      // reaction hold: the gag lands >= 0.4 s before the line ends and he freezes in it (the payoff reads; a gag still moving at the cut is lost)
      const holdU = Math.max(0.5, 1 - 0.4 / Math.max(0.1, beats[k].end - beats[k].start));
      const moves = acts.filter(x => x.id === 'hero' && !['show', 'hide', 'play', 'place'].includes(x.do)), last = Math.max(0, ...moves.map(x => x.at![1]));
      if (!ride && last > holdU) for (const x of moves) x.at = [r(x.at![0] * holdU / last), r(x.at![1] * holdU / last)];
      heroPos = end;
      if (heroFocus) { w = Math.max(0.8, Math.hypot(...go) * 0.7); h = hb.gag === 'stretch' ? 2.9 : hb.gag === 'bounce' ? 3.0 : hb.gag === 'tumble' ? 2.8 : 1.8; /* a stretched / bouncing hero needs the headroom */ /* a fall counts too: an overhead 2.9 m above the landing spot had him fall through the lens */ [fx, fy, fz] = [r((start[0] + end[0]) / 2), r((start[1] + end[1]) / 2), Math.min(start[2], end[2])]; }
      else if (fp.kind !== 'phone') { // the line names him but looks at a prop: frame both (the hydrant medium framed the hydrant, he stood outside the frame); a phone is a screen insert
        const at = hb.gag === 'launch' ? [start] : [start, end], xs = [fx - w / 2, fx + w / 2, ...at.flatMap(p => [p[0] - 0.35, p[0] + 0.35])];
        const ys = [fy - w / 2, fy + w / 2, ...at.flatMap(p => [p[1] - 0.35, p[1] + 0.35])], zs = [fz, fz + h, ...at.flatMap(p => [p[2], p[2] + 1.8])];
        const [x0, x1, y0, y1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), Math.min(...zs), Math.max(...zs)];
        [fx, fy, fz, w, h] = [r((x0 + x1) / 2), r((y0 + y1) / 2), r(z0), r(Math.max(x1 - x0, y1 - y0)), r(z1 - z0)]; pathOff = [0, 0, 0, 0]; // the union box is framed whole
      }
      if (fp.kind !== 'phone') heroPts[k] = (hb.gag === 'launch' ? [start] : [start, end]).flatMap(p => [p, [p[0], p[1], r(p[2] + 1.7)] as V3]); // feet + head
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
    const shot0: Shot = pb.shot === prevShot ? SHOT_ALT[pb.shot] : pb.shot; // variety rule: never the same shot twice in a row
    // whole-body gags (flip, hops, stretch) read only on a full figure: medium (dutch when medium was the last one); wide made him a dot, close cut him off
    const shot: Shot = heroFocus && ['tumble', 'bounce', 'stretch'].includes(pb.hero?.gag ?? '') && !['medium', 'dutch'].includes(shot0) ? (prevShot === 'medium' ? 'dutch' : 'medium') : shot0;
    // a close / macro on an airliner is its skin: the forward window belt (windows, rivet rows, seams) on the camera side, 4 m wide (the old
    // hand-made bl-window opened on it; a close on the whole 38 m plane from 100 m away was a toy on the floor)
    const skin = fp.kind === 'airplane' && !heroOn && (shot === 'close' || shot === 'macro');
    if (skin) [fx, fy, fz, w, h] = [r(fx + 6), r(fy - 1.87), r(obj(focus)!.loc![2] + 0.1), shot === 'macro' ? 1.6 : 4, 1.2];
    // a cutaway of a flat sheet / panel = its hole corner on the cut line, from above (square-on and level, the 3 cm cut was a sliver: bl-window 5)
    const cutFlat = shot === 'section' && ['sheet', 'panel'].includes(fp.kind) && !heroOn;
    if (cutFlat) [fx, w] = [r(fx + (fp.kind === 'panel' ? w * 0.12 : 0)), r(w * 0.5)];
    // a close on a panel = its hole and the corners round it, a macro = one front corner (the hand-made bl-window filled the 9:16 frame with
    // the hole / the cracked corner; the whole 1.4 m panel lay as a thin strip across a dark floor)
    else if (fp.kind === 'panel' && !heroOn && (shot === 'close' || shot === 'macro')) {
      const hole = w * 0.12, cl = w * 0.42 * Math.SQRT1_2; // a crack line: the front hole corner and the whole crack (it runs -45 deg, towards the camera)
      if (pb.action === 'crack') [fx, fy, w] = [r(fx + hole + cl * 0.45), r(fy - hole - cl * 0.45), r(w * (shot === 'macro' ? 0.42 : 0.6))];
      else [fx, fy, w] = shot === 'macro' ? [r(fx + hole), r(fy - hole), r(w * 0.3)] : [fx, fy, r(w * 0.55)];
    }
    // a cutaway of a building = the cut and what is around / above it (bl-bunker 3: a 10 m building cut square-on filled the frame with its
    // floor slabs, a striped wall); an opening door = its whole swing round the hinge at x - h / 2 (bl-bunker 11 framed the opening: bare rock)
    if (shot === 'section' && ['building', 'cabin'].includes(fp.kind) && !heroOn) [w, h] = [r(w * 2.4), r(h * 1.6)];
    if (fp.kind === 'door' && pb.action === 'open' && !heroOn) [fx, w] = [r(fx - h * 0.4), r(h * 1.8)];
    // a coin macro = its reeded edge seen side-on (the camera square to the rim, COIN_EDGE_YAW for the coin's 55 deg turn): the middle half of the
    // rim band fills the 9:16 frame top to bottom (aimed at the upper rim from the front it showed the face)
    const edgeOn = fp.kind === 'coin' && shot === 'macro' && !heroOn && !obj(focus)?.clip; // a clipped coin: the whole coin, its shaved flat is on top
    if (edgeOn) w = r(w * 0.11 * 2.5); // the whole rim height: framed on its middle half from 4 cm the depth of field blurred it all
    if (fp.kind === 'pencil' && (shot === 'macro' || shot === 'close')) { // a pencil up close = its sharpened graphite tip, not a yellow stick
      const L = PROPS.pencil.w; fx = r(fx + L * 0.4 * Math.cos(Math.PI / 12)); fy = r(fy + L * 0.4 * Math.sin(Math.PI / 12)); w = r(L * 0.25);
    }
    const worker = pb.actor === 'person' && w > 5 && shot !== 'wide' ? obj(actors.get(fp.set)!) : undefined; // next to a plane the person is the subject
    // a tool line = the tool head striking the target, filling the frame (the whole tool x 1.5 gave the sack under its far end half the frame: s3-coins 2)
    const subj = worker ? 3 : Math.max(tool ? Math.max(P(pb.target!).w * 1.8, 0.06) /* the target >= 25 % of the frame height (s3-coins: the coin was a dot) */ : Math.max(w, h * 9 / 16, pb.actor === 'person' ? 1.2 : 0),
      shot === 'wide' ? (heroFocus ? 2.5 : world === 'lab' || world === 'office' ? Math.min(stageW[fp.set] * 0.45, Math.max(w, h, 0.12) * 3) /* a tabletop: the focus and its neighbours, not the whole 3 m counter (10 cm bottles were dots) */
        : stageW[fp.set] * (world === 'medieval_kitchen' || world === 'street' || world === 'hangar' ? 0.3 : 0.45)) : 0); // a closed room: the camera stays inside // wide = the place, not just the prop; on the hero: him + what is behind (a whole runway made him a dot)
    const f = FILL[shot], dist0 = subj * f.lens / (20.25 * (shot === 'wide' && w > 50 ? 0.65 : f.frac)); // a landscape hero fills the wide shot
    // kitchen = a closed room (build.py kitchen_dims: half width max(5, 1.2 W), open front at y = -8): the camera stays inside its walls
    const half = Math.max(5, stageW[fp.set] * 1.2) - 0.6, ya = Math.abs(f.yaw) * Math.PI / 180, pc = Math.cos(f.pitch * Math.PI / 180);
    // cave (world bunker; build.py cave: arch R = 0.75 d, roof front at y ~ -0.48 d, d = 0.7 W): the camera stays under the rock, at most 0.45 d from
    // the set centre whatever the yaw/pitch/orbit (a wide shot at 1.8 W left the cave and made the props dots)
    caps[k] = sets.find(s => s.id === fp.set)?.stage === 'cave' ? r(stageW[fp.set] * 0.7 * 0.45) : Infinity;
    const dist = Math.min(caps[k], world === 'medieval_kitchen' ? Math.min(dist0, half / Math.max(0.05, Math.sin(ya)) / pc, 7.4 / Math.cos(ya) / pc, (3.0 - 0.3) / Math.max(0.05, Math.sin(Math.max(0, f.pitch) * Math.PI / 180))) : dist0);
    // a camera held in (cave rock, kitchen walls) widens its lens to frame what it could not back off for (bl-bunker 3: a 85 mm cutaway from 12 m)
    const lens = dist < dist0 * 0.95 ? r(Math.max(18, f.lens * dist / dist0)) : f.lens;
    if (heroOn && pb.hero!.gag === 'shiver') { // scaled to the frame width: thick white ")))" arcs filled a close shot; there the body shake alone carries it
      const view = dist * 20.25 / f.lens, sid = `hero_shiver${k + 1}`, lines = obj(sid)!, body = acts.find(x => x.id === 'hero' && x.do === 'shake');
      if (body) body.amount = r(Math.min(0.05, view * 0.02));
      if (view < 2.4) { objects.splice(objects.indexOf(lines), 1); for (let j = acts.length; j--;) if (acts[j].id === sid) acts.splice(j, 1); } // the arcs (2 m across) do not fit
      else lines.thickness = r(Math.max(0.006, view * 0.002));
    }
    for (const sl of objects.filter(x => x.part === 'shakelines' && x.id.endsWith(`_fx${k + 1}`))) { // a prop shake's ")))": by the frame width, like the shiver
      const view = dist * 20.25 / f.lens, op = byId.get(sl.id.slice(0, -`_fx${k + 1}`.length)), half = op ? PROPS[op.kind].w * g / 2 : w / 2, fit = view * 0.95 / 2.88; // outer arcs span 2.88 r
      if (fit < half) { objects.splice(objects.indexOf(sl), 1); for (let j = acts.length; j--;) if (acts[j].id === sl.id) acts.splice(j, 1); } // they would cover the prop: the prop + camera shake carry it
      else { sl.radius = r(Math.min(sl.radius!, fit)); sl.thickness = r(Math.max(0.001, view * 0.003)); }
    }
    const cz0 = worker ? 1.1 : fp.kind === 'airplane' && !skin ? top(focus) * 0.55 : fp.kind === 'mountain' ? h * 0.3 : tool ? top(pb.target!) - P(pb.target!).h * 0.2 /* the target whole in frame, the tool head just above it */ : fz + (heroOn ? h : Math.min(h, w * 2)) / 2; // the hero: his full height (a stretch lost its head)
    // a nail driven into a sheet: aim at the part above the sheet (aimed at its middle a macro camera sat inside the sheet: black frames); a cutaway looks inside on purpose
    const inBase = fp.place?.match(/^in:(.+)$/)?.[1], cz = inBase && byId.has(inBase) && shot !== 'section' && !worker && !tool ? Math.max(cz0, top(inBase) + h * 0.15) : cz0;
    // a flat focus (sheet, panel, map, cover: h <= w / 10) is seen from above, not edge-on (old hand-made bl-window: its panels at 40-58 deg)
    const flat = cutFlat || (!skin && !worker && !tool && !heroOn && h <= w * 0.1 && ['close', 'macro', 'medium', 'dutch'].includes(shot));
    const pitch = Math.max(f.pitch, flat ? 42 : -90, (Math.asin(Math.max(-1, Math.min(1, (0.15 * subj - cz) / dist))) * 180) / Math.PI);
    // wide = the place: aim at the set centre, slid sideways so the focus sits on a vertical third (aimed at the prop it read as a medium)
    let [tx, ty, tz] = [fx, fy, cz];
    if (shot === 'wide' && !heroFocus && !tool) {
      const ry = f.yaw * Math.PI / 180, rt = [Math.cos(ry), Math.sin(ry)], o = fx * rt[0] + (fy - setY[fp.set]) * rt[1], s = o >= 0 ? 1 : -1, third = dist * 10.125 / f.lens / 3;
      [tx, ty] = [r(rt[0] * (o - s * third)), r(setY[fp.set] + rt[1] * (o - s * third))];
      // ... and the focus on the lower third (aim lifted by a third of the half view height; pitch 12 puts the horizon near the upper third):
      // aimed at the prop from 18 deg the lower half of every wide was empty floor / road. Closed sets keep the camera under the ceiling.
      const pr = pitch * Math.PI / 180, roof = world === 'medieval_kitchen' ? 2.7 : caps[k] < Infinity ? stageW[fp.set] * 0.5 : Infinity;
      tz = cz + Math.max(0, Math.min(dist * 18 / f.lens * (WIDE_LIFT[world!] ?? 1 / 3) / Math.cos(pr), roof - cz - dist * Math.sin(pr)));
    }
    // what the line is about, as a world box (focusErrors keeps it in frame and big enough): the worker, the struck target + tool head, or the focus
    // (in: a sheet = only the part above it)
    const rd = heroFocus ? [0, 0, 0, 0] : pathOff, bw = w - rd[3];
    const off3 = (fp.kind === 'mountain' ? [0, h, -h * 0.05] : fp.kind === 'smoke' ? [0, bw * 3, 0] : [0, 0, 0]).map((v, j) => v - rd[j]) as V3, dy = THIN.has(fp.kind) ? 0.15 : fp.kind === 'airplane' ? bw * 0.1 : ['panel', 'sheet'].includes(fp.kind) ? bw * 0.35 : bw / 2; /* a panel is 0.7 w deep: its square box over-counted its size, the shot stayed far */ // an airliner's box is its fuselage: framed by its 36 m wingspan box it was a toy in the hangar
    const tp = tool ? pos[pb.target!] : undefined;
    const focusBox: [V3, V3] = worker ? [[r(worker.loc![0] - 0.4), r(worker.loc![1] - 0.4), 0], [r(worker.loc![0] + 0.4), r(worker.loc![1] + 0.4), 1.8]]
      : tp ? [[r(tp[0] - P(focus).h * 0.5), r(tp[1] - P(pb.target!).w), tp[2]], [r(tp[0] + P(pb.target!).w), r(tp[1] + P(pb.target!).w), r(top(pb.target!) + P(focus).h * 0.2)]]
        : [[r(fx - bw / 2 + off3[0]), r(fy - dy + off3[1]), r(inBase && byId.has(inBase) && shot !== 'section' ? Math.min(Math.max(fz, top(inBase)), fz + h * 0.9) : fz + off3[2])], [r(fx + bw / 2 + off3[0]), r(fy + dy + off3[1]), r(fz + h + off3[2])]];
    out.push({start: r(beats[k].start), end: r(beats[k].end), text: beats[k].text, focus: focusBox, ...(worker || tp || (heroFocus && pb.hero!.gag === 'launch') ? {} : {focus_id: heroFocus ? 'hero' : focus}), // a launch leaves the frame on purpose
      // style.cutSec 0 = one gliding camera (ref C); a jump to another set is a hard cut (cg-flight's whips flew through empty sky: blank grey frames)
      // a gag line whips in (camera grammar: the whip sells the hit)
      // camera grammar (A4.17): a line that opens on a prop action cuts on it, even in a one-glide video (a glide hid the action's start)
      move: prevFocus && byId.get(prevFocus)!.set !== fp.set ? 'cut' : prevFocus && ((o.cutSec !== 0 && prevFocus !== focus) || (heroOn && pb.hero!.gag)) ? 'whip' : prevFocus && openingAction(acts, beats[k].end - beats[k].start) ? 'cut' : 'glide',
      // a hit frames the hand, the tool and the target; depth of field ~ fstop x size, so small subjects stop down (a 4 cm rivet at f/2:
      // 0.5 mm in focus, every macro a blur)
      shot: {preset: shot, target: worker ? [worker.loc![0], worker.loc![1], r(cz)] : [tool ? r(pos[pb.target!][0] - P(pb.target!).w * 0.5) : tx, ty, r(tz)], dist: r(dist), yaw: edgeOn ? COIN_EDGE_YAW : pb.flip ? -f.yaw : f.yaw, pitch: r(pitch), lens, fstop: edgeOn ? 32 : r(Math.max(tool ? 4 : 0, f.fstop * Math.min(8, Math.max(1, 0.3 / subj)), dofStop(subj, lens, dist))), ...(pb.action === 'shake' ? {shake: 0.006} : {}),
        ...(REVEAL.includes(pb.action) || pb.also?.some(x => REVEAL.includes(x.action)) ? {drift: 0.25} : shot === 'wide' ? {orbit: 16} : {}),
        ...(pb.camera ? {push: {drift: 0.3}, pull: {drift: -0.3}, orbit: {orbit: 24}, rise: {rise: 10}}[pb.camera] : {})},
      ...(acts.length ? {actions: acts} : {})});
    prevFocus = focus; prevShot = shot; refs[k] = new Set([focus, pb.target ?? '', ...(pb.also ?? []).map(x => x.id)]);
  }
  // secondary motion: a prop standing on a prop that moves rides on it with lag (trails the start, swings past the stop, settles)
  const moved = (oid: string, dos: string[]) => out.some(b => b.actions?.some(a => a.id === oid && dos.includes(a.do)));
  for (const p of props) {
    const base = p.place?.startsWith('on:') ? p.place.slice(3) : '';
    if (base && moved(base, ['move']) && !moved(p.id, ['move', 'rotate', 'spin', 'loosen', 'shake'])) obj(p.id)!.follow = base;
  }
  // a dropping prop starts above its spot; hidden ones (and their effects) start invisible
  for (const x of objects) if (hidden.has(x.id)) {
    x.hidden = true;
    if (out.some(b => b.actions?.some(a => a.id === x.id && a.do === 'move' && Array.isArray(a.to)))) x.loc = [x.loc![0], x.loc![1], r(x.loc![2] + P(x.id).h * 3 + 0.3)];
  }
  // a gloved hand + its tool are on screen only in the lines that use the tool (old hand-made bl-rivet: the gun showed for its two lines);
  // left lying on the work after a hit, hammer / gun and glove filled the next macros (bl-rivet 2-4, 7, 9-10). build.py shows/hides the hand with it.
  const toolOn = (t: string) => out.map((_, k) => refs[k].has(t));
  const visibleIn = (oid: string, on: boolean[]) => { // per-beat visibility as show/hide keys at beat starts (a beat's own show/appear wins)
    if (!on[0]) obj(oid)!.hidden = true;
    for (let k = 1; k < out.length; k++) if (on[k] !== on[k - 1] && !out[k].actions?.some(a => a.id === oid && ['show', 'hide'].includes(a.do) && a.at![0] < 0.2)) (out[k].actions ??= []).unshift({id: oid, do: on[k] ? 'show' : 'hide', at: [0, 0.01]});
  };
  for (const t of new Set(objects.filter(x => x.holds).map(x => x.holds!))) visibleIn(t, toolOn(t));
  // no prop floats doing nothing (s3-coins 18-21 s: the struck hatchet hung above the coins for several lines): a struck tool without a hand
  // shows only in the lines that use it
  for (const t of struck) if (!objects.some(x => x.holds === t)) visibleIn(t, toolOn(t));
  // a crack stays while its prop is on screen, then goes: left on the sheet it lay as a black log in front of the next macros (bl-rivet 7, 9, 10)
  for (const x of objects.filter(o => o.part === 'crack' && /_fx\d+(_\d+)?$/.test(o.id))) { // _fxN_j: the cracks radiating from a rivet hole
    const k = Number(x.id.match(/_fx(\d+)(_\d+)?$/)![1]) - 1, pid = x.id.replace(/_fx\d+(_\d+)?$/, ''), j = out.findIndex((_, i) => i > k && !refs[i].has(pid));
    if (j > 0) (out[j].actions ??= []).unshift({id: x.id, do: 'hide', at: [0, 0.01]});
  }
  // one hole holds one thing: props placed in: the same base at the same spot (bl-rivet nail -> bolt -> rivet) take turns, the one the
  // latest line used is the one there (the bolt stood in the rivet's section cut)
  for (const p of props) {
    const sib = props.filter(q => q.place === p.place && p.place?.startsWith('in:') && pos[q.id].every((v, j) => j === 2 || v === pos[p.id][j]));
    if (sib[0] !== p || sib.length < 2) continue;
    let cur = sib.find(q => refs.some(s => s.has(q.id)))?.id ?? p.id;
    const owner = out.map((_, k) => (cur = sib.find(q => refs[k].has(q.id))?.id ?? cur));
    for (const q of sib) visibleIn(q.id, owner.map(o => o === q.id));
  }
  // a shot that copies an earlier one (same preset, aim and distance: bl-window's wide beats 8 and 12) comes from the other side
  out.forEach((b, k) => {
    const same = (x: SpecBeat) => b.shot.preset === x.shot.preset && x.shot.target.every((v, j) => Math.abs(v - b.shot.target[j]) < 0.05 * b.shot.dist) && Math.abs(x.shot.dist - b.shot.dist) < 0.1 * b.shot.dist;
    const n = out.slice(0, k).filter(same).length;
    if (n && b.shot.yaw === COIN_EDGE_YAW) b.shot.dist = r(b.shot.dist * (n % 2 ? 1.5 : 0.8)); // the edge from further back (mirrored it saw the face, from behind the dark back)
    else if (n) { b.shot.yaw = r(-(b.shot.yaw ?? 0) + 20 * (n - 1)); if (b.shot.orbit) b.shot.orbit = -b.shot.orbit; }
  });
  // variety rule: a beat that repeats the previous framing swings to the other side and changes distance
  for (let pass = 0; pass < 3; pass++) for (const n of framingRepeats({beats: out})) {
    const sh = out[n - 1].shot; sh.yaw = -(sh.yaw ?? 0) + (pass + 1) * 25; sh.dist = r(sh.dist * (pass % 2 ? 0.6 : 1.6)); delete sh.preset;
    if (world === 'medieval_kitchen') sh.dist = Math.min(sh.dist, 4.5); // still inside the room
    sh.dist = Math.min(sh.dist, caps[n - 1]); // still inside the cave
  }
  // camera grammar (A4.17): never static > 1.5 s - a slow camera over a long line with no prop action gets enough orbit
  const locOf = locsOf(objects); // the focus check follows a drop's `move to` from its raised start
  for (const b of out) if (cameraGrammar({beats: [b], objects}).errors.length) {
    const m = shotMotion(b.shot); b.shot.orbit = r((m.orbit < 0 ? -1 : 1) * (MIN_CAMERA_RATE * (b.end - b.start) - Math.abs(m.rise) - 100 * Math.abs(m.drift) + 0.01));
  }
  // the focus in frame and, on a long lens, big enough (bl-bunker: a gauge close and a pipe macro showed bare floor): aim at the box centre
  // from the distance where it fills the frame like the preset wants; what still fails stays a cameraGrammar error (the lint gate)
  out.forEach((b, k) => {
    if (!focusErrors(b, locOf).length) return;
    const path = [0, 0.5, 1].map(u => focusAt(b, u, locOf)); // a focus that moves in the beat: frame its whole path (start, middle, end)
    const a = [0, 1, 2].map(j => Math.min(...path.map(p => p[0][j]))), c = [0, 1, 2].map(j => Math.max(...path.map(p => p[1][j]))), sh = b.shot, lens = sh.lens ?? 35, frac = sh.preset ? FILL[sh.preset].frac : 0.6;
    const ext = Math.max(c[0] - a[0], c[1] - a[1], (c[2] - a[2]) * 9 / 16, 0.01);
    sh.target = [r((a[0] + c[0]) / 2), r((a[1] + c[1]) / 2), r((a[2] + c[2]) / 2)];
    sh.dist = r(Math.min(caps[k], ext * lens / (20.25 * Math.min(frac, 1))));
    for (const p of [35, 60]) if (focusErrors(b, locOf).length && (sh.pitch ?? 10) < p) sh.pitch = p; // a flat sheet seen edge-on: look down onto it
  });
  // hero-object framing (user): the subject fills >= HERO_FILL of the frame height over the whole beat; the camera moves in along its ray and the
  // aim point slides towards the focus by the same ratio, so the focus keeps its place in the frame (bl-window: the airliner a sliver in the hangar)
  out.forEach((b, k) => {
    const pb = plan.beats.find(q => q.i === k + 1), fp = byId.get(pb?.focus ?? ''), sh = b.shot;
    // an airliner on a wide fills a third of the frame height (at 20 % it was a toy in the hangar, s3-why-airplane-windows 12); it may still pull back
    const min = b.focus && (fp?.kind === 'airplane' && sh.preset === 'wide' ? 0.32 : HERO_FILL[b.shot.preset as Shot]);
    if (fp?.kind === 'airplane' && sh.preset === 'wide') { // a 38 m jet side-on fits a 9:16 frame only small: a 3/4 front view foreshortens it, no pull-back
      if ((sh.drift ?? 0) < 0) sh.drift = 0;
      sh.yaw = (sh.yaw ?? 0) < 0 ? -62 : 62;
    }
    if (!min || !fp || pb!.hero) return; // the comedy hero has his own framing (whole body in frame)
    // a wide shot is the place: the rule holds only for a focus that sets the wide framing itself (>= 0.25 of the set width: the airliner, not a nail)
    if (sh.preset === 'wide' && fp.kind !== 'airplane' && Math.max(b.focus![1][0] - b.focus![0][0], b.focus![1][1] - b.focus![0][1]) < stageW[fp.set] * 0.25) return;
    const fc = [0, 1, 2].map(j => (b.focus![0][j] + b.focus![1][j]) / 2), [lo, hi] = b.focus!, flat = hi[2] - lo[2] <= 0.25 * Math.max(hi[0] - lo[0], hi[1] - lo[1]) /* a 3 cm stack of 16 cm bills counts as flat: by its height alone the camera sat in it */;
    // its height on screen = the vertical through its centre (the box's 38 m depth made a 12 m tall airliner count as 21 % at 9 %); a flat thing: its whole box
    const tall = (u: number) => { const [a, c] = focusAt(b, u, locOf), m = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2], p = project(sh, [m[0], m[1], a[2]], u), q = project(sh, [m[0], m[1], c[2]], u), cl = (v: number) => Math.max(-1, Math.min(1, v)); return p && q ? Math.abs(cl(p[1]) - cl(q[1])) / 2 : 0; };
    const hAt = () => Math.min(...[0, 0.5, 1].map(u => flat || sh.preset === 'overhead' ? screenCover(sh, focusAt(b, u, locOf), u).h : tall(u)));
    // ... but never so close that a long thing leaves the frame sideways (bl-window: the wide on the 38 m airliner cut its tail off)
    const sides = () => [0, 0.5, 1].every(u => { const [a, c] = focusAt(b, u, locOf); return [0, 1, 2, 3, 4, 5, 6, 7].every(n => { const p = project(sh, [n & 1 ? c[0] : a[0], n & 2 ? c[1] : a[1], n & 4 ? c[2] : a[2]], u); return !p || Math.abs(p[0]) <= 1; }); });
    const fitAtStart = sh.preset === 'wide' && sides(); // a medium may crop a long thing (the airliner's nose section), a wide shows all of it
    const framed = !focusErrors(b, locOf).length; // and never in so far that the focus leaves the frame (a drop's raised start)
    for (let t = 0, h = hAt(), q = 0; t < 8 && h < min; t++, h = hAt()) {
      q = q && q < 1 ? (1 + q) / 2 : Math.max(0.3, h / min * 0.97); // after a step that cut the sides: half that step
      const was = {dist: sh.dist, target: sh.target};
      if (sh.dist * q < 0.05) break; // never into the subject (a drop's raised start kept it "too small": 8 steps took the camera to 0)
      sh.dist = r(Math.min(caps[k], sh.dist * q)); sh.target = sh.target.map((v, j) => r(fc[j] + (v - fc[j]) * q)) as V3;
      if ((fitAtStart && !sides()) || (framed && focusErrors(b, locOf).length)) Object.assign(sh, was); else q = 0;
      if (q > 0.97) break;
    }
  });
  for (const t of objects.filter(x => x.part === 'cylinder' && x.parent && x.id === `${x.parent}_tail`)) { // a rivet tail shows / hides with its rivet
    t.hidden = obj(t.parent!)!.hidden;
    for (const b of out) for (const a of [...b.actions ?? []]) if (a.id === t.parent && ['show', 'hide'].includes(a.do)) b.actions!.push({...a, id: t.id});
  }
  // world boxes of the props that can stand between the camera and focus fid (shrunk 10 %; huge / thin ones are bad box proxies: skipped)
  const propBoxes = (fid: string) => {
    const f = byId.get(fid)!, chain = new Set([fid]); // what stands on the focus (and on that), then what the focus stands on / in
    for (let n = 0; n !== chain.size; ) { n = chain.size; for (const p of props) if ([...chain].some(c => p.place?.endsWith(`:${c}`))) chain.add(p.id); }
    for (let p: typeof f | undefined = f; p?.place; ) { const b: string | undefined = p.place.match(/^(?:on|in|under):(.+)$/)?.[1]; p = b ? byId.get(b) : undefined; if (!p || chain.has(p.id)) break; chain.add(p.id); }
    if (f.place?.startsWith('in:')) for (const p of props) if (p.place === f.place) chain.add(p.id); // one hole, one thing: they take turns
    return props.filter(p => p.set === f.set && !chain.has(p.id) && !obj(p.id)?.hidden && Math.max(PROPS[p.kind].w, PROPS[p.kind].h) <= 3.5 && !['smoke', 'sign', 'crowd'].includes(p.kind)).map(p => { // an arrow prop counts: a blue one covered a pocket-watch close (c9/pm-grid2.png)
      const g = grow[p.id] ?? 1, {w, h} = PROPS[p.kind], [x, y, z] = pos[p.id], dy = THIN.has(p.kind) ? 0.15 : w * g / 2, z0 = p.kind === 'gauge' ? z + 1 - w / 2 : z;
      const box: [V3, V3] = [[x - w * g * 0.45, y - dy * 0.9, z0 + h * g * 0.05], [x + w * g * 0.45, y + dy * 0.9, z0 + h * g * 0.95]];
      return {id: p.id, box};
    });
  };
  // occlusion: on a long lens (close / macro / section) no tool + glove, hero or worker sits on the camera ray to the focus; the camera swings
  // round the focus (a section keeps its square-on yaw and looks down instead) until the ray is clear
  out.forEach((b, k) => {
    const sh = b.shot, fid = [...refs[k]][0];
    if (!b.focus || (sh.lens ?? 35) < 85) return;
    const balls: {c: V3; r: number}[] = [];
    for (const t of new Set(objects.filter(x => x.holds).map(x => x.holds!))) if (t !== fid && toolOn(t)[k]) {
      const o = obj(t)!, L = o.length ?? 0.3, ry = (o.rot?.[1] ?? 0) * Math.PI / 180;
      balls.push({c: [o.loc![0] + Math.sin(ry) * L / 2, o.loc![1], o.loc![2] + Math.cos(ry) * L / 2], r: L * 0.6});
    }
    const bodies = [...actors.values()].map(a => obj(a)!.loc!).concat(plan.beats.find(q => q.i === k + 1)?.focus === 'hero' ? [] : (heroPts[k] ?? []).filter((_, j) => j % 2 === 0));
    for (const f of bodies) for (const dz of [0.5, 1, 1.5]) balls.push({c: [f[0], f[1], f[2] + dz], r: 0.35});
    // other props of the set (not the focus, what it stands on / in, or what stands on it): a glass beaker around a clock made a grey frame
    const boxes = fid && byId.has(fid) && sh.preset !== 'section' ? propBoxes(fid) : []; // a cutaway removes what stands in front
    if (!balls.length && !boxes.length) return;
    const [a, c] = b.focus, fc = [0, 1, 2].map(j => (a[j] + c[j]) / 2);
    const hit = (u: number) => {
      const cam = cameraPose(sh, u).loc, d = fc.map((v, j) => v - cam[j]), L2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
      return balls.some(o => {
        const t = Math.max(0, Math.min(1, ((o.c[0] - cam[0]) * d[0] + (o.c[1] - cam[1]) * d[1] + (o.c[2] - cam[2]) * d[2]) / L2));
        return t < 0.85 && Math.hypot(...o.c.map((v, j) => v - cam[j] - t * d[j])) < o.r; // the last 15 %: what touches the focus is part of the picture
      }) ? 'a hand, worker or the hero' : boxes.find(o => rayHitsBox(cam, d, o.box, 0.85))?.id;
    };
    const blocked = () => hit(0) ?? hit(1);
    if (!blocked()) return;
    const yaw0 = sh.yaw ?? 0, pitch0 = sh.pitch ?? 10;
    const tries = sh.preset === 'section' ? [0, 25, 45].map(p => [0, p]) : [0, 30, 50].flatMap(p => [40, -40, 80, -80, 130, -130, 180].map(y => [y, p]));
    for (const [dy, dp] of tries) { sh.yaw = r(yaw0 + dy); sh.pitch = r(Math.max(pitch0, pitch0 + dp)); if (!blocked() && !focusErrors(b, locOf).length) return; }
    sh.yaw = yaw0; sh.pitch = pitch0; // nothing clear: the frame would show the blocker, not the line's subject - an error the planner fixes
    const by = blocked();
    if (by && by !== 'a hand, worker or the hero') throw new Error(`line ${k + 1}: ${fid} is hidden inside / behind ${by} from every camera angle: place them apart (another base or the row)`);
  });
  // the opening line flies in: an establishing move from 3.5x out and higher into its shot over the first 45 % (old hand-made bl-rivet /
  // bl-window both opened on one); a wide opener is the establishing shot already
  if (out[0] && out[0].shot.preset !== 'wide' && !hero) {
    const sh = out[0].shot;
    out[0].intro = {...sh, dist: r(Math.min(caps[0], sh.dist * 3.5)), pitch: r(Math.min(80, (sh.pitch ?? 10) + 14)), orbit: 0, drift: 0}; out[0].until = 0.45;
  }
  // a vehicle that drives / flies off is shot down its path (it moves along +X): seen side-on the path is a wide strip and a 9:16 frame shows
  // it as a dot on an empty road (comedy bus, c9/bus-grid3.png); from behind the start it drives away into the depth (c9/bus-grid4.png)
  out.forEach((b, k) => {
    const pb = plan.beats.find(q => q.i === k + 1), sh = b.shot;
    if (!b.focus || !['drive', 'fly'].includes(pb?.action ?? '') || pb!.focus === 'hero' || ['overhead', 'section', 'macro'].includes(sh.preset ?? '')) return;
    const path = [0, 0.5, 1].map(u => focusAt(b, u, locOf)), lo = [0, 1, 2].map(j => Math.min(...path.map(p => p[0][j]))), hi = [0, 1, 2].map(j => Math.max(...path.map(p => p[1][j])));
    const was = {...sh}, pts = heroPts[k] ?? [], heroIn = () => [0, 1].every(u => pts.every(p => { const q = project(sh, p, u); return !!q && Math.abs(q[0]) <= 0.95 && Math.abs(q[1]) <= 0.95; }));
    Object.assign(sh, {yaw: -78, target: [r(lo[0] + (hi[0] - lo[0]) * 0.4), r((lo[1] + hi[1]) / 2), r(lo[2] + (hi[2] - lo[2]) * 0.6)], dist: r(Math.max(hi[0] - lo[0], 3))});
    for (let t = 0; t < 12 && (focusErrors(b, locOf).length || !heroIn()) && sh.dist * 1.2 <= caps[k]; t++) sh.dist = r(sh.dist * 1.2);
    if (focusErrors(b, locOf).length || !heroIn()) Object.assign(sh, was);
  });
  // a line that names the hero has him inside the frame at its start and end (compile error = the LLM retries with it)
  for (const [k, pts] of heroPts.entries()) if (pts) {
    const sh = out[k].shot, inside = () => [0, 1].every(u => pts.every(p => { const q = project(sh, p, u); return !!q && Math.abs(q[0]) <= 0.95 && Math.abs(q[1]) <= 0.95; }));
    for (let t = 0; t < 4 && !inside() && sh.dist * 1.3 <= caps[k]; t++) sh.dist = r(sh.dist * 1.3);
    if (!inside()) throw new Error(`line ${k + 1}: the hero is outside the camera frame (${sh.preset ?? 'shot'} on ${plan.beats[k]?.focus}); put hero.near next to the focus or use focus "hero"`);
  }
  // every cutaway gets its own key light (a section beat in the mountain set went near black: the cut face looks into the unlit inside),
  // a point light up and left of the camera, on for that beat only; energy ~ distance^2 so it lights the same at any scale
  out.forEach((b, k) => {
    // ... and so does an overhead in a dark interior (s3-coins 4: gold coins from above mirrored the black ceiling: black blobs)
    const darkTop = b.shot.preset === 'overhead' && (world === 'medieval_kitchen' || world === 'bunker');
    if (plan.beats.find(q => q.i === k + 1)?.shot !== 'section' && b.shot.preset !== 'section' && !darkTop) return;
    const sh = b.shot, D = sh.dist * 0.8, yaw = ((sh.yaw ?? 0) - 35) * Math.PI / 180, el = 35 * Math.PI / 180, kid = `key_section${k + 1}`;
    objects.push({id: kid, part: 'light', kind: 'point', energy: r(80 * D * D), color: [1, 0.95, 0.88], hidden: true,
      loc: [r(sh.target[0] + D * Math.sin(yaw) * Math.cos(el)), r(sh.target[1] - D * Math.cos(yaw) * Math.cos(el)), r(sh.target[2] + D * Math.sin(el))]});
    (b.actions ??= []).push({id: kid, do: 'show', at: [0, 0.01]}, {id: kid, do: 'hide', at: [0.99, 1]});
  });
  // a coin-edge macro gets a raking light grazing down the rim from just above the coin: each ridge throws a highlight and a shadow
  // (front-lit, the reeding read as plain metal stripes)
  out.forEach((b, k) => {
    if (byId.get(b.focus_id ?? '')?.kind !== 'coin' || Math.abs((b.shot.yaw ?? 0) - COIN_EDGE_YAW) % 180 !== 0 || b.shot.preset !== 'macro') return;
    const t = b.shot.target, kid = `key_rake${k + 1}`, a = (b.shot.yaw ?? 0) * Math.PI / 180; // on the camera's side (the far-side repeat was backlit black)
    objects.push({id: kid, part: 'light', kind: 'point', energy: 1.5, color: [1, 0.92, 0.8], hidden: true, loc: [r(t[0] + Math.sin(a) * 0.03), r(t[1] - Math.cos(a) * 0.03), r(t[2] + PROPS.coin.w * 0.9)]});
    (b.actions ??= []).push({id: kid, do: 'show', at: [0, 0.01]}, {id: kid, do: 'hide', at: [0.99, 1]});
  });
  const sky = sets.some(s => s.stage === 'sky'), outdoor = sets.some(s => ['runway', 'street', 'mountain', 'sky'].includes(s.stage));
  // one light mood for the whole video (user, 2026-11-30: the per-beat light switch read as unrelated places); beats differ by camera only
  const sceneWorld = sky ? {ground: 'clouds' as const, cloud_scale: 0.35, cloud_strength: 0.9, gradient: [[0.004, 0.03, 0.2], [0.12, 0.3, 0.66]] as [V3, V3], sky_strength: 1.2}
    : {ground: 'none' as const, sky_strength: outdoor ? 0.4 : 0.25, ...(outdoor ? {haze: 0.35, look: 'AgX - Punchy'} : {}), ...(world === 'street' ? {haze: 0.18, bloom: true, look: 'AgX - High Contrast', sun_angle: 0.6, reflect: 'venice_sunset', reflect_strength: 0.35} : {})}; // the hangar HDRI lit the street evenly: flat // default haze washes terrain out; golden-hour street: a touch of glow
  const minW = Math.min(...Object.values(stageW), ...(sky ? [38] : []));
  const storm = outdoor && beats.some(b => STORMY.test(`${b.text} ${b.see ?? ''}`.toLowerCase())); // an outdoor storm video: dark sky, the bolts light it
  // comedy in a world gets that world's light and PBR look (golden-hour street, firelit kitchen) like every other plan; the flat
  // cartoon daylight is only left for a legacy plan without a world (lint rejects those)
  if (hero && !world) return Spec.parse({fps: 24, size: [1080, 1920], fstop: 5.6, toon: true, // comedy: bright cartoon daylight, deep focus, ink lines
    world: {look: 'AgX - Punchy', sun_elevation: 50, sun_rotation: 140, sun_strength: 4, sun_angle: 4, ground: 'none', sky_strength: 1,
      gradient: [[0.32, 0.6, 0.95], [0.78, 0.9, 1]] as [V3, V3], haze: 0.2}, ...(section.size ? {section: {y: -1e6}} : {}), objects, beats: out});
  if (world === 'space') out.forEach(b => { b.shot.fstop = Math.max(b.shot.fstop ?? 8, 11); }); // stars stay pin points (f/2.5 blew them into big discs)
  if (world === 'space') for (const o of objects) { // a body on a pivot: its world loc becomes local to the pivot (build.py parents without an inverse)
    const pv = o.parent?.endsWith('_pivot') ? obj(o.parent) : undefined;
    if (pv?.loc && o.loc) o.loc = o.loc.map((v, j) => r(v - pv.loc![j])) as V3;
  }
  if (world === 'space') return Spec.parse({fps: 24, size: [1080, 1920], fstop: 8, wear: 0, // black space, one hard white sun from the side, glowing sun
    world: {look: 'AgX - High Contrast', ...MOOD[world], sun_angle: 0.5, ground: 'none', sky_strength: 0, gradient: [[0.002, 0.002, 0.004], [0.006, 0.007, 0.014]] as [V3, V3], bloom: true, reflect: 'studio_small', reflect_strength: 0.05},
    objects, beats: out});
  if (world === 'medieval_kitchen') return Spec.parse({fps: 24, size: [1080, 1920], fstop: 4, wear_dist: 0.04, // firelit interior: warm, dark corners (world fog read as bokeh speckles)
    world: {look: 'AgX - Medium High Contrast', ...MOOD[world], sun_angle: 3, ground: 'none', sky_strength: 0.04, gradient: [[0.01, 0.01, 0.012], [0.03, 0.03, 0.035]] as [V3, V3], reflect: 'aircraft_workshop', reflect_strength: 0.25, ...LOOK[world]},
    ...(section.size ? {section: {y: -1e6}} : {}), objects, beats: out}); // s3-why-coins 12-01: a kitchen cutaway had no cut plane -> 'unknown id section'
  const mood = world ? MOOD[world] : undefined;
  return Spec.parse({fps: 24, size: [1080, 1920], fstop: 2.8, wear_dist: r(Math.max(0.01, minW * 0.02)),
    // outdoors: a low warm late-afternoon sun with long shadows (ref A's golden look), not a flat noon
    world: {look: 'AgX - Medium High Contrast', sun_elevation: outdoor ? 24 : 35, sun_rotation: 140, sun_strength: outdoor ? 5 : 2.5, sun_angle: 3,
      ...(outdoor ? {sun_color: [1, 0.86, 0.68] as V3} : {}), ...(mood ?? {}), reflect: 'aircraft_workshop', ...sceneWorld, ...(world ? LOOK[world] : {}),
      ...(storm ? STORM : {})},
    ...(section.size ? {section: {y: -1e6}} : {}), objects, beats: out});
}
