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

  async synth(text: string, signal?: AbortSignal): Promise<PcmResult> {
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
    return { pcm: audio.getChannelData(0).slice(), sampleRate: audio.sampleRate };
  }
  dispose() { this.ready = false; void this.ctx?.close(); this.ctx = null; }
}
