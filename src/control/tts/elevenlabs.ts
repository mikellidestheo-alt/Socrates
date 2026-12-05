import type { PcmProvider, PcmResult, ProgressInfo } from "./types.ts";

export interface ElevenConfig { voiceId: string; modelId: string; stability: number; similarityBoost: number; speed: number }
export interface WorkerLink { url: () => string; code: () => string }

/** ElevenLabs through the Worker's /tts route (the key never reaches the browser). Off unless configured. */
export class ElevenLabsProvider implements PcmProvider {
  kind = "pcm" as const;
  id = "elevenlabs" as const;
  label = "ElevenLabs (paid, via the Worker)";
  ready = false;
  private cfg: ElevenConfig;
  private link: WorkerLink;
  constructor(cfg: ElevenConfig, link: WorkerLink) { this.cfg = cfg; this.link = link; }
  setConfig(cfg: ElevenConfig) { this.cfg = cfg; }
  cacheKey() { return `eleven:${this.cfg.voiceId}:${this.cfg.modelId}:${this.cfg.speed}:${this.cfg.stability}`; }

  async init(onProgress: (p: ProgressInfo) => void) {
    onProgress({ status: "Checking ElevenLabs…" });
    const res = await fetch(this.link.url() + "/health", { headers: { "X-Session-Code": this.link.code() } });
    const j = await res.json();
    if (!j.tts) throw new Error("ElevenLabs is not enabled on the Worker (no ELEVENLABS_API_KEY secret).");
    if (!this.cfg.voiceId) throw new Error("No ElevenLabs voice ID in settings.");
    this.ready = true;
    onProgress({ status: "ElevenLabs ready", pct: 100 });
  }

  async synth(text: string, signal?: AbortSignal): Promise<PcmResult> {
    const res = await fetch(this.link.url() + "/tts", {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", "X-Session-Code": this.link.code() },
      body: JSON.stringify({
        text, voiceId: this.cfg.voiceId, modelId: this.cfg.modelId,
        voiceSettings: { stability: this.cfg.stability, similarity_boost: this.cfg.similarityBoost, speed: this.cfg.speed },
      }),
    });
    if (!res.ok || !res.body) throw new Error(`ElevenLabs ${res.status}`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const chunks: Uint8Array[] = [];
    const chars: string[] = [], starts: number[] = [], ends: number[] = [];
    const handle = (line: string) => {
      if (!line.trim()) return;
      const j = JSON.parse(line);
      if (j.audio_base64) { const bin = atob(j.audio_base64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); chunks.push(u); }
      const a = j.alignment ?? j.normalized_alignment;
      if (a) { chars.push(...a.characters); starts.push(...a.character_start_times_seconds); ends.push(...a.character_end_times_seconds); }
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) { handle(buf.slice(0, nl)); buf = buf.slice(nl + 1); }
    }
    handle(buf);
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const bytes = new Uint8Array(total);
    let o = 0; for (const c of chunks) { bytes.set(c, o); o += c.length; }
    const pcm = new Float32Array(Math.floor(total / 2));
    const dv = new DataView(bytes.buffer, bytes.byteOffset, total);
    for (let i = 0; i < pcm.length; i++) pcm[i] = dv.getInt16(i * 2, true) / 32768;
    return { pcm, sampleRate: 24000, charTimes: starts.length ? { start: starts, end: ends } : undefined };
  }
  dispose() { this.ready = false; }
}
