import type { PcmProvider, PcmResult, ProgressInfo } from "./types.ts";
import type { WorkerLink } from "./elevenlabs.ts";
import { stripForSpeech } from "../../../worker/src/ssml.ts";

/** Azure's free tier allows about 20 requests a minute; the Worker allows 30. */
const MAX_PER_MIN = 17;
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); reject(new DOMException("Aborted", "AbortError")); }, { once: true });
  });

export interface AzureConfig { voice: string; lang: string; speed: number }

/**
 * Azure Speech (free F0 tier) through the Worker's /tts-azure route; the key never reaches the browser.
 * The Worker builds the SSML (worker/src/ssml.ts): a multilingual voice reading the English inside
 * <lang xml:lang="el-GR"> for a Greek accent, slower and lower, with pauses for ellipses and dashes (D59).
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
  // "azure4": SSML with pitch, accent, pauses, English short words and Azure silence controls (D59, D60); older recordings are not reused
  cacheKey() { return `azure4:${this.cfg.voice}:${this.cfg.lang}:${this.cfg.speed}`; }

  async init(onProgress: (p: ProgressInfo) => void) {
    onProgress({ status: "Checking Azure Speech…" });
    const res = await fetch(this.link.url() + "/health", { headers: { "X-Session-Code": this.link.code() } });
    const j = await res.json();
    if (!j.ttsAzure) throw new Error("Azure Speech is not enabled on the Worker (needs the AZURE_SPEECH_KEY and AZURE_SPEECH_REGION secrets).");
    if (!this.cfg.voice) throw new Error("No Azure voice name in settings.");
    this.ready = true;
    onProgress({ status: "Azure Speech ready", pct: 100 });
  }

  /** Start times of recent requests: the free tier allows about 20 a minute, so stay under that. */
  private sent: number[] = [];
  private async pace(signal?: AbortSignal) {
    for (;;) {
      const now = Date.now();
      this.sent = this.sent.filter((t) => now - t < 60_000);
      if (this.sent.length < MAX_PER_MIN) { this.sent.push(now); return; }
      await sleep(this.sent[0] + 60_000 - now + 50, signal);
    }
  }

  async synth(text: string, signal?: AbortSignal): Promise<PcmResult> {
    // a line that is only a stage direction (*strokes beard*) has nothing to say: a short silence
    if (!stripForSpeech(text)) return { pcm: new Float32Array(Math.round(24000 * 0.3)), sampleRate: 24000 };
    let res: Response | null = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      await this.pace(signal);
      res = await fetch(this.link.url() + "/tts-azure", {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json", "X-Session-Code": this.link.code() },
        body: JSON.stringify({ text, voice: this.cfg.voice, lang: this.cfg.lang || undefined, rate: this.cfg.speed }),
      });
      if (res.status !== 429) break;
      // told to slow down (by Azure or the Worker): wait and try again
      const wait = Number(res.headers.get("Retry-After")) || 8;
      await sleep(Math.min(30, wait) * 1000, signal);
    }
    if (!res || !res.ok) throw new Error(res && res.status === 429 ? "Azure Speech is busy (too many requests); wait a minute and try again" : `Azure Speech ${res?.status}`);
    const buf = await res.arrayBuffer();
    const dv = new DataView(buf);
    const pcm = new Float32Array(Math.floor(buf.byteLength / 2));
    for (let i = 0; i < pcm.length; i++) pcm[i] = dv.getInt16(i * 2, true) / 32768;
    return { pcm, sampleRate: 24000 };
  }
  dispose() { this.ready = false; }
}
