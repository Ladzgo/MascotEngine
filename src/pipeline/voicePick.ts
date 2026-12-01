// Per-video voice (user 12-01: "the voice must be more human, always fitted to the video"): the script's tone picks one of the
// user-approved designed voices (data/voices/*.json) instead of the channel's one voice for every topic.
import fs from 'node:fs';
import path from 'node:path';
import {chat as llmChat, extractJson, STAGE_MODELS} from '../llm/llm.js';

type Chat = (o: {system: string; messages: {role: 'user'; content: string}[]; json: boolean; model?: string}) => Promise<string>;

/** The approved voices and what each fits (names = data/voices/<name>.json, spoken with the qwen engine). */
export const VOICE_FIT: Record<string, string> = {
  deadpan: 'absurd, ironic or funny facts, blunders, silly laws, comedy',
  hype: 'amazing records, mind-blowing scale, "wait, what?" wow facts, sport, speed',
  magnetic: 'everyday science, money, how things work, a calm curious explainer',
  storyteller: 'history, a person\'s story, mystery, a story with stakes and a twist',
};

const SYSTEM = `Pick the narrator voice that best fits this YouTube Short. Voices:\n${Object.entries(VOICE_FIT).map(([k, v]) => `- ${k}: ${v}`).join('\n')}\nAnswer JSON {"voice": "<one name>", "why": "<few words>"}.`;

/** qwen:<name> for the script's tone, or undefined (AI error, unknown answer, voice file missing): the channel voice stays. Never throws. */
export async function pickVoice(script: string, o: {chat?: Chat; voicesDir?: string} = {}): Promise<string | undefined> {
  try {
    const j = extractJson(await (o.chat ?? (llmChat as Chat))({system: SYSTEM, json: true, model: STAGE_MODELS.judge, messages: [{role: 'user', content: script.slice(0, 2500)}]})) as {voice?: unknown};
    const v = typeof j.voice === 'string' ? j.voice.trim().toLowerCase() : '';
    return v in VOICE_FIT && fs.existsSync(path.join(o.voicesDir ?? 'data/voices', `${v}.json`)) ? `qwen:${v}` : undefined;
  } catch { return undefined; }
}
