import { Bus, type FromStage, type ToStage } from "../shared/bus.ts";
import type { Stage } from "../stage/stage.ts";
import type { Settings } from "../shared/types.ts";

/**
 * Connects the control panel to the projector window (BroadcastChannel) and to its own small preview stage.
 * Whichever stage is audible (the projector once it has been started, else the preview) is the one
 * whose start/end events are trusted.
 */
export class StageLink {
  private bus = new Bus();
  private preview: Stage | null = null;
  private lastBeat = 0;
  private projectorAudio = false;
  private handlers = new Set<(m: FromStage) => void>();
  projectorFps = 0;
  private cfg: { stage: Settings["stage"]; mirrorGaze: boolean } | null = null;
  private lastAudible: "projector" | "preview" = "preview";

  constructor() {
    this.bus.on((m) => {
      const f = m as FromStage;
      if (f.t === "ready") { this.lastBeat = performance.now(); this.projectorAudio = f.audio; this.projectorFps = f.fps; this.refreshAudio(); return; }
      if (this.projectorAlive) this.handlers.forEach((h) => h(f));
    });
    setInterval(() => this.refreshAudio(), 1000);
    this.bus.send({ t: "hello" });
  }

  get projectorAlive() { return performance.now() - this.lastBeat < 3500 && this.projectorAudio; }
  get projectorOpen() { return performance.now() - this.lastBeat < 3500; }

  attachPreview(stage: Stage) { this.preview = stage; this.refreshAudio(); }
  /** Preview events (used when no projector is audible). */
  previewEvent(m: FromStage) { if (!this.projectorAlive && m.t !== "ready") this.handlers.forEach((h) => h(m)); }

  onFrom(h: (m: FromStage) => void) { this.handlers.add(h); }

  configure(stage: Settings["stage"], mirrorGaze: boolean) { this.cfg = { stage, mirrorGaze }; this.pushConfig(); }

  private wasOpen = false;
  private refreshAudio() {
    const audible = this.projectorAlive ? "projector" : "preview";
    const open = this.projectorOpen;
    if (audible !== this.lastAudible || open !== this.wasOpen) { this.lastAudible = audible; this.wasOpen = open; this.pushConfig(); this.onOpenChange(open); }
  }
  /** called when the projector window appears or disappears */
  onOpenChange: (open: boolean) => void = () => {};
  private pushConfig() {
    if (!this.cfg) return;
    const base = { stage: this.cfg.stage, mirrorGaze: this.cfg.mirrorGaze };
    // The preview only plays sound when the projector cannot.
    this.preview?.apply({ t: "config", ...base, audio: !this.projectorAlive });
    this.bus.send({ t: "config", ...base, audio: true });
  }

  send(m: ToStage) {
    this.bus.send(m);
    this.preview?.apply(m);
  }
}
