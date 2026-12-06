import type { PcmProvider, PcmResult, ProgressInfo } from "./types.ts";
import type { WorkerLink } from "./elevenlabs.ts";
import { stripForSpeech } from "../../../worker/src/ssml.ts";

export interface KokoroHostedConfig { voice: string; speed: number }

/**
 * Kokoro-82M run on DeepInfra's servers, through the Worker's /tts-kokoro route (the key never reaches the
 * browser). The same voices as the in-browser Kokoro, but nothing is computed on this laptop (D80).
 */
export class KokoroHostedProvider implements PcmProvider {
  kind = "pcm" as const;
  id = "kokorohosted" as const;
  label = "Kokoro (hosted, via the Worker)";
  ready = false;
  parallel = true;
  private active = 0;
  private waiting: (() => void)[] = [];
  private cfg: KokoroHostedConfig;
  private link: WorkerLink;
  private ctx: AudioContext | null = null;
  constructor(cfg: KokoroHostedConfig, link: WorkerLink) { this.cfg = cfg; this.link = link; }
  setConfig(cfg: KokoroHostedConfig) { this.cfg = cfg; }
  cacheKey() { return `kokorohosted:${this.cfg.voice}:${this.cfg.speed}`; }

  async init(onProgress: (p: ProgressInfo) => void) {
    onProgress({ status: "Checking hosted Kokoro…" });
    const res = await fetch(this.link.url() + "/health", { headers: { "X-Session-Code": this.link.code() } });
    const j = await res.json();
    if (!j.ttsKokoro) throw new Error("Hosted Kokoro is not enabled on the Worker (needs the DEEPINFRA_API_KEY secret).");
    this.ready = true;
    onProgress({ status: "Hosted Kokoro ready", pct: 100 });
  }

  /** at most four requests in flight, so a long answer is fetched together without flooding the service */
  private async slot<T>(fn: () => Promise<T>): Promise<T> {
    while (this.active >= 4) await new Promise<void>((r) => this.waiting.push(r));
    this.active++;
    try { return await fn(); } finally { this.active--; this.waiting.shift()?.(); }
  }

  synth(text: string, signal?: AbortSignal): Promise<PcmResult> { return this.slot(() => this.fetchOne(text, signal)); }

  private async fetchOne(text: string, signal?: AbortSignal): Promise<PcmResult> {
    const t0 = performance.now();
    if (!stripForSpeech(text)) return { pcm: new Float32Array(Math.round(24000 * 0.3)), sampleRate: 24000 };
    let res: Response | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      res = await fetch(this.link.url() + "/tts-kokoro", {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json", "X-Session-Code": this.link.code() },
        body: JSON.stringify({ text, voice: this.cfg.voice, speed: this.cfg.speed }),
      });
      if (res.status !== 429) break;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
    if (!res || !res.ok) throw new Error(res && res.status === 429 ? "Hosted Kokoro is busy; wait a moment and try again" : `Hosted Kokoro ${res?.status}`);
    const buf = await res.arrayBuffer();
    this.ctx ??= new AudioContext();
    const audio = await this.ctx.decodeAudioData(buf);   // handles the WAV header, whatever sample rate the service uses
    const w = window as unknown as { __ttsTimes?: { chars: number; ms: number }[] };
    (w.__ttsTimes ??= []).push({ chars: text.length, ms: Math.round(performance.now() - t0) });   // per-sentence timing, for diagnosis
    return { pcm: audio.getChannelData(0).slice(), sampleRate: audio.sampleRate };
  }
  dispose() { this.ready = false; void this.ctx?.close(); this.ctx = null; }
}
