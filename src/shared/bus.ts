import type { Gaze, Mood, Settings } from "./types.ts";

export type StageState = "idle" | "listening" | "thinking" | "speaking";

/** Per-sentence mouth shape track, 100 frames per second. Channels: eh, ah, fv, ee, oo, energy (0..255). */
export interface VisemeTrack {
  fps: number;
  channels: number;
  data: Uint8Array;
}

export type ToStage =
  | { t: "speak"; id: string; pcm: Float32Array; sampleRate: number; track: VisemeTrack | null; text: string; mood: Mood; gaze: Gaze }
  | { t: "state"; state: StageState; mood?: Mood; gaze?: Gaze }
  | { t: "look"; mood: Mood; gaze: Gaze }
  | { t: "kill" }
  | { t: "subtitles"; on: boolean }
  | { t: "subtitle"; text: string }
  | { t: "mouth"; energy: number }
  | { t: "config"; stage: Settings["stage"]; mirrorGaze: boolean; audio: boolean }
  | { t: "hello" };

export type FromStage =
  | { t: "ready"; audio: boolean; fps: number; scale: number }
  | { t: "start"; id: string }
  | { t: "end"; id: string }
  | { t: "idle" };

export type BusMessage = (ToStage | FromStage) & { __from?: string };

const NAME = "socrates-trial-v1";

/** Thin typed wrapper over BroadcastChannel. */
export class Bus {
  private ch: BroadcastChannel | null;
  private handlers = new Set<(m: ToStage | FromStage) => void>();
  constructor() {
    this.ch = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(NAME) : null;
    if (this.ch) this.ch.onmessage = (e) => this.handlers.forEach((h) => h(e.data as ToStage | FromStage));
  }
  send(m: ToStage | FromStage) {
    this.ch?.postMessage(m);
  }
  on(h: (m: ToStage | FromStage) => void): () => void {
    this.handlers.add(h);
    return () => this.handlers.delete(h);
  }
  close() {
    this.ch?.close();
  }
}
