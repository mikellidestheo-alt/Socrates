/** Respells words for the TTS engine only. Subtitles keep the real spelling. */
export type PronunciationMap = Record<string, string>;

export function applyPronunciations(text: string, map: PronunciationMap): string {
  const keys = Object.keys(map).filter((k) => k && !k.startsWith("_")).sort((a, b) => b.length - a.length);
  if (keys.length === 0) return text;
  const esc = keys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`\\b(${esc.join("|")})(?=\\b|'s\\b|’s\\b)`, "gi");
  const lower: Record<string, string> = {};
  for (const k of keys) lower[k.toLowerCase()] = map[k];
  return text.replace(re, (m) => lower[m.toLowerCase()] ?? m);
}
