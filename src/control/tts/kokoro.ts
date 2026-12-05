import type { PcmProvider, PcmResult, ProgressInfo } from "./types.ts";

export interface KokoroConfig { voice: string; speed: number; dtype: "auto" | "q8" | "q4" | "fp32"; device?: "wasm" | "webgpu" }

/** Kokoro-82M running in a Web Worker. Free, offline once the model has been downloaded. */
export class KokoroProvider implements PcmProvider {
  kind = "pcm" as const;
  id = "kokoro" as const;
  label = "Kokoro (free, in this browser)";
  ready = false;
  private worker: Worker | null = null;
  private seq = 1;
  private pending = new Map<number, { resolve(r: PcmResult): void; reject(e: Error): void; ms?: number }>();
  private cfg: KokoroConfig;
  lastSynthMs = 0;
  lastAudioSeconds = 0;
  loadInfo: { device: string; dtype: string; loadMs: number; threads: number; note?: string } | null = null;

  constructor(cfg: KokoroConfig) { this.cfg = cfg; }

  setConfig(cfg: Partial<KokoroConfig>) {
    const before = this.worker ? this.chosenDtype() + this.wantedDevice() : null;
    this.cfg = { ...this.cfg, ...cfg };
    // a loaded model of a different quality or on a different chip has to be unloaded
    if (before && before !== this.chosenDtype() + this.wantedDevice()) this.dispose();
  }
  /** The chip the settings ask for. WebGPU is only attempted where the browser offers it. */
  wantedDevice(): "wasm" | "webgpu" {
    return this.cfg.device === "webgpu" && typeof navigator !== "undefined" && "gpu" in navigator ? "webgpu" : "wasm";
  }
  // what actually loaded (WebGPU can fall back to the processor) once known, else what was asked for
  cacheKey() { return `kokoro:${this.cfg.voice}:${this.cfg.speed}:${this.loadInfo?.dtype ?? this.chosenDtype()}${(this.loadInfo?.device ?? this.wantedDevice()) === "webgpu" ? ":gpu" : ""}`; }
  chosenDtype(): "q8" | "q4" | "fp32" {
    if (this.wantedDevice() === "webgpu") return "fp32";   // the 8-bit model is not reliable on WebGPU
    if (this.cfg.dtype !== "auto") return this.cfg.dtype;
    const saved = localStorage.getItem("socrates.kokoro.dtype");
    return saved === "q4" || saved === "q8" ? saved : "q8";
  }

  init(onProgress: (p: ProgressInfo) => void): Promise<void> {
    if (this.ready) return Promise.resolve();
    if (this.worker) return this.initPromise!;
    this.worker = new Worker(new URL("./kokoro.worker.ts", import.meta.url), { type: "module" });
    this.initPromise = new Promise<void>((resolve, reject) => {
      this.worker!.onmessage = (e) => {
        const m = e.data;
        if (m.type === "progress") onProgress({ status: m.status, pct: m.pct });
        else if (m.type === "ready") { this.ready = true; this.loadInfo = { device: m.device, dtype: m.dtype, loadMs: m.loadMs, threads: m.threads, note: m.note }; onProgress({ status: "Voice ready", pct: 100 }); resolve(); }
        else if (m.type === "audio") {
          const p = this.pending.get(m.id);
          if (p) { this.pending.delete(m.id); this.lastSynthMs = m.ms; this.lastAudioSeconds = m.audio.length / m.sampleRate; p.resolve({ pcm: m.audio, sampleRate: m.sampleRate }); }
        } else if (m.type === "error") {
          if (m.id && this.pending.has(m.id)) { this.pending.get(m.id)!.reject(new Error(m.message)); this.pending.delete(m.id); }
          else reject(new Error(m.message));
        }
      };
      this.worker!.onerror = (e) => reject(new Error(e.message || "voice worker failed"));
      const base = new URL(import.meta.env.BASE_URL + "ort/", location.origin).href;
      this.worker!.postMessage({ type: "init", dtype: this.chosenDtype(), device: this.wantedDevice(), wasmBase: base });
      onProgress({ status: "Loading the voice model…", pct: 0 });
    });
    return this.initPromise;
  }
  private initPromise: Promise<void> | null = null;

  synth(text: string, signal?: AbortSignal): Promise<PcmResult> {
    if (!this.worker || !this.ready) return Promise.reject(new Error("Voice is not loaded yet"));
    const id = this.seq++;
    return new Promise<PcmResult>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      signal?.addEventListener("abort", () => { this.pending.delete(id); reject(new DOMException("aborted", "AbortError")); }, { once: true });
      this.worker!.postMessage({ type: "synth", id, text, voice: this.cfg.voice, speed: this.cfg.speed });
    });
  }

  dispose() { this.worker?.terminate(); this.worker = null; this.ready = false; this.initPromise = null; this.loadInfo = null; }
}
