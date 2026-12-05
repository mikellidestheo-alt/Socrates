import type { PcmProvider, PcmResult, ProgressInfo } from "./types.ts";

export interface PiperConfig { voiceId: string }

/**
 * Piper (VITS) voices via @diffusionstudio/vits-web. Much faster than Kokoro on a weak CPU and works
 * without multi-threading, at some cost in naturalness. Runtime files and voices download on first use.
 */
export class PiperProvider implements PcmProvider {
  kind = "pcm" as const;
  id = "piper" as const;
  label = "Piper (free, fast, plainer voice)";
  ready = false;
  private cfg: PiperConfig;
  lastSynthMs = 0;
  lastAudioSeconds = 0;
  constructor(cfg: PiperConfig) { this.cfg = cfg; }
  setConfig(cfg: PiperConfig) { this.cfg = cfg; }
  cacheKey() { return `piper:${this.cfg.voiceId}`; }

  async init(onProgress: (p: ProgressInfo) => void) {
    if (this.ready) return;
    onProgress({ status: "Loading the Piper voice…", pct: 0 });
    const tts = await import("@diffusionstudio/vits-web");
    // A short first sentence downloads the voice and warms the runtime.
    await tts.predict({ text: "Ready.", voiceId: this.cfg.voiceId as never }, (p: { loaded: number; total: number }) => {
      if (p.total) onProgress({ status: "Downloading the Piper voice", pct: (100 * p.loaded) / p.total });
    });
    this.ready = true;
    onProgress({ status: "Voice ready", pct: 100 });
  }

  async synth(text: string, signal?: AbortSignal): Promise<PcmResult> {
    const tts = await import("@diffusionstudio/vits-web");
    const t0 = performance.now();
    const wav = await tts.predict({ text, voiceId: this.cfg.voiceId as never });
    if (signal?.aborted) throw new DOMException("aborted", "AbortError");
    const buf = await wav.arrayBuffer();
    const dv = new DataView(buf);
    const sampleRate = dv.getUint32(24, true);
    const n = (buf.byteLength - 44) >> 1;
    const pcm = new Float32Array(n);
    for (let i = 0; i < n; i++) pcm[i] = dv.getInt16(44 + i * 2, true) / 32768;
    this.lastSynthMs = performance.now() - t0;
    this.lastAudioSeconds = n / sampleRate;
    return { pcm, sampleRate };
  }
  dispose() { this.ready = false; }
}
