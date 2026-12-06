export interface PcmResult {
  pcm: Float32Array;
  sampleRate: number;
  /** exact per-character timings in seconds, when the engine provides them */
  charTimes?: { start: number[]; end: number[] };
}

export interface ProgressInfo { status: string; pct?: number }

/** Engines that produce audio samples which the projector window plays. */
export interface PcmProvider {
  kind: "pcm";
  id: "kokoro" | "kokorohosted" | "piper" | "elevenlabs" | "azure" | "phonon";
  label: string;
  ready: boolean;
  /** the engine runs elsewhere (a server): sentences can be requested at the same time instead of one after another */
  parallel?: boolean;
  /** identifies voice settings so cached audio is never reused across voices */
  cacheKey(): string;
  init(onProgress: (p: ProgressInfo) => void): Promise<void>;
  synth(text: string, signal?: AbortSignal): Promise<PcmResult>;
  dispose(): void;
}

/** The browser's built-in voices: audio plays in the control window; the mouth is driven procedurally. */
export interface LiveProvider {
  kind: "live";
  id: "browser";
  parallel?: undefined;
  label: string;
  ready: boolean;
  speak(text: string, h: { onStart(): void; onBoundary(): void; onEnd(): void; onError(): void }): void;
  cancel(): void;
}

export type TtsProvider = PcmProvider | LiveProvider;
