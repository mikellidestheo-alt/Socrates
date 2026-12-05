import type { VisemeTrack } from "../shared/bus.ts";
import type { Gaze, Mood } from "../shared/types.ts";

export interface QueuedItem {
  id: string;
  start: number;
  end: number;
  track: VisemeTrack | null;
  text: string;
  mood: Mood;
  gaze: Gaze;
  started: boolean;
  ended: boolean;
  source: AudioBufferSourceNode | null;
}

export interface PlayerEvents {
  onStart(item: QueuedItem): void;
  onEnd(item: QueuedItem): void;
  onIdle(): void;
}

/** Schedules speech on one AudioContext clock and reports which item and mouth frame is current. */
export class Player {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private items: QueuedItem[] = [];
  private nextStart = 0;
  private wasBusy = false;
  audioEnabled: boolean;
  private virtualZero = performance.now() / 1000;
  private events: PlayerEvents;

  constructor(audioEnabled: boolean, events: PlayerEvents) {
    this.audioEnabled = audioEnabled;
    this.events = events;
  }

  get audioReady() {
    return !!this.ctx && this.ctx.state === "running";
  }

  /** Must be called from a user gesture (the Begin button). */
  async unlock() {
    if (!this.audioEnabled) return;
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: "interactive" });
      this.gain = this.ctx.createGain();
      this.gain.connect(this.ctx.destination);
    }
    if (this.ctx.state !== "running") await this.ctx.resume();
  }

  setAudioEnabled(on: boolean) {
    this.audioEnabled = on;
    if (!on) this.kill(true);
  }

  /** Seconds on the player's clock (audio clock when available, wall clock otherwise). */
  now(): number {
    if (this.audioEnabled && this.ctx) return this.ctx.currentTime;
    return performance.now() / 1000 - this.virtualZero;
  }

  /** Time at which what the listener hears corresponds to now() (compensates output latency). */
  heardTime(): number {
    if (this.audioEnabled && this.ctx) {
      const lat = (this.ctx as AudioContext & { outputLatency?: number }).outputLatency ?? this.ctx.baseLatency ?? 0;
      return this.ctx.currentTime - lat;
    }
    return this.now();
  }

  enqueue(id: string, pcm: Float32Array, sampleRate: number, track: VisemeTrack | null, text: string, mood: Mood, gaze: Gaze) {
    const dur = pcm.length / sampleRate;
    const t0 = this.now();
    const gap = this.items.length ? 0.16 : 0.0;
    const start = Math.max(t0 + 0.08, this.nextStart + gap);
    let source: AudioBufferSourceNode | null = null;
    if (this.audioEnabled && this.ctx && this.gain) {
      const buf = this.ctx.createBuffer(1, pcm.length, sampleRate);
      buf.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0);
      source = this.ctx.createBufferSource();
      source.buffer = buf;
      source.connect(this.gain);
      source.start(start);
    }
    this.nextStart = start + dur;
    this.items.push({ id, start, end: start + dur, track, text, mood, gaze, started: false, ended: false, source });
  }

  /** Fade out quickly and drop everything queued. */
  kill(immediate = false) {
    const fade = immediate ? 0.01 : 0.18;
    const now = this.now();
    if (this.ctx && this.gain && this.audioEnabled) {
      const g = this.gain;
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(g.gain.value, now);
      g.gain.linearRampToValueAtTime(0, now + fade);
      const toStop = this.items.map((i) => i.source);
      window.setTimeout(() => {
        toStop.forEach((s) => { try { s?.stop(); } catch { /* not started */ } });
        if (this.ctx && this.gain) { this.gain.gain.cancelScheduledValues(this.ctx.currentTime); this.gain.gain.setValueAtTime(1, this.ctx.currentTime); }
      }, fade * 1000 + 30);
    }
    for (const it of this.items) if (it.started && !it.ended) { it.ended = true; this.events.onEnd(it); }
    this.items = [];
    this.nextStart = 0;
  }

  /** Call every frame. Fires start/end events; returns the active item or null. */
  update(): QueuedItem | null {
    const t = this.now();
    let active: QueuedItem | null = null;
    for (const it of this.items) {
      if (!it.started && t >= it.start) { it.started = true; this.events.onStart(it); }
      if (it.started && !it.ended && t >= it.end) { it.ended = true; this.events.onEnd(it); }
      if (it.started && !it.ended) active = it;
    }
    this.items = this.items.filter((i) => !i.ended);
    const busy = this.items.length > 0;
    if (this.wasBusy && !busy) { this.nextStart = 0; this.events.onIdle(); }
    this.wasBusy = busy;
    return active;
  }

  get busy() {
    return this.items.length > 0;
  }

  /** Mouth channels (eh, ah, fv, ee, oo, lips-closed) and energy at the heard time; null when silent. */
  mouthAt(item: QueuedItem | null, out: Float32Array): number {
    out.fill(0);
    if (!item || !item.track) return item ? 0.5 : 0;
    const { fps, channels, data } = item.track;
    const look = 0.07; // look-ahead: lips lead the sound slightly and the mouth springs need ~40 ms to arrive
    const pos = (this.heardTime() + look - item.start) * fps;
    const n = Math.floor(data.length / channels);
    if (pos < 0 || pos >= n - 1) return 0;
    const i = Math.floor(pos), f = pos - i;
    for (let c = 0; c < 5; c++) out[c] = ((data[i * channels + c] * (1 - f) + data[(i + 1) * channels + c] * f) / 255);
    if (channels >= 7 && out.length > 5) out[5] = (data[i * channels + 6] * (1 - f) + data[(i + 1) * channels + 6] * f) / 255;
    return (data[i * channels + 5] * (1 - f) + data[(i + 1) * channels + 5] * f) / 255;
  }
}
