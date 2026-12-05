import { test } from "node:test";
import assert from "node:assert/strict";
import { computeVisemeTrack, nucleiFromText } from "../src/control/lipsync.ts";

function burst(pcm: Float32Array, sr: number, t0: number, dur: number, f0: number, formant: number) {
  const n = Math.floor(dur * sr), s = Math.floor(t0 * sr);
  for (let i = 0; i < n; i++) {
    const env = Math.sin((Math.PI * i) / n) ** 2;
    let v = 0;
    for (let h = 1; h * f0 < 5000; h++) v += Math.exp(-Math.abs(h * f0 - formant) / 250) * Math.sin((2 * Math.PI * h * f0 * i) / sr) / h;
    pcm[s + i] += 0.3 * env * v;
  }
}

test("nuclei: vowel groups, silent e, bilabials and f/v", () => {
  const n = nucleiFromText("Tell me, who makes fine wine?");
  // tell(e) me(e) who(o) makes(a) fine(i) wine(i)
  assert.equal(n.length, 6);
  assert.ok(n[1].closeBefore, "'m' of 'me' closes the lips");
  assert.ok(!n[2].closeBefore, "'wh' does not");
  assert.ok(n[3].closeBefore, "'m' of 'makes' closes the lips");
  assert.ok(n[4].fvBefore, "f before 'ine'");
});

test("track: mouth opens at energy bursts with text-guided shapes", () => {
  const sr = 24000;
  const pcm = new Float32Array(sr * 1.4);
  burst(pcm, sr, 0.10, 0.25, 140, 500);   // syllable 1
  burst(pcm, sr, 0.55, 0.25, 140, 2200);  // syllable 2
  burst(pcm, sr, 1.00, 0.25, 140, 400);   // syllable 3
  const track = computeVisemeTrack(pcm, sr, { text: "see me too" }); // ee, ee, oo
  assert.equal(track.fps, 100);
  const at = (t: number, ch: number) => track.data[Math.round(t * 100) * track.channels + ch];
  const energyMid = at(0.225, 5);
  const energyGap = at(0.45, 5);
  assert.ok(energyMid > 150, `energy at burst ${energyMid}`);
  assert.ok(energyGap < energyMid * 0.5, `energy in gap ${energyGap}`);
  // third syllable is rounded (oo), second is spread (ee)
  assert.ok(at(1.125, 4) > at(1.125, 3), "oo > ee at syllable 3");
  assert.ok(at(0.675, 3) > at(0.675, 4), "ee > oo at syllable 2");
});

test("track: without text falls back to spectral shape and stays quiet in silence", () => {
  const sr = 24000;
  const pcm = new Float32Array(sr);
  burst(pcm, sr, 0.3, 0.3, 140, 400);
  const t = computeVisemeTrack(pcm, sr);
  const total = (f: number) => [0, 1, 3, 4].reduce((a, c) => a + t.data[f * t.channels + c], 0);
  assert.ok(total(45) > 100);
  assert.ok(total(5) < 20);
  assert.ok(total(95) < 20);
});

test("track: exact character timings are used when supplied", () => {
  const sr = 24000;
  const pcm = new Float32Array(sr);
  burst(pcm, sr, 0.3, 0.3, 140, 500);
  // text "no": 'o' at index 1; give it a time window around 0.45 s
  const start = [0.30, 0.40], end = [0.40, 0.60];
  const t = computeVisemeTrack(pcm, sr, { text: "no", charTimes: { start, end } });
  assert.ok(t.data[50 * t.channels + 4] > 40 || t.data[50 * t.channels + 1] > 40);
});
