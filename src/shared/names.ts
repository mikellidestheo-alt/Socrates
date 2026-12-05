/**
 * Fixes names that speech recognition commonly mishears (see content/name-corrections.json).
 * 1) exact variants (case/punctuation-insensitive, multi-word allowed)
 * 2) optional fuzzy matching of single unknown words against the known names
 */
export interface NameCorrections {
  fuzzy?: boolean;
  fuzzyMaxDistance?: number;
  fuzzyMinLength?: number;
  fuzzyIgnore?: string[];
  names: Record<string, string[]>;
}

/** Ordinary words that sit close to a name; never fuzzy-corrected. */
const PROTECTED = new Set(
  ("critics critic critical critique critiques antics anti any anyway melody melodies delhi dolphin dolphins " +
    "legion lichen license licence lyric lyrics lycra alibi alibis socks socket market arguing argument arguments " +
    "metals meddle meddling medals mellow delicate delight delirium deliver delivery delay deal delta " +
    "regions region origins origin elation delusion crime crimes critic's citizen citizens").split(/\s+/),
);

export function levenshtein(a: string, b: string, limit = 3): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > limit) return limit + 1;
    prev = cur;
  }
  return prev[b.length];
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z' ]/g, "").replace(/\s+/g, " ").trim();

function sameCase(from: string, to: string): string {
  return from === from.toLowerCase() && from.length > 0 && !/[A-Z]/.test(from) ? to : to;
}

export function correctNames(text: string, cfg: NameCorrections): string {
  // 1) exact variants, longest first
  const variants: Array<[string, string]> = [];
  for (const [right, wrongs] of Object.entries(cfg.names)) for (const w of wrongs) variants.push([norm(w), right]);
  variants.sort((a, b) => b[0].length - a[0].length);
  let out = text;
  for (const [wrong, right] of variants) {
    if (!wrong) continue;
    const pattern = wrong.split(" ").map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s,.-]+");
    out = out.replace(new RegExp(`(^|[^A-Za-z])(${pattern})(?![A-Za-z])`, "gi"), (_m, pre) => `${pre}${right}`);
  }
  // 2) fuzzy
  if (cfg.fuzzy) {
    const maxD = cfg.fuzzyMaxDistance ?? 2;
    const minLen = cfg.fuzzyMinLength ?? 5;
    const ignore = new Set([...(cfg.fuzzyIgnore ?? []).map((s) => s.toLowerCase()), ...PROTECTED]);
    const known = Object.keys(cfg.names).filter((n) => !n.includes(" "));
    const knownLower = new Set(known.map((n) => n.toLowerCase()));
    out = out.replace(/[A-Za-z']{5,}/g, (word) => {
      const base = word.replace(/'s$/i, "");
      const lw = base.toLowerCase();
      if (base.length < minLen || knownLower.has(lw) || ignore.has(lw)) return word;
      let best: { name: string; d: number } | null = null;
      for (const name of known) {
        if (name.length < minLen) continue;
        if (name[0].toLowerCase() !== lw[0]) continue;
        const limit = name.length < 8 ? Math.min(maxD, 1) : maxD;
        const d = levenshtein(lw, name.toLowerCase(), limit);
        if (d <= limit && (!best || d < best.d)) best = { name, d };
      }
      return best ? sameCase(word, best.name) + (/'s$/i.test(word) ? word.slice(-2) : "") : word;
    });
  }
  return out;
}
