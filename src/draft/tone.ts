// New video > Advanced > Tone (+ Angle for writers without an --angle flag): one note every script writer appends to its system prompt.
// The Studio passes them to the drafter process as DRAFT_TONE / DRAFT_ANGLE (studio/server.ts), so every format gets them the same way.
export const TONES = {
  funny: 'TONE: funny. Dry, witty narration: at least three lines carry a joke (an absurd comparison, an understatement, a deadpan aside, a surprising twist), the facts stay exact, no puns that explain themselves, no "lol", no emojis.',
  dramatic: 'TONE: dramatic. Tell it like a thriller: stakes in line 1, tension that builds line by line, short hard sentences at the turning point, a reveal at the end; the facts stay exact, no melodrama words ("shocking", "insane").',
  calm: 'TONE: calm. A warm, curious, unhurried explainer: plain sentences, one clear idea per line, gentle wonder instead of hype.',
} as const;
export type Tone = keyof typeof TONES;

/** '' when nothing is set: the writer keeps its own default voice. */
export function toneNote(env: Record<string, string | undefined> = process.env): string {
  const t = env.DRAFT_TONE, a = env.DRAFT_ANGLE?.trim().slice(0, 300);
  return `${t && t in TONES ? `\n\n${TONES[t as Tone]}` : ''}${a ? `\n\nANGLE (the take this video argues): ${a}` : ''}`;
}
