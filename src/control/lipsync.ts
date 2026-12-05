/**
 * Offline lip-sync analysis for one synthesised sentence.
 *
 *  - energy envelope (10 ms frames) decides how far the mouth opens
 *  - the sentence text decides which vowel shape is shown at each syllable (phoneme-guided)
 *  - m/b/p give brief lip closures; f/v give the labiodental shape
 *  - without text, the spectral centroid is used to pick a vowel shape instead
 *
 * Output is a raw track; the stage applies attack/release smoothing and look-ahead.
 * Channels: eh, ah, fv, ee, oo, energy, lips-closed (0..255), 100 frames per second.
 * Lips-closed marks m/b/p closures, so the stage keeps the lips together there instead of
 * showing its relaxed speaking gap.
 */
import type { VisemeTrack } from "../shared/bus.ts";

export interface LipsyncOptions {
  text?: string;
  /** exact per-character timings in seconds (ElevenLabs alignment); overrides acoustic peak finding */
  charTimes?: { start: number[]; end: number[] };
}

const FPS = 100;
const N_FFT = 512;

// ───────────── FFT ─────────────
const cosT = new Float64Array(N_FFT / 2);
const sinT = new Float64Array(N_FFT / 2);
for (let i = 0; i < N_FFT / 2; i++) { cosT[i] = Math.cos((2 * Math.PI * i) / N_FFT); sinT[i] = -Math.sin((2 * Math.PI * i) / N_FFT); }
const rev = new Uint16Array(N_FFT);
for (let i = 0; i < N_FFT; i++) { let r = 0, x = i; for (let b = 1; b < N_FFT; b <<= 1) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
const hann = new Float64Array(N_FFT);
for (let i = 0; i < N_FFT; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N_FFT - 1));

function fft(re: Float64Array, im: Float64Array) {
  for (let i = 0; i < N_FFT; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= N_FFT; size <<= 1) {
    const half = size >> 1, step = N_FFT / size;
    for (let i = 0; i < N_FFT; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = i + j, b = a + half;
        const tr = re[b] * cosT[k] - im[b] * sinT[k];
        const ti = re[b] * sinT[k] + im[b] * cosT[k];
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
}

// ───────────── text → syllable nuclei ─────────────
type Shape = [number, number, number, number, number]; // eh, ah, fv, ee, oo
interface Nucleus { shape: Shape; fvBefore: boolean; closeBefore: boolean; charIndex: number; charLen: number; weak: boolean }

/** Short words that are spoken quickly and without stress: the mouth barely changes shape on them. */
const WEAK = new Set("a an the to of and or but in on at by for is it as be was are i you he we me my your his her its that this with from do so no not if".split(" "));

const S = (eh: number, ah: number, ee: number, oo: number): Shape => [eh, ah, 0, ee, oo];

function shapeOf(group: string): Shape {
  switch (group) {
    // Rounded lips only where English really rounds them, and never fully: the "oo" image is a strong pucker.
    case "oo": case "ue": case "ew": case "ui": return S(0.1, 0.25, 0, 0.6);
    case "ou": case "ow": return S(0.05, 0.55, 0, 0.35);
    case "u": case "uo": return S(0.35, 0.5, 0, 0.15);
    case "oa": case "oe": return S(0.05, 0.5, 0, 0.4);
    case "o": case "au": case "aw": return S(0.15, 0.7, 0, 0.12);
    case "oi": case "oy": return S(0.2, 0.55, 0.15, 0.1);
    case "a": return S(0.3, 0.7, 0, 0);
    case "ai": case "ay": return S(0.7, 0, 0.3, 0);
    case "ee": case "ea": case "ie": case "ei": case "ey": return S(0.2, 0, 0.8, 0);
    case "i": case "y": return S(0.5, 0, 0.5, 0);
    case "e": return S(0.8, 0, 0.2, 0);
    case "io": case "ia": case "ua": return S(0, 0.5, 0.5, 0);
    default: return S(0.4, 0.6, 0, 0);
  }
}

/** Splits text into vowel-group nuclei with context flags. */
export function nucleiFromText(text: string): Nucleus[] {
  const out: Nucleus[] = [];
  const lower = text.toLowerCase();
  const wordRe = /[a-z']+/g;
  let m: RegExpExecArray | null;
  let prevTail = "";
  while ((m = wordRe.exec(lower))) {
    const word = m[0].replace(/'/g, "");
    const base = m.index;
    const groups: Array<{ g: string; idx: number }> = [];
    const gre = /[aeiou]+|(?<=[bcdfghjklmnpqrstvwxz])y+/g;
    let gm: RegExpExecArray | null;
    while ((gm = gre.exec(word))) groups.push({ g: gm[0], idx: gm.index });
    // silent final e ("make", "these")
    if (groups.length > 1) {
      const lastG = groups[groups.length - 1];
      const atEnd = lastG.idx + lastG.g.length === word.length;
      const silentE = lastG.g === "e" && lastG.idx === word.length - 1 && !/[aeiou]l?$/.test(word.slice(0, -1));
      // "makes", "lived": plural/past endings after a consonant are usually silent
      const silentEs = lastG.g === "e" && lastG.idx === word.length - 2 && word.endsWith("es") && !/(s|x|z|ch|sh|c|g)es$/.test(word);
      const silentEd = lastG.g === "e" && lastG.idx === word.length - 2 && word.endsWith("ed") && !/[td]ed$/.test(word);
      if (atEnd || silentEs || silentEd) { if (silentE || silentEs || silentEd) groups.pop(); }
    }
    if (groups.length === 0) { prevTail += word; continue; }
    groups.forEach((gr, k) => {
      const before = (k === 0 ? prevTail : "") + word.slice(k === 0 ? 0 : groups[k - 1].idx + groups[k - 1].g.length, gr.idx);
      out.push({
        shape: shapeOf(gr.g),
        fvBefore: /[fv]|ph/.test(before),
        closeBefore: /[mbp]/.test(before.slice(-2)) && !/mp?t$/.test(before),
        charIndex: base + gr.idx,
        charLen: gr.g.length,
        weak: WEAK.has(word),
      });
    });
    const last = groups[groups.length - 1];
    prevTail = word.slice(last.idx + last.g.length);
  }
  return out;
}

// ───────────── analysis ─────────────
const smoothstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

interface FrameFeatures { env: Float32Array; centroid: Float32Array; frames: number }

function analyse(pcm: Float32Array, sr: number): FrameFeatures {
  const hop = Math.round(sr / FPS);
  const frames = Math.max(1, Math.ceil(pcm.length / hop));
  const db = new Float32Array(frames);
  const centroid = new Float32Array(frames);
  const re = new Float64Array(N_FFT), im = new Float64Array(N_FFT);
  const binHz = sr / N_FFT;
  const kLo = Math.max(1, Math.floor(200 / binHz)), kHi = Math.min(N_FFT / 2 - 1, Math.ceil(3500 / binHz));
  for (let f = 0; f < frames; f++) {
    const c = f * hop;
    const start = c - N_FFT / 2;
    let sum2 = 0;
    for (let i = 0; i < N_FFT; i++) {
      const v = pcm[start + i] ?? 0;
      re[i] = v * hann[i]; im[i] = 0;
      sum2 += v * v;
    }
    db[f] = 10 * Math.log10(sum2 / N_FFT + 1e-10);
    fft(re, im);
    let num = 0, den = 0;
    for (let k = kLo; k <= kHi; k++) { const p = re[k] * re[k] + im[k] * im[k]; num += k * binHz * p; den += p; }
    centroid[f] = den > 1e-12 ? num / den : 0;
  }
  const sorted = Array.from(db).sort((a, b) => a - b);
  const p95 = sorted[Math.floor(sorted.length * 0.95)];
  const env = new Float32Array(frames);
  for (let f = 0; f < frames; f++) env[f] = Math.min(1, Math.max(0, (db[f] - (p95 - 34)) / 34));
  // 3-tap smoothing
  const sm = new Float32Array(frames);
  for (let f = 0; f < frames; f++) sm[f] = 0.25 * (env[f - 1] ?? env[f]) + 0.5 * env[f] + 0.25 * (env[f + 1] ?? env[f]);
  return { env: sm, centroid, frames };
}

function findPeaks(env: Float32Array): number[] {
  const frames = env.length;
  const w = 6; // 60 ms smoothing
  const s = new Float32Array(frames);
  for (let f = 0; f < frames; f++) { let a = 0, n = 0; for (let k = -w; k <= w; k++) { const v = env[f + k]; if (v !== undefined) { a += v; n++; } } s[f] = a / n; }
  const peaks: number[] = [];
  const rad = 5;
  for (let f = 1; f < frames - 1; f++) {
    if (s[f] < 0.28) continue;
    let isMax = true;
    for (let k = -rad; k <= rad; k++) { const v = s[f + k]; if (v !== undefined && v > s[f]) { isMax = false; break; } }
    if (!isMax) continue;
    const last = peaks[peaks.length - 1];
    if (last !== undefined && f - last < 9) { if (s[f] > s[last]) peaks[peaks.length - 1] = f; continue; }
    peaks.push(f);
  }
  return peaks;
}

function centroidShape(c: number): Shape {
  // soft assignment by spectral centroid: low = rounded, mid = open, high = spread
  const oo = 0.4 * (1 - smoothstep(550, 800, c));
  const ee = smoothstep(1500, 2100, c);
  const eh = smoothstep(950, 1300, c) * (1 - ee);
  const ah = Math.max(0, 1 - oo - ee - eh);
  const t = oo + ah + eh + ee || 1;
  return [eh / t, ah / t, 0, ee / t, oo / t];
}

export function computeVisemeTrack(pcm: Float32Array, sampleRate: number, opts: LipsyncOptions = {}): VisemeTrack {
  const { env, centroid, frames } = analyse(pcm, sampleRate);
  const CH = 7;
  const data = new Uint8Array(frames * CH);
  const nuclei = opts.text ? nucleiFromText(opts.text) : [];

  // peak times (frames) and the nucleus assigned to each
  let peaks: number[];
  let assigned: Nucleus[] = [];
  if (opts.charTimes && nuclei.length) {
    const { start, end } = opts.charTimes;
    peaks = []; assigned = [];
    for (const n of nuclei) {
      const a = start[n.charIndex], b = end[Math.min(end.length - 1, n.charIndex + n.charLen - 1)];
      if (a === undefined || b === undefined) continue;
      peaks.push(Math.round(((a + b) / 2) * FPS)); assigned.push(n);
    }
  } else {
    peaks = findPeaks(env);
    if (nuclei.length && peaks.length) {
      assigned = peaks.map((_, j) => nuclei[peaks.length > 1 ? Math.round((j * (nuclei.length - 1)) / (peaks.length - 1)) : 0]);
      // only trust the text when the counts are roughly consistent
      const ratio = nuclei.length / peaks.length;
      if (ratio > 2.6 || ratio < 0.38) assigned = [];
    }
  }

  const sigma = 10; // frames (100 ms): neighbouring vowels blend, as real mouths do
  const closure = new Float32Array(frames).fill(1);
  const fvBump = new Float32Array(frames);
  if (assigned.length === peaks.length && peaks.length > 0) {
    for (let j = 1; j < peaks.length; j++) {
      // trough between peaks j-1 and j
      let tr = peaks[j - 1], lo = Infinity;
      for (let f = peaks[j - 1]; f <= peaks[j]; f++) if (env[f] < lo) { lo = env[f]; tr = f; }
      if (assigned[j].closeBefore) for (let k = -4; k <= 4; k++) if (closure[tr + k] !== undefined) closure[tr + k] = Math.min(closure[tr + k], 0.25 + 0.75 * Math.abs(k) / 4);
      if (assigned[j].fvBefore) for (let k = -6; k <= 6; k++) if (fvBump[tr + k] !== undefined) fvBump[tr + k] = Math.max(fvBump[tr + k], 0.85 * (1 - Math.abs(k) / 7));
    }
  }

  for (let f = 0; f < frames; f++) {
    const o = Math.pow(env[f], 0.9) * 0.88 * closure[f];
    let shape: Shape | null = null;
    if (assigned.length === peaks.length && peaks.length > 0) {
      const acc: Shape = [0, 0, 0, 0, 0];
      let tot = 0;
      for (let j = 0; j < peaks.length; j++) {
        const d = (f - peaks[j]) / sigma;
        if (Math.abs(d) > 3) continue;
        const g = Math.exp(-0.5 * d * d) * (assigned[j].weak ? 0.45 : 1);
        for (let c = 0; c < 5; c++) acc[c] += g * assigned[j].shape[c];
        tot += g;
      }
      // weak words pull towards a relaxed neutral opening rather than their own vowel
      if (tot > 0.02) { const relaxed = S(0.45, 0.55, 0, 0); const k = Math.min(1, tot); shape = acc.map((v, c) => (v / tot) * k + relaxed[c] * (1 - k)) as Shape; }
    }
    if (!shape) shape = centroidShape(centroid[f]);
    const fv = fvBump[f] * Math.min(1, o * 1.4 + 0.15);
    const keep = 1 - fv;
    const base = f * CH;
    data[base + 0] = Math.round(255 * Math.min(1, o * shape[0] * keep));
    data[base + 1] = Math.round(255 * Math.min(1, o * shape[1] * keep));
    data[base + 2] = Math.round(255 * Math.min(1, fv));
    data[base + 3] = Math.round(255 * Math.min(1, o * shape[3] * keep));
    data[base + 4] = Math.round(255 * Math.min(0.42, o * shape[4] * keep));   // never a full pucker
    data[base + 5] = Math.round(255 * env[f]);
    data[base + 6] = Math.round(255 * Math.min(1, Math.max(0, (1 - closure[f]) / 0.75)));
  }
  return { fps: FPS, channels: CH, data };
}
