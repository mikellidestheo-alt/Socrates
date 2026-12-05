import defaults from "../../content/settings.json";
import type { Settings } from "./types.ts";

const KEY = "socrates.settings.v1";

function merge<T>(base: T, over: unknown): T {
  if (over && typeof over === "object" && !Array.isArray(over) && base && typeof base === "object" && !Array.isArray(base)) {
    const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
    for (const [k, v] of Object.entries(over as Record<string, unknown>)) {
      if (k.startsWith("_")) continue;
      out[k] = k in out ? merge(out[k], v) : v;
    }
    return out as T;
  }
  return (over === undefined || over === null ? base : over) as T;
}

/** Repository defaults (content/settings.json) overlaid with this browser's saved changes. */
export function loadSettings(): Settings {
  let local: unknown = undefined;
  try { local = JSON.parse(localStorage.getItem(KEY) ?? "null"); } catch { /* ignore */ }
  const s = merge(defaults as unknown as Settings, local);
  // The Worker address is part of the site, not a personal choice: always use the site's own value,
  // so a browser that saved a blank (or old) address earlier cannot fall back to practice mode.
  if ((defaults as unknown as Settings).workerUrl) s.workerUrl = (defaults as unknown as Settings).workerUrl;
  // Browsers that saved the first Azure set-up (Greek voice reading English, no accent language) move to
  // the multilingual voice with a Greek accent (D59). A different voice chosen on purpose is kept.
  const az = s.voice?.azure;
  if (az && az.voice === "el-GR-NestorasNeural" && !az.lang) {
    const d = (defaults as unknown as Settings).voice.azure;
    az.voice = d.voice; az.lang = d.lang;
  }
  // Azure's speed used to be copied from the Phonon/Kokoro speed box (0.9 = 10% slower); it now has its own
  // default (0.95 = 5% slower, D62). Move browsers still on the old copied value.
  if (az && az.speed === 0.9) az.speed = (defaults as unknown as Settings).voice.azure.speed;
  return s;
}

export function saveSettings(s: Settings) {
  localStorage.setItem(KEY, JSON.stringify(s));
}

export function resetSettings() {
  localStorage.removeItem(KEY);
}

export function defaultSettings(): Settings {
  return merge(defaults as unknown as Settings, undefined);
}
