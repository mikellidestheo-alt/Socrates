import type { SpeakerKind } from "./types.ts";

/**
 * Reads the "Who is speaking" choice. Prosecutors are "p0", "p1", "p2"; everyone else is named.
 * (A plain "starts with p" check also caught "presiding", so the Archon was treated as a prosecutor: D89.)
 */
export function parseSpeakerChoice(v: string): { speaker: SpeakerKind; prosecutorIndex?: number } {
  const m = /^p(\d+)$/.exec(v);
  if (m) return { speaker: "prosecutor", prosecutorIndex: Number(m[1]) };
  if (v === "juror" || v === "presiding" || v === "other") return { speaker: v };
  return { speaker: "other" };
}
