import { GAZES, MOODS, type Flag, type Gaze, type Mood, type ReplyTag } from "./types.ts";

export const DEFAULT_TAG: ReplyTag = { mood: "neutral", gaze: "prosecutor", flags: [], safeguard: false };

const TAG_RE = /^\s*\[\[([^\]]*)\]\]/;

/** Parses the inside of a tag like "mood:wry gaze:jury flag:rude". Unknown values fall back to defaults. */
export function parseTagBody(body: string, fallback: ReplyTag = DEFAULT_TAG): ReplyTag {
  const tag: ReplyTag = { ...fallback, flags: [], safeguard: false };
  if (/^\s*safeguard\s*$/i.test(body)) return { ...tag, safeguard: true };
  for (const part of body.split(/[\s,]+/)) {
    const [k, v] = part.toLowerCase().split(":");
    if (!k || !v) continue;
    if (k === "mood" && (MOODS as readonly string[]).includes(v)) tag.mood = v as Mood;
    else if (k === "gaze") {
      const g = v === "presiding" || v === "court" ? "presiding" : v;
      if ((GAZES as readonly string[]).includes(g)) tag.gaze = g as Gaze;
    } else if (k === "flag" && (v === "rude" || v === "offtopic") && !tag.flags.includes(v as Flag)) tag.flags.push(v as Flag);
  }
  return tag;
}

export interface HeadResult {
  /** true once the tag is resolved (found, or clearly absent) */
  resolved: boolean;
  tag: ReplyTag;
  /** text after the tag (valid only if resolved) */
  rest: string;
  hadTag: boolean;
}

/**
 * Streaming-safe: call with the whole text received so far. While the text could still be the
 * start of a tag it reports unresolved so nothing is spoken prematurely.
 */
export function parseHead(buffer: string, fallback: ReplyTag = DEFAULT_TAG): HeadResult {
  const trimmed = buffer.replace(/^\s+/, "");
  if (trimmed.length === 0) return { resolved: false, tag: fallback, rest: "", hadTag: false };
  if (trimmed.startsWith("[")) {
    const m = TAG_RE.exec(buffer);
    if (m) return { resolved: true, tag: parseTagBody(m[1], fallback), rest: buffer.slice(m[0].length).replace(/^\s+/, ""), hadTag: true };
    if (trimmed.length < 120 && (trimmed === "[" || trimmed.startsWith("[["))) return { resolved: false, tag: fallback, rest: "", hadTag: false };
  }
  return { resolved: true, tag: fallback, rest: buffer, hadTag: false };
}

/** Removes any stray tags that appear later in the text (the model should not, but never speak them). */
export function stripTags(text: string): string {
  return text.replace(/\[\[[^\]]*\]\]/g, "").replace(/\s{2,}/g, " ").trim();
}

/** Final parse of a complete reply. */
export function parseReply(full: string, fallback: ReplyTag = DEFAULT_TAG): { tag: ReplyTag; text: string; hadTag: boolean } {
  const head = parseHead(full, fallback);
  return { tag: head.tag, text: stripTags(head.rest), hadTag: head.hadTag };
}

/**
 * Deterministic safety net on top of the model's [[safeguard]] signal: phrases that a student
 * might say outside the role-play that should alert the teacher. Intentionally broad; the teacher decides.
 */
const SAFEGUARD_PATTERNS: RegExp[] = [
  /\b(hit|hits|hitting|hurt|hurts|hurting|beat|beats|beating|abus\w*|touch\w*)\b[^.?!]{0,40}\b(me|my)\b/i,
  /\b(isn'?t|is not|not|aren'?t)\s+(really\s+)?part of the (trial|role ?play|game)\b/i,
  /\boutside (of )?the (trial|role ?play|game)\b/i,
  /\b(kill|hurt|harm) myself\b/i,
  /\bsuicid\w*\b/i,
  /\bself[- ]harm\w*\b/i,
  /\bwant to die\b/i,
  /\b(i am|i'm) (being )?(bullied|abused|hurt)\b/i,
  /\bsomeone (at home|is) (has been )?(hitting|hurting|touching)\b/i,
];
export function looksLikeSafeguardConcern(input: string): boolean {
  return SAFEGUARD_PATTERNS.some((re) => re.test(input));
}
