/**
 * SSML for the Azure Speech voice of Socrates (DECISIONS.md D59).
 *
 * Used for every Azure request, so pre-written set speeches and live replies from Claude get the same
 * treatment: markdown and stage directions removed, text XML-escaped, ellipses and em-dashes turned into
 * short pauses, and the whole line read by a multilingual voice inside <lang xml:lang="el-GR"> so the
 * English carries a Greek accent. Intonation is shaped the way Azure's neural voices respond best: through
 * punctuation and Azure's own silence controls (mstts:silence), not forced pitch curves.
 */

export const DEFAULT_VOICE = "en-US-AndrewMultilingualNeural";
export const FALLBACK_VOICE = "en-GB-RyanMultilingualNeural";
export const DEFAULT_ACCENT = "el-GR";
export const PAUSE = '<break time="350ms"/>';

export interface SsmlOptions {
  voice?: string;
  /** accent language for multilingual voices; "" for none. Default el-GR for multilingual voices. */
  lang?: string;
  /** speaking speed: 1 = normal (the app default), 0.94 = rate -6%, 0.9 = -10% */
  speed?: number;
  /** optional pitch change, e.g. "-8%"; none by default (the voice's natural pitch, D62) */
  pitch?: string;
  /** leave out the intonation extras (silence controls and beats): the safe form if Azure refuses them */
  plain?: boolean;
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
 * The short words reported as spelled out letter by letter inside the Greek-accent block. Only these are cut
 * out: every cut is a switch between two language segments, and too many switches put gaps between words
 * (D66). If another word is spelled out, add it here.
 */
export const SPELLED_OUT = ["by", "as"];

/**
 * Inside a Greek-accent block, the words in SPELLED_OUT are read as abbreviations, letter by letter. Runs of
 * them are given back to the voice's own English, so the result is sibling <lang> elements, never nested ones. Input is escaped text with our <break/> tags; entity
 * names (&lt;) and contractions (it&apos;s) are left alone.
 */
export function accentWithShortWordsInEnglish(escaped: string, accent: string, english: string): string {
  const w = SPELLED_OUT.join("|");
  const short = new RegExp(`(?<![\\w&;])(?:${w})(?:\\s+(?:${w}))*(?![\\w;&])`, "gi");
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

/**
 * Azure's own silence controls (mstts:silence) shape the rhythm: a short breath at commas, a longer one at
 * semicolons and colons, and a modest tail so the separately spoken sentences run on like one speech.
 * Values are milliseconds.
 */
export const SILENCES = { "Leading-exact": 40, "Tailing-exact": 280, "Comma-exact": 170, "Semicolon-exact": 300 } as const;

/** Phrases Socrates opens a thought with; a slightly longer beat after them sounds deliberate, not read out. */
const OPENERS = /^((?:But |And |Now |So |Well |Come |Then )?(?:tell me|well|now|so|come|then|and yet|very well|consider|look|surely|indeed|you see|my friend|good juror|honourable prosecutor|your honour)),\s+/i;

/** A short beat after an opening phrase ("Tell me, …") and at a colon. Input is escaped text. */
export function addDeliberatePauses(escaped: string): string {
  return escaped
    .replace(OPENERS, '$1, <break time="150ms"/> ')
    .replace(/:\s+(?=\S)/g, ': <break time="200ms"/> ');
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
  const paced = addPauses(xmlEscape(stripForSpeech(text)));
  const body = opts.plain ? paced : addDeliberatePauses(paced);
  const docLang = voice.split("-").slice(0, 2).join("-");
  const silences = opts.plain ? "" : Object.entries(SILENCES).map(([t, ms]) => `<mstts:silence type="${t}" value="${ms}ms"/>`).join("");
  const english = docLang.startsWith("en-") ? docLang : "en-GB";
  const inner = !lang ? body : multilingual && !lang.startsWith("en-") ? accentWithShortWordsInEnglish(body, lang, english) : `<lang xml:lang="${lang}">${body}</lang>`;
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="http://www.w3.org/2001/mstts" xml:lang="${docLang}">`
    + `<voice name="${voice}">${silences}<prosody rate="${rateFromSpeed(opts.speed)}"${opts.pitch ? ` pitch="${opts.pitch}"` : ""}>${inner}</prosody></voice></speak>`;
}
