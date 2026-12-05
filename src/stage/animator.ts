import type { Frame } from "./renderer.ts";
import type { Manifest } from "./assets.ts";
import type { StageState } from "../shared/bus.ts";
import type { Gaze, Mood } from "../shared/types.ts";

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Exponential approach with separate attack/release time constants (seconds). */
const approach = (cur: number, target: number, dt: number, attack: number, release: number) => {
  const tau = target > cur ? attack : release;
  return cur + (target - cur) * (1 - Math.exp(-dt / Math.max(tau, 1e-3)));
};
/** Cheap smooth noise in about [-1, 1]. */
const noise = (t: number, seed: number) =>
  0.5 * Math.sin(t * 1.31 + seed) + 0.3 * Math.sin(t * 2.17 + seed * 2.3 + 1.7) + 0.2 * Math.sin(t * 0.73 + seed * 0.7 + 4.1);

const GAZE_POSE: Record<Gaze, { yaw: number; pitch: number }> = {
  prosecutor: { yaw: -0.62, pitch: 0.0 },
  jury: { yaw: 0.0, pitch: 0.05 },
  presiding: { yaw: 0.62, pitch: 0.0 },
  down: { yaw: 0.0, pitch: -0.5 },
};

/** Resting upper-face expression per mood (layer -> weight). */
const MOOD_REST: Record<Mood, Record<string, number>> = {
  neutral: {},
  wry: { wry_up: 0.85, mouth_wry: 0.8 },
  stern: { stern_up: 0.9 },
  amused: { mouth_wry: 0.9, brows_raised: 0.18, wry_up: 0.4 },
  earnest: { brows_raised: 0.26 },
  surprised: { brows_raised: 0.95 },
};
/** While speaking: extra mouth character blended in on top of the visemes. */
const MOOD_SPEAK: Record<Mood, Record<string, number>> = {
  neutral: {},
  wry: { mouth_wry: 0.22 },
  stern: { mouth_stern: 0.28 },
  amused: { mouth_smile: 0.34 },
  earnest: { mouth_stern: 0.14 },
  surprised: {},
};
const VISEME_LAYERS = ["mouth_eh", "mouth_ah", "mouth_fv", "mouth_ee", "mouth_oo"];

export interface AnimInput {
  state: StageState;
  mood: Mood;
  gaze: Gaze;
  /** raw viseme channels eh, ah, fv, ee, oo (0..1) from the active utterance, or null */
  visemes: Float32Array | null;
  /** speech energy 0..1; 0.5 with visemes==null means "speaking but no track" */
  energy: number;
  speaking: boolean;
  /** procedural mouth drive 0..1 (browser voices), -1 for none */
  external: number;
  mirrorGaze: boolean;
  dust: boolean;
  lampFlicker: number;
}

interface Dust { x: number; y: number; vy: number; ph: number; size: number; a: number; }

export class Animator {
  private idx = new Map<string, number>();
  private names: string[] = [];
  private w: Float32Array;
  private rest: Float32Array;
  private n: number;
  private t = 0;
  private yaw = 0; private pitch = 0; private yawV = 0; private pitchV = 0;
  private blinkAt = 3; private blinkStart = -1; private blinkDur = 0.2; private doubleBlink = false;
  private prevEnergy = 0; private quiet = 0; private pulse = 0; private nod = 0;
  private activity = 0;
  private dustP: Dust[] = [];
  private dustBuf = new Float32Array(32 * 4);
  private rng = mulberry32(0x50c4a7e5);
  private extSmooth = 0;
  private extPhase = 0;
  frame: Frame;

  constructor(manifest: Manifest) {
    manifest.layers.forEach((l, i) => { this.idx.set(l.name, i); this.names[i] = l.name; });
    this.n = manifest.layers.length;
    this.w = new Float32Array(this.n);
    this.rest = new Float32Array(this.n);
    this.frame = {
      time: 0, weights: new Float32Array(this.n), yaw: 0, pitch: 0, roll: 0, shiftX: 0, shiftY: 0, breath: 1,
      flicker: 1, lampX: 0, dust: this.dustBuf, dustCount: 0,
    };
    for (let i = 0; i < 22; i++) this.dustP.push(this.newDust(true));
    this.scheduleBlink(2.0);
  }

  private newDust(anywhere: boolean): Dust {
    const r = this.rng;
    return { x: 0.25 + r() * 0.5, y: anywhere ? r() : 1.02, vy: 0.004 + r() * 0.007, ph: r() * 6.28, size: 1.6 + r() * 2.6, a: 0.12 + r() * 0.3 };
  }

  private scheduleBlink(from: number, slow = 1) {
    this.blinkAt = from + (3 + this.rng() * 4) * slow;
    this.doubleBlink = this.rng() < 0.15;
  }

  private L(name: string) { return this.idx.get(name) ?? -1; }

  update(dt: number, inp: AnimInput): Frame {
    dt = Math.min(dt, 0.1);
    this.t += dt;
    const t = this.t;
    const w = this.w;
    const target = new Float32Array(this.n);
    const set = (name: string, v: number) => { const i = this.L(name); if (i >= 0) target[i] = clamp(target[i] + v, 0, 1); };

    // ---- speech activity ----
    let vis = inp.visemes;
    let energy = inp.energy;
    if (inp.external >= 0) {
      // browser voice: procedural flapping driven by boundary events
      this.extSmooth = approach(this.extSmooth, inp.external, dt, 0.05, 0.18);
      this.extPhase += dt * (7 + 3 * noise(t, 3));
      const open = this.extSmooth * (0.55 + 0.45 * Math.abs(Math.sin(this.extPhase)));
      vis = new Float32Array([open * 0.3, open * 0.75, 0, open * 0.15, open * 0.25 * (0.5 + 0.5 * Math.sin(this.extPhase * 0.37))]);
      energy = this.extSmooth;
    } else if (inp.speaking && !vis) {
      // speaking without a track: gentle procedural motion
      this.extPhase += dt * (6.5 + 2 * noise(t, 5));
      const open = 0.5 * (0.35 + 0.65 * Math.abs(Math.sin(this.extPhase)));
      vis = new Float32Array([open * 0.3, open * 0.8, 0, open * 0.1, open * 0.2]);
      energy = 0.5;
    }
    let visSum = 0;
    if (vis) for (let i = 0; i < 5; i++) visSum += vis[i];
    this.activity = approach(this.activity, clamp(visSum * 1.6), dt, 0.05, 0.2);

    // ---- mouth visemes ----
    if (vis) for (let i = 0; i < 5; i++) { const li = this.L(VISEME_LAYERS[i]); if (li >= 0) target[li] = vis[i] * 0.94; }

    // ---- mood: resting expression and speaking bias ----
    const speakMix = smooth(0.05, 0.35, this.activity);
    for (const [k, v] of Object.entries(MOOD_REST[inp.mood])) {
      const isMouth = k.startsWith("mouth_");
      set(k, isMouth ? v * (1 - speakMix) : v * (1 - 0.35 * speakMix));
    }
    for (const [k, v] of Object.entries(MOOD_SPEAK[inp.mood])) set(k, v * speakMix);

    // ---- state ----
    if (inp.state === "listening") { set("brows_raised", 0.2); }
    if (inp.state === "thinking") { set("brows_furrowed", 0.32); }

    // ---- emphasis: brow pulse and a small nod on energy onsets ----
    this.quiet = energy < 0.18 ? this.quiet + dt : 0;
    if (energy > 0.62 && this.prevEnergy <= 0.62 && this.quiet > 0.18 && inp.speaking) { this.pulse = 1; this.nod = 1; this.quiet = 0; }
    this.prevEnergy = energy;
    this.pulse = Math.max(0, this.pulse - dt * 2.6);
    this.nod = Math.max(0, this.nod - dt * 3.2);
    set("brows_raised", 0.22 * this.pulse);

    // ---- blinks (eyes bypass smoothing) ----
    const slow = inp.state === "thinking" ? 1.4 : inp.state === "listening" ? 1.15 : 1;
    if (this.blinkStart < 0 && t >= this.blinkAt) { this.blinkStart = t; this.blinkDur = 0.17 + this.rng() * 0.06; }
    let b = 0;
    if (this.blinkStart >= 0) {
      const p = (t - this.blinkStart) / this.blinkDur;
      if (p >= 1) {
        this.blinkStart = -1;
        if (this.doubleBlink) { this.doubleBlink = false; this.blinkAt = t + 0.22 + this.rng() * 0.08; }
        else this.scheduleBlink(t, slow);
      } else b = p < 0.45 ? smooth(0, 0.45, p) : 1 - smooth(0.5, 1, p);
    }
    const closedW = smooth(0.4, 0.75, b);
    const halfW = Math.max(smooth(0.0, 0.45, b) * (1 - closedW), inp.state === "thinking" ? 0.26 : 0);

    // ---- smooth the layer weights ----
    for (let i = 0; i < this.n; i++) {
      const name = this.names[i];
      if (name === "eyes_closed" || name === "eyes_half") continue;
      const isViseme = VISEME_LAYERS.includes(name);
      w[i] = isViseme ? approach(w[i], target[i], dt, 0.032, 0.085) : approach(w[i], target[i], dt, 0.35, 0.45);
    }
    const ih = this.L("eyes_half"), ic = this.L("eyes_closed");
    if (ih >= 0) w[ih] = approach(w[ih], halfW, dt, 0.04, 0.07);
    if (ic >= 0) w[ic] = approach(w[ic], closedW, dt, 0.03, 0.06);

    // mouth layers must sum to <= 1 (convex blend)
    let mouthSum = 0;
    for (const [name, i] of this.idx) if (name.startsWith("mouth_")) mouthSum += w[i];
    const norm = mouthSum > 1 ? 1 / mouthSum : 1;
    const out = this.frame.weights;
    for (const [name, i] of this.idx) out[i] = name.startsWith("mouth_") ? w[i] * norm : w[i];

    // ---- pose: gaze turns with a soft spring, sway, breath ----
    const gp = GAZE_POSE[inp.gaze];
    const flip = inp.mirrorGaze ? -1 : 1;
    const ty = gp.yaw * flip * 0.85;
    const tp = gp.pitch + (inp.state === "thinking" ? -0.35 : 0) + (inp.state === "listening" ? 0.05 : 0) - 0.12 * this.nod;
    const k = 14, c = 2 * Math.sqrt(k) * 0.85;
    this.yawV += (k * (ty - this.yaw) - c * this.yawV) * dt; this.yaw += this.yawV * dt;
    this.pitchV += (k * (tp - this.pitch) - c * this.pitchV) * dt; this.pitch += this.pitchV * dt;

    const breathRate = inp.state === "thinking" ? 5.2 : 4.4;
    const f = this.frame;
    f.time = t;
    f.yaw = clamp(this.yaw + 0.06 * noise(t * 0.5, 1), -0.9, 0.9);
    f.pitch = clamp(this.pitch + 0.05 * noise(t * 0.45, 2), -0.9, 0.9);
    f.roll = (noise(t * 0.35, 4) * 0.0055) + (inp.state === "listening" ? 0.006 : 0);   // radians (~0.3°)
    f.shiftX = noise(t * 0.28, 6) * 2.4 + this.yaw * 5;
    f.shiftY = noise(t * 0.31, 8) * 1.6 + (inp.state === "listening" ? 3 : 0) + 2.2 * this.nod;
    f.breath = 1 + 0.0028 * Math.sin((2 * Math.PI * t) / breathRate) + 0.0007 * Math.sin((2 * Math.PI * t) / 11.3);
    const fl = inp.lampFlicker;
    f.flicker = 1 + fl * (0.5 * Math.sin(t * 7.3 + 0.4) + 0.3 * Math.sin(t * 12.9 + 2.1) + 0.2 * Math.sin(t * 3.3 + 5.0)) * (0.7 + 0.3 * Math.sin(t * 0.9));
    f.lampX = noise(t * 0.6, 9);

    // ---- dust ----
    let nd = 0;
    if (inp.dust) {
      for (const d of this.dustP) {
        d.y -= d.vy * dt;
        d.x += Math.sin(t * 0.25 + d.ph) * 0.0006;
        if (d.y < -0.03) Object.assign(d, this.newDust(false));
        const tw = 0.5 + 0.5 * Math.sin(t * 0.7 + d.ph);
        const fade = smooth(0.0, 0.1, d.y) * smooth(1.0, 0.85, d.y);
        this.dustBuf[nd * 4] = d.x; this.dustBuf[nd * 4 + 1] = d.y; this.dustBuf[nd * 4 + 2] = d.size; this.dustBuf[nd * 4 + 3] = d.a * tw * fade;
        nd++;
      }
    }
    f.dustCount = nd;
    return f;
  }
}

function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
