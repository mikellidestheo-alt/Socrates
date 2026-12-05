import { test } from "node:test";
import assert from "node:assert/strict";
import { applyVoiceFx, trackPitch } from "../src/control/tts/voicefx.ts";

/** A vowel-like test signal: a 110 Hz glottal pulse train through two resonances. */
function vowel(sr: number, seconds: number, f0 = 110) {
  const n = Math.round(sr * seconds), x = new Float32Array(n);
  const res = [[700, 0.97], [1200, 0.96]] as const;
  const st = res.map(() => [0, 0]);
  for (let i = 0; i < n; i++) {
    let v = (i % Math.round(sr / f0)) === 0 ? 1 : 0;
    res.forEach(([f, r], k) => {
      const w = (2 * Math.PI * f) / sr, y = v + 2 * r * Math.cos(w) * st[k][0] - r * r * st[k][1];
      st[k][1] = st[k][0]; st[k][0] = y; v = y * (1 - r);
    });
    x[i] = v;
  }
  let pk = 0; for (const v of x) pk = Math.max(pk, Math.abs(v));
  for (let i = 0; i < n; i++) x[i] *= 0.5 / pk;
  return x;
}
const medianF0 = (x: Float32Array, sr: number) => {
  const p = Array.from(trackPitch(x, sr).period).filter(Boolean).sort((a, b) => a - b);
  return sr / p[p.length >> 1];
};

test("voice fx: off returns the input unchanged", () => {
  const x = vowel(24000, 0.5);
  assert.equal(applyVoiceFx(x, 24000, { amount: 0 }), x);
});

test("voice fx: lowers the pitch by the planned amount and keeps the length", () => {
  const sr = 24000, x = vowel(sr, 1.0);
  const f0 = medianF0(x, sr);
  assert.ok(Math.abs(f0 - 110) < 3, `test signal tracked at ${f0}`);
  const y = applyVoiceFx(x, sr, { amount: 1 });
  assert.equal(y.length, x.length);
  const f1 = medianF0(y, sr);
  const want = 110 * Math.pow(2, -2.4 / 12);
  assert.ok(Math.abs(f1 - want) < 3, `got ${f1.toFixed(1)} Hz, want about ${want.toFixed(1)}`);
  let pk = 0; for (const v of y) { assert.ok(Number.isFinite(v)); pk = Math.max(pk, Math.abs(v)); }
  assert.ok(pk <= 0.98);
});
