// Topic -> can the 3D track show it? The Blender engine builds ONE realistic set of objects, mechanisms and materials; it has no convincing people,
// crowds, animals, weather or historical scenes (s3-spices 2026-11-30: a medieval-kitchen topic came out as "a room with things", mute test 1/10).
// Topics it cannot show go to the commentary track (real CC BY footage) instead. User approved this routing 2026-11-30.
import {chat as llmChat, extractJson, STAGE_MODELS} from '../llm/llm.js';
import {PROPS} from '../blender/plan.js';

// s3-parfume 12-01: "objects" passed, but the engine has no bottle/wrist/droplet: bottle = cylinder, layers = spheres, nonsense video.
// The model now sees the only objects the engine can build and says fit3d true only when the topic's core objects are among them.
const NOT_A_SUBJECT = ['person', 'crowd', 'building', 'mountain', 'tree', 'fire', 'smoke', 'map', 'book', 'books'];
const buildable = (s: string) => CAN_BUILD.split(', ').filter(k => !NOT_A_SUBJECT.includes(k)).some(k => new RegExp(`\\b${k.replace(/_/g, ' ')}s?\\b`, 'i').test(s));
const CAN_BUILD =Object.keys(PROPS).filter(k => !['box', 'cylinder', 'sphere', 'sheet', 'panel', 'asset', 'arrow', 'sign', 'card', 'phone', 'device'].includes(k)).join(', ');

type Chat = (o: {system: string; messages: {role: 'user'; content: string}[]; json: boolean; model?: string}) => Promise<string>;
const SYSTEM = `You decide whether a YouTube Short topic can be explained convincingly by a 3D engine that renders ONE realistic set of everyday objects, machines, structures and materials with simple physics (forces, heat, liquids, light), and NO convincing people, crowds, animals, weather, landscapes, historical scenes or maps of history.
Say fit3d true only if the core idea is shown by objects or a mechanism doing something (why windows are round, how a lock works, why bridges have joints). History, culture, biology, people's behaviour, nature footage, events: fit3d false.
The engine can ONLY build these real objects (anything else becomes a plain grey box, cylinder or sphere): ${CAN_BUILD}. fit3d false when the topic's main objects are not in this list (e.g. perfume bottles, food, cosmetics, plants, clothing), even if the topic is about objects.
Also say "footage": false when no real filmed moving footage of the core subject can exist (prehistory, ancient or medieval history, the first person who did something, abstract ideas), true when it can (nature, animals, machines, sports, events filmed after 1900).
Also list "objects": the 1-4 main physical objects a viewer must SEE for this topic, as short nouns in plain English, NOT picked from the list above (e.g. ["perfume bottle", "skin"], ["manhole cover"]).
Answer JSON {"fit3d": true|false, "footage": true|false, "objects": ["..."], "why": "<one short sentence>"}.`;

/** Never blocks a run: an AI error keeps the user's choice (3D). footage false = commentary would find no CC BY clips (cm alcohol 12-01), go to stock. */
export async function fit3d(topic: string, chat: Chat = llmChat as Chat): Promise<{ok: boolean; footage: boolean; why: string; missing?: string[]}> {
  try {
    const j = extractJson(await chat({system: SYSTEM, json: true, model: STAGE_MODELS.check, messages: [{role: 'user', content: `Topic: ${topic}`}]})) as {fit3d?: unknown; footage?: unknown; objects?: unknown; why?: unknown};
    // the model's yes/no is noisy (perfume true one run, false the next; manhole false): decide on the objects instead, deterministically.
    // A topic or a listed object that names a buildable object (exact name, plural ok; people and scenery do not count) = 3D;
    // listed objects none of which is buildable = not 3D; no list = the model's verdict.
    const objects = Array.isArray(j.objects) ? j.objects.filter((o): o is string => typeof o === 'string') : [];
    // the model also maps objects onto the list ("perfume" -> jar, oil_can): a "no" stands unless the topic itself names a buildable object
    const ok3d = buildable(topic) || (j.fit3d !== false && (!objects.length || objects.every(buildable)));
    // missing = objects the catalog lacks: the caller may fetch CC0 models for them (src/blender/fetch.ts) and keep 3D
    return {ok: ok3d, missing: objects.filter(x => !buildable(x)), footage: j.footage !== false, why: typeof j.why === 'string' ? j.why.slice(0, 200) : ''};
  } catch (e) { return {ok: true, footage: true, why: `format check skipped (${(e as Error).message.slice(0, 80)})`}; }
}
