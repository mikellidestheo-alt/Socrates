import { loadAssets, type LoadedAssets } from "./assets.ts";
import { StageRenderer } from "./renderer.ts";
import { Animator } from "./animator.ts";
import { Player } from "./player.ts";
import { Subtitles } from "./subtitles.ts";
import type { FromStage, StageState, ToStage } from "../shared/bus.ts";
import type { Gaze, Mood, Settings } from "../shared/types.ts";

export interface StageOptions {
  canvas: HTMLCanvasElement;
  subtitle: HTMLElement | null;
  assetsUrl: string;
  audio: boolean;
  /** cap the frame rate (preview windows) */
  maxFps?: number;
  /** emit messages back to whoever controls this stage */
  emit: (m: FromStage) => void;
  settings: Settings["stage"];
  mirrorGaze: boolean;
}

/** The projector scene: renderer + animator + audio player + subtitles. */
export class Stage {
  private r!: StageRenderer;
  /** which face is running: full (all layers) or original (the bust as it was before the second image set) */
  renderMode: "full" | "original" = "full";
  /** why the better pictures could not start, for the teacher to report */
  renderNotes: string[] = [];
  private framesDrawn = 0; private faceConfirmed = false; private faceCrashed = false;
  private a!: Animator;
  private player: Player;
  private subs: Subtitles | null;
  private opts: StageOptions;
  private assets!: LoadedAssets;
  private state: StageState = "idle";
  private mood: Mood = "neutral";
  private gaze: Gaze = "jury";
  private external = -1;
  private externalTimer: number | undefined;
  private last = performance.now();
  private frameTimes: number[] = [];
  private lastWatch = performance.now();
  private raf = 0;
  private lastHeartbeat = 0;
  private lastDrawn = 0;
  fps = 60;

  constructor(opts: StageOptions) {
    this.opts = opts;
    this.subs = opts.subtitle ? new Subtitles(opts.subtitle) : null;
    this.player = new Player(opts.audio, {
      onStart: (it) => {
        this.state = "speaking";
        this.mood = it.mood; this.gaze = it.gaze;
        this.subs?.show(it.text);
        opts.emit({ t: "start", id: it.id });
      },
      onEnd: (it) => { opts.emit({ t: "end", id: it.id }); },
      onIdle: () => { this.state = "idle"; this.subs?.hide(700); opts.emit({ t: "idle" }); },
    });
  }

  async init() {
    this.assets = await loadAssets(this.opts.assetsUrl);
    // The full face first; if this computer cannot draw it, the original bust exactly as it was
    // before the second image set (same layers, same shader). Failures are noted for the teacher.
    const fail = (what: string, e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`[stage] ${what} failed:`, e);
      this.renderNotes.push(`${what}: ${msg.split("\n")[0].slice(0, 160)}`);
    };
    const full = this.assets;
    try {
      if (/[?&]originalface\b/.test(location.search)) throw new Error("skipped by the address");
      if (/[?&]newface\b/.test(location.search)) faceGuard.reset();
      // If the new face crashed this computer's graphics before, do not risk it again: a crash
      // makes Chrome switch WebGL off for the rest of the session (DECISIONS.md D49).
      if (!faceGuard.mayTry()) throw new Error("it stopped the graphics on this computer before (add ?newface to the address to try again)");
      faceGuard.starting();
      this.r = new StageRenderer(this.opts.canvas, full);
      this.renderMode = "full";
    } catch (e) {
      fail("new face", e);
      this.assets = legacyAssets(full);
      this.r = new StageRenderer(this.opts.canvas, this.assets, true);   // throws on to the caller if even this fails
      this.renderMode = "original";
      faceGuard.notRunning();
    }
    this.a = new Animator(this.assets.manifest);
    this.applyConfig(this.opts.settings, this.opts.mirrorGaze, this.opts.audio);
  }

  get audioReady() { return this.player.audioReady; }
  async unlockAudio() { await this.player.unlock(); }
  get busy() { return this.player.busy; }

  private applyConfig(s: Settings["stage"], mirror: boolean, audio: boolean) {
    this.opts.settings = s; this.opts.mirrorGaze = mirror;
    this.r.opts.vignette = s.vignette;
    this.r.opts.parallax = s.parallax;
    this.player.setAudioEnabled(audio);
    this.opts.audio = audio;
  }

  /** Handle a message from the control panel. */
  apply(m: ToStage) {
    switch (m.t) {
      case "speak":
        this.player.enqueue(m.id, m.pcm, m.sampleRate, m.track, m.text, m.mood, m.gaze);
        break;
      case "state":
        if (m.state !== "speaking") { this.state = m.state; }
        if (m.mood) this.mood = m.mood;
        if (m.gaze) this.gaze = m.gaze;
        break;
      case "look": this.mood = m.mood; this.gaze = m.gaze; break;
      case "kill":
        this.player.kill();
        this.state = "idle";
        this.subs?.hide(0);
        this.external = -1;
        break;
      case "subtitles": if (this.subs) { this.subs.enabled = m.on; if (!m.on) this.subs.hide(0); } break;
      case "subtitle": this.subs?.show(m.text); break;
      case "mouth":
        window.clearTimeout(this.externalTimer);
        this.external = m.energy;
        if (m.energy >= 0) this.externalTimer = window.setTimeout(() => { this.external = -1; }, 900);   // safety: drop if events stop
        if (m.energy >= 0) this.state = "speaking";
        break;
      case "config": this.applyConfig(m.stage, m.mirrorGaze, m.audio); break;
      case "hello": this.heartbeat(true); break;
    }
  }

  start() {
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const minDt = this.opts.maxFps ? 1000 / this.opts.maxFps - 2 : 0;
      if (minDt && now - this.lastDrawn < minDt) return;
      this.lastDrawn = now;
      const dt = (now - this.last) / 1000; this.last = now;
      this.frameTimes.push(now - (this.frameTimes.length ? this.lastFrameAt : now)); this.lastFrameAt = now;
      if (this.frameTimes.length > 150) this.frameTimes.shift();
      this.tick(dt);
      this.watchdog(now);
      if (now - this.lastHeartbeat > 1000) this.heartbeat();
    };
    this.raf = requestAnimationFrame(loop);
  }
  private lastFrameAt = performance.now();

  stop() { cancelAnimationFrame(this.raf); }
  /** preview windows slow themselves down while the projector is showing the real picture */
  setMaxFps(n: number) { this.opts.maxFps = n; }

  private mouth = new Float32Array(6);
  private tick(dt: number) {
    const cv = this.opts.canvas;
    this.r.resize(cv.clientWidth || innerWidth, cv.clientHeight || innerHeight, window.devicePixelRatio || 1);
    const active = this.player.update();
    const energy = this.player.mouthAt(active, this.mouth);
    const speaking = !!active;
    const state: StageState = speaking || this.external >= 0 ? "speaking" : this.state === "speaking" ? "idle" : this.state;
    const withTrack = !!active && !!active.track;
    const s = this.opts.settings;
    const frame = this.a.update(dt, {
      state,
      mood: this.mood,
      gaze: this.gaze,
      visemes: withTrack ? this.mouth : null,
      energy,
      speaking,
      external: this.external,
      mirrorGaze: this.opts.mirrorGaze,
      dust: s.dust,
      lampFlicker: s.lampFlicker,
    });
    this.r.draw(frame);
    if (this.renderMode === "full" && !this.faceCrashed) {
      if (this.r.lost) {
        // the graphics dropped out while drawing the new face: remember, and come back with the original bust
        faceGuard.crashed();
        this.faceCrashed = true;
        setTimeout(() => location.reload(), 300);
      } else if (!this.faceConfirmed && ++this.framesDrawn > 150) { faceGuard.ok(); this.faceConfirmed = true; }
    }
  }

  private watchdog(now: number) {
    if (now - this.lastWatch < 2500 || this.frameTimes.length < 60) return;
    this.lastWatch = now;
    const sorted = [...this.frameTimes].sort((x, y) => x - y);
    const p95 = sorted[Math.floor(sorted.length * 0.95)];
    const median = sorted[Math.floor(sorted.length / 2)];
    this.fps = 1000 / Math.max(median, 1);
    if (this.opts.settings.quality === "auto" && !this.opts.maxFps && p95 > 19 && this.r.scale > 0.65) {
      this.r.scale = Math.max(0.65, this.r.scale - 0.12);
    }
  }

  private heartbeat(force = false) {
    const now = performance.now();
    if (!force && now - this.lastHeartbeat < 1000) return;
    this.lastHeartbeat = now;
    this.opts.emit({ t: "ready", audio: this.player.audioReady, fps: Math.round(this.fps), scale: Math.round(this.r.scale * 100) / 100 });
  }
}

/** The face layers of the first image set (DECISIONS.md D46): the safe fallback. */
const LEGACY_LAYERS = new Set([
  "mouth_eh", "mouth_ah", "mouth_fv", "mouth_ee", "mouth_oo", "mouth_smile", "mouth_stern", "mouth_wry",
  "brows_raised", "brows_furrowed", "eyes_half", "eyes_closed", "stern_up", "wry_up",
]);
function legacyAssets(a: LoadedAssets): LoadedAssets {
  const keep = a.manifest.layers.map((l, i) => (LEGACY_LAYERS.has(l.name) ? i : -1)).filter((i) => i >= 0);
  return {
    ...a,
    manifest: { ...a.manifest, layers: keep.map((i) => a.manifest.layers[i]) },
    layers: keep.map((i) => a.layers[i]),
    flows: keep.map((i) => a.flows[i]),
  };
}

/**
 * Remembers, per browser, whether the new face ran safely. Two starts in a row that never reached
 * 150 drawn frames, or a lost graphics context while drawing it, mark it unsafe on this computer.
 */
const FACE_KEY = "socrates.face.v2";
const faceGuard = {
  read(): string { try { return localStorage.getItem(FACE_KEY) ?? ""; } catch { return ""; } },
  write(v: string) { try { if (v) localStorage.setItem(FACE_KEY, v); else localStorage.removeItem(FACE_KEY); } catch { /* private mode */ } },
  mayTry() { const v = this.read(); return v !== "unsafe" && v !== "trying2"; },
  starting() { const v = this.read(); if (v !== "ok") this.write(v === "trying1" ? "trying2" : "trying1"); },
  ok() { this.write("ok"); },
  crashed() { this.write("unsafe"); },
  notRunning() { const v = this.read(); if (v === "trying2") this.write("unsafe"); },
  reset() { this.write(""); },
};
