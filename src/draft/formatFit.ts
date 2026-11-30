// Topic -> can the 3D track show it? The Blender engine builds ONE realistic set of objects, mechanisms and materials; it has no convincing people,
// crowds, animals, weather or historical scenes (s3-spices 2026-11-30: a medieval-kitchen topic came out as "a room with things", mute test 1/10).
// Topics it cannot show go to the commentary track (real CC BY footage) instead. User approved this routing 2026-11-30.
import {chat as llmChat, extractJson, STAGE_MODELS} from '../llm/llm.js';

type Chat = (o: {system: string; messages: {role: 'user'; content: string}[]; json: boolean; model?: string}) => Promise<string>;
const SYSTEM = `You decide whether a YouTube Short topic can be explained convincingly by a 3D engine that renders ONE realistic set of everyday objects, machines, structures and materials with simple physics (forces, heat, liquids, light), and NO convincing people, crowds, animals, weather, landscapes, historical scenes or maps of history.
Say fit3d true only if the core idea is shown by objects or a mechanism doing something (why windows are round, how a lock works, why bridges have joints). History, culture, biology, people's behaviour, nature footage, events: fit3d false.
Answer JSON {"fit3d": true|false, "why": "<one short sentence>"}.`;

/** Never blocks a run: an AI error keeps the user's choice (3D). */
export async function fit3d(topic: string, chat: Chat = llmChat as Chat): Promise<{ok: boolean; why: string}> {
  try {
    const j = extractJson(await chat({system: SYSTEM, json: true, model: STAGE_MODELS.check, messages: [{role: 'user', content: `Topic: ${topic}`}]})) as {fit3d?: unknown; why?: unknown};
    return {ok: j.fit3d !== false, why: typeof j.why === 'string' ? j.why.slice(0, 200) : ''};
  } catch (e) { return {ok: true, why: `format check skipped (${(e as Error).message.slice(0, 80)})`}; }
}
