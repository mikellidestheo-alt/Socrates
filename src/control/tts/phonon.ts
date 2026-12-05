import type { PcmProvider, PcmResult, ProgressInfo } from "./types.ts";

export interface PhononConfig { voice: string; speed: number; backend?: "auto" | "webgpu" | "cpu" }

type PhononModule = typeof import("phonon-webgpu");
type PhononModel = Awaited<ReturnType<PhononModule["Phonon"]["load"]>>;
export type PhononVoice = PhononModel["voices"][number];

/**
 * Phonon 31M (Gradium, Apache-2.0) through blixt/phonon: WebGPU when the browser has it, else a
 * multi-threaded WebAssembly CPU engine. Much faster than Kokoro, and it reports when each word is heard,
 * which drives the lip-sync directly.
 */
export class PhononProvider implements PcmProvider {
  kind = "pcm" as const;
  id = "phonon" as const;
  label = "Phonon (free, fast, natural)";
  ready = false;
  private cfg: PhononConfig;
  private model: PhononModel | null = null;
  private loading: Promise<void> | null = null;
  loadInfo: { backend: string; threads: number; loadMs: number } | null = null;
  lastSynthMs = 0;
  lastAudioSeconds = 0;

  constructor(cfg: PhononConfig) { this.cfg = cfg; }
  setConfig(cfg: PhononConfig) {
    const backendChanged = (cfg.backend ?? "auto") !== (this.cfg.backend ?? "auto");
    this.cfg = cfg;
    if (backendChanged) this.dispose();
  }
  cacheKey() { return `phonon31:${this.cfg.voice}:${this.cfg.speed}`; }
  get voices(): readonly PhononVoice[] { return this.model?.voices ?? []; }

  init(onProgress: (p: ProgressInfo) => void): Promise<void> {
    if (this.ready) return Promise.resolve();
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const t0 = performance.now();
      onProgress({ status: "Loading the Phonon voice…", pct: 0 });
      const { Phonon } = await import("phonon-webgpu");
      this.model = await Phonon.load({
        backend: this.cfg.backend ?? "auto",
        progress: (pct) => onProgress({ status: "Downloading the Phonon voice", pct }),
      });
      const b = this.model.backend;
      this.loadInfo = { backend: b.name === "cpu" ? `cpu (${b.simd})` : "webgpu", threads: b.name === "cpu" ? b.threads : 0, loadMs: Math.round(performance.now() - t0) };
      this.ready = true;
      onProgress({ status: "Voice ready", pct: 100 });
    })().catch((e) => { this.loading = null; throw e; });
    return this.loading;
  }

  async synth(text: string, signal?: AbortSignal): Promise<PcmResult> {
    if (!this.model) await this.init(() => {});
    const t0 = performance.now();
    const sp = await this.model!.speak(text, { voice: this.cfg.voice, speed: this.cfg.speed, seed: seedOf(text), signal });
    this.lastSynthMs = performance.now() - t0;
    this.lastAudioSeconds = sp.audio.length / sp.sampleRate;
    return { pcm: sp.audio, sampleRate: sp.sampleRate, charTimes: wordsToCharTimes(text, sp.words) };
  }

  dispose() { void this.model?.close(); this.model = null; this.ready = false; this.loading = null; }
}

/** The same sentence always gets the same take, so a re-recorded line does not change voice. */
function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Spreads each word's start and end over its characters in the text; gaps take the nearest time. */
export function wordsToCharTimes(text: string, words: ReadonlyArray<{ text: string; start: number; end: number }>): { start: number[]; end: number[] } {
  const n = text.length;
  const start: number[] = new Array(n).fill(NaN), end: number[] = new Array(n).fill(NaN);
  const lower = text.toLowerCase();
  let cursor = 0;
  for (const w of words) {
    const key = w.text.toLowerCase().replace(/[^a-z0-9']/g, "");
    if (!key) continue;
    const at = lower.indexOf(key, cursor);
    if (at < 0 || at - cursor > 40) continue;
    const len = key.length;
    for (let i = 0; i < len; i++) {
      start[at + i] = w.start + ((w.end - w.start) * i) / len;
      end[at + i] = w.start + ((w.end - w.start) * (i + 1)) / len;
    }
    cursor = at + len;
  }
  // fill the gaps (spaces, punctuation, words the tokenizer wrote differently)
  let last = 0;
  for (let i = 0; i < n; i++) { if (Number.isNaN(start[i])) { start[i] = last; end[i] = last; } else last = end[i]; }
  return { start, end };
}
