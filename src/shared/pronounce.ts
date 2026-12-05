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

const PRON_KEY = "socrates.pron.v1";

/** Respellings you have edited on the Voice audition page (kept in this browser) laid over the repository list. */
export function loadPronunciations(base: PronunciationMap): PronunciationMap {
  let local: unknown = null;
  try { local = JSON.parse(localStorage.getItem(PRON_KEY) ?? "null"); } catch { /* ignore */ }
  const out: PronunciationMap = { ...base };
  if (local && typeof local === "object") {
    for (const [k, v] of Object.entries(local as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) out[k] = v.trim(); else if (v === "") delete out[k];
    }
  }
  return out;
}

export function savePronunciationOverrides(o: Record<string, string>) {
  localStorage.setItem(PRON_KEY, JSON.stringify(o));
}

export function readPronunciationOverrides(): Record<string, string> {
  try { const x = JSON.parse(localStorage.getItem(PRON_KEY) ?? "null"); return x && typeof x === "object" ? x : {}; } catch { return {}; }
}
