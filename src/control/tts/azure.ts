import type { PcmProvider, PcmResult, ProgressInfo } from "./types.ts";
import type { WorkerLink } from "./elevenlabs.ts";

export interface AzureConfig { voice: string; lang: string; speed: number }

/**
 * Azure Speech (free F0 tier) through the Worker's /tts-azure route; the key never reaches the browser.
 * A Greek neural voice asked to read English gives a Greek-accented English (D58).
 */
export class AzureProvider implements PcmProvider {
  kind = "pcm" as const;
  id = "azure" as const;
  label = "Azure Speech (free tier, via the Worker)";
  ready = false;
  private cfg: AzureConfig;
  private link: WorkerLink;
  constructor(cfg: AzureConfig, link: WorkerLink) { this.cfg = cfg; this.link = link; }
  setConfig(cfg: AzureConfig) { this.cfg = cfg; }
  cacheKey() { return `azure:${this.cfg.voice}:${this.cfg.lang}:${this.cfg.speed}`; }

  async init(onProgress: (p: ProgressInfo) => void) {
    onProgress({ status: "Checking Azure Speech…" });
    const res = await fetch(this.link.url() + "/health", { headers: { "X-Session-Code": this.link.code() } });
    const j = await res.json();
    if (!j.ttsAzure) throw new Error("Azure Speech is not enabled on the Worker (needs the AZURE_SPEECH_KEY and AZURE_SPEECH_REGION secrets).");
    if (!this.cfg.voice) throw new Error("No Azure voice name in settings.");
    this.ready = true;
    onProgress({ status: "Azure Speech ready", pct: 100 });
  }

  async synth(text: string, signal?: AbortSignal): Promise<PcmResult> {
    const res = await fetch(this.link.url() + "/tts-azure", {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", "X-Session-Code": this.link.code() },
      body: JSON.stringify({ text, voice: this.cfg.voice, lang: this.cfg.lang || undefined, rate: this.cfg.speed }),
    });
    if (!res.ok) throw new Error(`Azure Speech ${res.status}`);
    const buf = await res.arrayBuffer();
    const dv = new DataView(buf);
    const pcm = new Float32Array(Math.floor(buf.byteLength / 2));
    for (let i = 0; i < pcm.length; i++) pcm[i] = dv.getInt16(i * 2, true) / 32768;
    return { pcm, sampleRate: 24000 };
  }
  dispose() { this.ready = false; }
}
