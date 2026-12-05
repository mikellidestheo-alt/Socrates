/**
 * SSML for the Azure Speech voice of Socrates (DECISIONS.md D59).
 *
 * Used for every Azure request, so pre-written set speeches and live replies from Claude get the same
 * treatment: markdown and stage directions removed, text XML-escaped, ellipses and em-dashes turned into
 * short pauses, and the whole line read by a multilingual voice inside <lang xml:lang="el-GR"> so the
 * English carries a Greek accent.
 */

export const DEFAULT_VOICE = "en-GB-RyanMultilingualNeural";
export const FALLBACK_VOICE = "en-US-AndrewMultilingualNeural";
export const DEFAULT_ACCENT = "el-GR";
export const PAUSE = '<break time="350ms"/>';

export interface SsmlOptions {
  voice?: string;
  /** accent language for multilingual voices; "" for none. Default el-GR for multilingual voices. */
  lang?: string;
  /** speaking speed: 0.9 = rate -10% (the default) */
  speed?: number;
  /** pitch change, e.g. "-8%" */
  pitch?: string;
}

/** Removes markdown and stage directions so the voice never reads symbols or actions aloud. */
export function stripForSpeech(input: string): string {
  let t = input;
  t = t.replace(/\[\[[^\]]*\]\]/g, " ");                          // our own [[mood:…]] tags, if any slip through
  t = t.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1");              // [text](link) → text
  t = t.replace(/```[\s\S]*?```/g, " ").replace(/`([^`]*)`/g, "$1");
  t = t.replace(/(\*\*|__)(.+?)\1/g, "$2");                      // **bold**, __bold__ → words
  t = t.replace(/\*[^*\n]+\*/g, " ");                            // *strokes beard* → removed
  t = t.replace(/\[[^\]\n]*\]/g, " ");                           // [pauses] → removed
  t = t.replace(/(^|\s)_([^_\n]+)_(?=\s|[.,;:!?]|$)/g, "$1$2");  // _italic_ → words
  t = t.replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "");      // headings, quotes, list markers
  t = t.replace(/[*_#~|]/g, " ");                                 // any stray markdown symbols
  return t.replace(/\s+([.,;:!?])/g, "$1").replace(/\s{2,}/g, " ").trim();
}

export function xmlEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/** Ellipses (... or …) and em-dashes become short pauses. Input must already be escaped. */
export function addPauses(escaped: string): string {
  return escaped
    .replace(/\s*(?:\.{3,}|…)\s*/g, ` ${PAUSE} `)
    .replace(/\s*(?:—|--)\s*/g, ` ${PAUSE} `)
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Inside a Greek-accent block, a free-standing word of one or two Latin letters ("by", "as", "I") is read
 * as an abbreviation, letter by letter. Runs of such words are given back to the voice's own English, so the
 * result is sibling <lang> elements, never nested ones. Input is escaped text with our <break/> tags; entity
 * names (&lt;) and contractions (it&apos;s) are left alone.
 */
export function accentWithShortWordsInEnglish(escaped: string, accent: string, english: string): string {
  const short = /(?<![\w&;])[A-Za-z]{1,2}(?:\s+[A-Za-z]{1,2})*(?![\w;&])/g;
  const parts: string[] = [];
  let last = 0;
  for (const m of escaped.matchAll(short)) {
    const i = m.index ?? 0;
    const before = escaped.slice(last, i);
    if (before.trim()) parts.push(`<lang xml:lang="${accent}">${before}</lang>`);
    else if (before) parts.push(before);
    parts.push(`<lang xml:lang="${english}">${m[0]}</lang>`);
    last = i + m[0].length;
  }
  const rest = escaped.slice(last);
  if (rest.trim()) parts.push(`<lang xml:lang="${accent}">${rest}</lang>`);
  else if (rest) parts.push(rest);
  return parts.join("");
}

export function rateFromSpeed(speed = 0.9): string {
  const pct = Math.round((Math.min(1.3, Math.max(0.6, speed)) - 1) * 100);
  return `${pct >= 0 ? "+" : ""}${pct}%`;
}

/** The complete SSML document for one line, set speech or live reply alike. */
export function buildSocratesSsml(text: string, opts: SsmlOptions = {}): string {
  const voice = opts.voice || DEFAULT_VOICE;
  const multilingual = /Multilingual/i.test(voice);
  const lang = opts.lang !== undefined ? opts.lang : multilingual ? DEFAULT_ACCENT : "";
  const body = addPauses(xmlEscape(stripForSpeech(text)));
  const docLang = voice.split("-").slice(0, 2).join("-");
  const english = docLang.startsWith("en-") ? docLang : "en-GB";
  const inner = !lang ? body : multilingual && !lang.startsWith("en-") ? accentWithShortWordsInEnglish(body, lang, english) : `<lang xml:lang="${lang}">${body}</lang>`;
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="http://www.w3.org/2001/mstts" xml:lang="${docLang}">`
    + `<voice name="${voice}"><prosody rate="${rateFromSpeed(opts.speed)}" pitch="${opts.pitch ?? "-8%"}">${inner}</prosody></voice></speak>`;
}
