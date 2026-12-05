/**
 * "Deeper, older voice" (DECISIONS.md D53): post-processing of synthesised speech.
 *
 *  - pitch lowered by TD-PSOLA (pitch-synchronous overlap-add). The waveform of each pitch period
 *    is kept, only the spacing between periods grows, so the vocal-tract resonances (formants) stay
 *    where they were: the voice sounds like a deeper man, not a slowed-down recording.
 *    Duration is unchanged, so subtitles and word timings still fit.
 *  - warmth: a gentle low-shelf boost and a softened top (RBJ biquads).
 *  - an optional faint tremor (slow pitch wobble), which suggests age.
 *
 * Amount 0 returns the input unchanged.
 */

export interface VoiceFxOptions {
  /** 0 = off, 1 = strong */
  amount: number;
  /** 0..1 extra unsteadiness of pitch; 0 by default */
  tremor?: number;
}

/** What each strength does; exported for the tests and the Settings text. */
export function fxParams(amount: number, tremor = 0) {
  const a = Math.min(1, Math.max(0, amount));
  return {
    semitones: -2.4 * a,             // strong = about two and a half semitones lower
    lowShelfDb: 3.5 * a,             // fuller chest
    highShelfDb: -4.5 * a,           // softer, less crisp top
    tremorCents: 18 * Math.min(1, Math.max(0, tremor)),
  };
}

export function applyVoiceFx(pcm: Float32Array, sr: number, opts: VoiceFxOptions): Float32Array {
  const p = fxParams(opts.amount, opts.tremor ?? 0);
  if (p.semitones === 0 && p.tremorCents === 0) return pcm;
  let out = psola(pcm, sr, Math.pow(2, p.semitones / 12), p.tremorCents);
  out = shelf(out, sr, 220, p.lowShelfDb, "low");
  out = shelf(out, sr, 3800, p.highShelfDb, "high");
  // keep the original loudness peak, never clip
  let pin = 0, pout = 0;
  for (let i = 0; i < pcm.length; i++) pin = Math.max(pin, Math.abs(pcm[i]));
  for (let i = 0; i < out.length; i++) pout = Math.max(pout, Math.abs(out[i]));
  if (pout > 1e-6) { const g = Math.min(pin / pout, 0.98 / pout); for (let i = 0; i < out.length; i++) out[i] *= g; }
  return out;
}

// ───────────── pitch tracking (normalised autocorrelation, YIN-style) ─────────────

interface Track { hop: number; period: Float32Array /* samples; 0 = unvoiced */ }

export function trackPitch(x0: Float32Array, sr0: number): Track {
  // Track on a copy decimated to about 8 kHz (voice pitch is far below that): ~9x less work.
  const q = Math.max(1, Math.floor(sr0 / 8000));
  let x = x0, sr = sr0;
  if (q > 1) {
    const m = Math.floor(x0.length / q);
    x = new Float32Array(m); sr = sr0 / q;
    for (let i = 0; i < m; i++) { let a = 0; for (let j = 0; j < q; j++) a += x0[i * q + j]; x[i] = a / q; }
  }
  const t = trackAt(x, sr);
  if (q === 1) return t;
  for (let i = 0; i < t.period.length; i++) t.period[i] *= q;
  return { hop: t.hop * q, period: t.period };
}

function trackAt(x: Float32Array, sr: number): Track {
  const hop = Math.round(sr * 0.005);
  const win = Math.round(sr * 0.035);
  const minP = Math.floor(sr / 320), maxP = Math.ceil(sr / 65);
  const n = Math.max(1, Math.floor((x.length - win - maxP) / hop) + 1);
  const period = new Float32Array(Math.max(n, 1));
  const d = new Float32Array(maxP + 2);
  for (let f = 0; f < n; f++) {
    const s = f * hop;
    let energy = 0;
    for (let i = 0; i < win; i++) energy += x[s + i] * x[s + i];
    if (energy / win < 1e-6) continue;                       // silence
    // difference function and its cumulative-mean normalisation (YIN)
    let run = 0;
    d[0] = 1;
    for (let tau = 1; tau <= maxP; tau++) {
      let sum = 0;
      for (let i = 0; i < win; i++) { const v = x[s + i] - x[s + i + tau]; sum += v * v; }
      run += sum;
      d[tau] = run > 0 ? (sum * tau) / run : 1;
    }
    let best = -1;
    for (let tau = minP; tau <= maxP; tau++) {
      if (d[tau] < 0.18) { while (tau + 1 <= maxP && d[tau + 1] < d[tau]) tau++; best = tau; break; }
    }
    if (best < 0) continue;                                  // unvoiced
    // parabolic refinement
    const a = d[best - 1], b = d[best], c = d[best + 1] ?? b;
    const den = a - 2 * b + c;
    period[f] = best + (den !== 0 ? (0.5 * (a - c)) / den : 0);
  }
  // fill single-frame dropouts and median-smooth octave slips
  const sm = new Float32Array(period.length);
  for (let f = 0; f < period.length; f++) {
    const w: number[] = [];
    for (let k = -2; k <= 2; k++) { const v = period[f + k]; if (v) w.push(v); }
    sm[f] = period[f] || w.length >= 3 ? (w.sort((p, q) => p - q)[w.length >> 1] ?? 0) : 0;
  }
  return { hop, period: sm };
}

// ───────────── TD-PSOLA ─────────────

function psola(x: Float32Array, sr: number, ratio: number, tremorCents: number): Float32Array {
  const { hop, period } = trackPitch(x, sr);
  const N = x.length;
  const UNV = Math.round(sr * 0.01);                         // pseudo-period for unvoiced stretches
  const periodAt = (t: number) => { const f = Math.min(period.length - 1, Math.max(0, Math.round(t / hop))); return period[f]; };

  // analysis marks: one per pitch period, each placed on the local waveform peak so that
  // successive marks sit at the same point of the cycle
  const marks: number[] = [];
  const voiced: boolean[] = [];
  let t = 0;
  while (t < N) {
    const P = periodAt(t);
    if (P > 0) {
      const lo = Math.max(0, Math.round(t - P * 0.3)), hi = Math.min(N - 1, Math.round(t + P * 0.3));
      let bi = Math.round(t), bv = -Infinity;
      for (let i = lo; i <= hi; i++) if (x[i] > bv) { bv = x[i]; bi = i; }
      if (marks.length && bi <= marks[marks.length - 1]) bi = Math.round(t);
      marks.push(bi); voiced.push(true);
      t = bi + P;
    } else {
      marks.push(Math.round(t)); voiced.push(false);
      t += UNV;
    }
  }
  if (!marks.length) return x;

  const out = new Float32Array(N);
  const wsum = new Float32Array(N);
  // synthesis marks: voiced spacing is the period divided by the ratio (ratio < 1 = lower)
  let ts = marks[0], k = 0, phase = 0;
  while (ts < N) {
    while (k + 1 < marks.length && Math.abs(marks[k + 1] - ts) <= Math.abs(marks[k] - ts)) k++;
    const ta = marks[k];
    const P = voiced[k] ? periodAt(ta) || UNV : UNV;
    const half = Math.max(8, Math.round(P));
    for (let i = -half; i <= half; i++) {
      const si = ta + i, di = Math.round(ts) + i;
      if (si < 0 || si >= N || di < 0 || di >= N) continue;
      const w = 0.5 + 0.5 * Math.cos((Math.PI * i) / half);
      out[di] += x[si] * w;
      wsum[di] += w;
    }
    let step = P;
    if (voiced[k]) {
      phase += P / sr;
      const wobble = tremorCents ? Math.pow(2, (tremorCents / 1200) * Math.sin(2 * Math.PI * 5.2 * phase)) : 1;
      step = P / (ratio * wobble);
    }
    ts += step;
  }
  for (let i = 0; i < N; i++) if (wsum[i] > 1e-3) out[i] /= Math.max(wsum[i], 0.5);
  return out;
}

// ───────────── shelving EQ (RBJ cookbook) ─────────────

function shelf(x: Float32Array, sr: number, f0: number, gainDb: number, kind: "low" | "high"): Float32Array {
  if (Math.abs(gainDb) < 0.05) return x;
  const A = Math.pow(10, gainDb / 40), w0 = (2 * Math.PI * f0) / sr;
  const cs = Math.cos(w0), sn = Math.sin(w0), alpha = (sn / 2) * Math.SQRT2; // S = 1
  const sq = 2 * Math.sqrt(A) * alpha;
  let b0, b1, b2, a0, a1, a2;
  if (kind === "low") {
    b0 = A * ((A + 1) - (A - 1) * cs + sq); b1 = 2 * A * ((A - 1) - (A + 1) * cs); b2 = A * ((A + 1) - (A - 1) * cs - sq);
    a0 = (A + 1) + (A - 1) * cs + sq; a1 = -2 * ((A - 1) + (A + 1) * cs); a2 = (A + 1) + (A - 1) * cs - sq;
  } else {
    b0 = A * ((A + 1) + (A - 1) * cs + sq); b1 = -2 * A * ((A - 1) + (A + 1) * cs); b2 = A * ((A + 1) + (A - 1) * cs - sq);
    a0 = (A + 1) - (A - 1) * cs + sq; a1 = 2 * ((A - 1) - (A + 1) * cs); a2 = (A + 1) - (A - 1) * cs - sq;
  }
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
