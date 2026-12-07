import persona from "../../content/persona.md?raw";
import keyPassages from "../../content/sources/key-passages.md?raw";
import apologyPlato from "../../content/sources/plato-apology.txt?raw";
import apologyXenophon from "../../content/sources/xenophon-apology.txt?raw";
import setpiecesMd from "../../content/setpieces.md?raw";
import fallbackMd from "../../content/fallback-lines.md?raw";
import pronunciations from "../../content/pronunciations.json";
import nameCorrections from "../../content/name-corrections.json";
import { buildSystemPrompt } from "./prompt.ts";
import { parseFallbacks, parseSetPieces } from "./parse.ts";
import type { NameCorrections } from "./names.ts";

/** Everything editable under content/, parsed once at start-up. */
export const content = {
  systemPrompt: buildSystemPrompt({ persona, keyPassages, apologyPlato, apologyXenophon }),
  setpieces: parseSetPieces(setpiecesMd),
  fallbacks: parseFallbacks(fallbackMd),
  pronunciations: (pronunciations as { words: Record<string, string> }).words,
  pronunciationsKokoro: ((pronunciations as { kokoro?: Record<string, string> }).kokoro ?? {}) as Record<string, string>,
  pronunciationsAzure: ((pronunciations as { azure?: Record<string, string> }).azure ?? {}) as Record<string, string>,
  names: nameCorrections as unknown as NameCorrections,
};
