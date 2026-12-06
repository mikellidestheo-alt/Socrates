import "./voices.css";
import { KokoroProvider } from "../control/tts/kokoro.ts";
import { PhononProvider } from "../control/tts/phonon.ts";
import { applyVoiceFx } from "../control/tts/voicefx.ts";
import { ensureIsolation } from "../ui/coi.ts";
import { loadSettings, saveSettings } from "../shared/settings.ts";
import { applyPronunciations, loadPronunciations, readPronunciationOverrides, savePronunciationOverrides } from "../shared/pronounce.ts";
import pron from "../../content/pronunciations.json";

void ensureIsolation();
const pmap = () => loadPronunciations((pron as { words: Record<string, string> }).words);
const settings = loadSettings();
const kokoro = new KokoroProvider({ ...settings.voice.kokoro });
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $("status"), bar = document.querySelector<HTMLElement>(".bar")!, fill = $("barFill"), bench = $("bench");
const sample = $<HTMLTextAreaElement>("sample");

// Male voices, British first: these suit an elderly philosopher best. A few more for comparison.
const VOICES: Array<[string, string]> = [
  ["bm_george", "British, warm"], ["bm_fable", "British, storyteller"], ["bm_daniel", "British, clear"], ["bm_lewis", "British, deep"],
  ["am_onyx", "American, deep"], ["am_michael", "American, mature"], ["am_fenrir", "American, strong"], ["am_adam", "American, deep"],
  ["am_echo", "American"], ["am_eric", "American"], ["am_liam", "American"], ["am_puck", "American, lively"],
];

let ctx: AudioContext | null = null;
let current: AudioBufferSourceNode | null = null;

function setStatus(t: string) { status.textContent = t; }
function progress(p: { status: string; pct?: number }) {
  setStatus(p.status + (p.pct !== undefined ? ` ${Math.round(p.pct)}%` : ""));
  bar.hidden = false; fill.style.width = `${p.pct ?? 5}%`;
}

async function load(dtype?: "q8" | "q4") {
  if (dtype) { localStorage.setItem("socrates.kokoro.dtype", dtype); kokoro.setConfig({ dtype }); }
  $<HTMLButtonElement>("loadBtn").disabled = true;
  try {
    await kokoro.init(progress);
    const li = kokoro.loadInfo!;
    setStatus(`Voice ready (${li.dtype}, ${li.device}, ${li.threads} thread${li.threads === 1 ? "" : "s"}), loaded in ${(li.loadMs / 1000).toFixed(1)} s.`);
    $<HTMLButtonElement>("benchBtn").disabled = false;
    document.querySelectorAll<HTMLButtonElement>("#grid button.play").forEach((b) => (b.disabled = false));
    $<HTMLButtonElement>("georgeBtn").disabled = false;
  } catch (e) {
    setStatus("Could not load the voice: " + (e as Error).message);
    $<HTMLButtonElement>("loadBtn").disabled = false;
  }
}

async function play(voice: string, speed: number, btn: HTMLButtonElement) {
  kokoro.setConfig({ voice, speed });
  const text = applyPronunciations(sample.value, pmap());
  btn.disabled = true; const old = btn.textContent; btn.textContent = "…";
  try {
    const r = await kokoro.synth(text);
    const dur = r.pcm.length / r.sampleRate;
    ctx ??= new AudioContext();
    await ctx.resume();
    current?.stop();
    const buf = ctx.createBuffer(1, r.pcm.length, r.sampleRate);
    buf.copyToChannel(r.pcm as Float32Array<ArrayBuffer>, 0);
    current = ctx.createBufferSource(); current.buffer = buf; current.connect(ctx.destination); current.start();
    setStatus(`${voice} at ${speed}: ${dur.toFixed(1)} s of speech made in ${(kokoro.lastSynthMs / 1000).toFixed(1)} s (${(dur / (kokoro.lastSynthMs / 1000)).toFixed(2)}× real time).`);
  } catch (e) { setStatus("Error: " + (e as Error).message); }
  btn.disabled = false; btn.textContent = old;
}

function pick(voice: string, speed: number) {
  const s = loadSettings();
  s.voice.provider = "kokoro"; s.voice.kokoro.voice = voice; s.voice.kokoro.speed = speed;
  saveSettings(s);
  $("chosen").textContent = `Saved for this browser: ${voice} at speed ${speed}. To make it the default for everyone, put "voice": "${voice}" and "speed": ${speed} in content/settings.json.`;
  document.querySelectorAll("#grid tr").forEach((r) => r.classList.toggle("picked", (r as HTMLElement).dataset.voice === voice));
}

const tbody = document.querySelector("#grid tbody")!;
for (const [name, note] of VOICES) {
  const tr = document.createElement("tr"); tr.dataset.voice = name;
  tr.innerHTML = `<td class="name">${name}<small>${note}</small></td>`;
  for (const sp of [0.85, 0.9, 1.0]) {
    const td = document.createElement("td");
    const b = document.createElement("button"); b.className = "btn small play"; b.textContent = "▶ Play"; b.disabled = true;
    b.addEventListener("click", () => play(name, sp, b));
    td.append(b); tr.append(td);
  }
  const td = document.createElement("td");
  const use = document.createElement("button"); use.className = "btn small"; use.textContent = "Use this";
  use.addEventListener("click", () => pick(name, settings.voice.kokoro.speed || 0.9));
  td.append(use); tr.append(td); tbody.append(tr);
}

$("loadBtn").addEventListener("click", () => {
  const sel = ($("dtype") as HTMLSelectElement).value;
  void load(sel === "auto" ? undefined : (sel as "q8" | "q4"));
});

$("benchBtn").addEventListener("click", async () => {
  // Measures real-time factor for q8 and q4 by loading each in turn.
  bench.hidden = false; bench.textContent = "Running… (this downloads the second model the first time)\n";
  const text = "Men of Athens, I am told that I speak too much of questions. Yet what is a life without them?";
  const results: Record<string, number> = {};
  for (const d of ["q8", "q4"] as const) {
    const k = new KokoroProvider({ ...settings.voice.kokoro, dtype: d });
    try {
      await k.init(progress);
      await k.synth("Warm up."); // first run compiles kernels
      const t: number[] = [];
      for (let i = 0; i < 2; i++) { await k.synth(text); t.push(k.lastSynthMs / 1000 / k.lastAudioSeconds); }
      results[d] = Math.min(...t);
      bench.textContent += `${d}: loaded in ${(k.loadInfo!.loadMs / 1000).toFixed(1)} s, speech takes ${results[d].toFixed(2)}× its own length to make (below 1.0 is faster than real time).\n`;
    } catch (e) { bench.textContent += `${d}: failed (${(e as Error).message})\n`; }
    k.dispose();
  }
  const best = results.q4 !== undefined && (results.q8 === undefined || results.q8 > 0.9) ? "q4" : "q8";
  localStorage.setItem("socrates.kokoro.dtype", best);
  localStorage.setItem("socrates.kokoro.bench", JSON.stringify({ ...results, chosen: best, at: new Date().toISOString() }));
  bench.textContent += `\nRecommendation saved for "Automatic": ${best}.`;
  setStatus("Speed test finished.");
});

// ───────── Phonon ─────────
// Ordered by closeness to Kokoro's bm_george (pitch, pitch range and tone colour, measured on the same sentences; DECISIONS D36).
const PHONON_VOICES: Array<[string, string]> = [
  ["Hugh", "British · closest to George: soft, sincere"], ["Spencer", "British · close: lower, slow and patient"], ["Teddy", "British · similar tone, a little higher"],
  ["Toby", "British · bright, quick"], ["Alfie", "British · punchy, lively"], ["Edwin", "British · firm, tidy"],
  ["Trevor", "American · resonant, low"], ["Miles", "American · resonant, wide range"], ["Preston", "American · deepest"],
  ["Master Aldric", "British character · a wise old man of about eighty: rich, warm, deliberate, with weighted pauses. May sound theatrical"],
];
const phonon = new PhononProvider({ ...settings.voice.phonon });
const olderSel = $<HTMLSelectElement>("phOlder"), tremorBox = $<HTMLInputElement>("phTremor");
olderSel.value = String([0, 0.35, 0.65, 1].reduce((a, b) => (Math.abs(b - (settings.voice.older ?? 0)) < Math.abs(a - (settings.voice.older ?? 0)) ? b : a)));
tremorBox.checked = (settings.voice.tremor ?? 0) > 0;
const olderFx = () => ({ amount: Number(olderSel.value) || 0, tremor: tremorBox.checked ? 0.5 : 0 });
const phStatus = $("phStatus");
async function phPlay(voice: string, speed: number, btn: HTMLButtonElement) {
  phonon.setConfig({ ...settings.voice.phonon, voice, speed });
  const text = applyPronunciations(sample.value, pmap());
  btn.disabled = true; const old = btn.textContent; btn.textContent = "…";
  try {
    const r = await phonon.synth(text);
    playPcm(applyVoiceFx(r.pcm, r.sampleRate, olderFx()), r.sampleRate);
    phStatus.textContent = `${voice} at ${speed}: ${phonon.lastAudioSeconds.toFixed(1)} s of speech made in ${(phonon.lastSynthMs / 1000).toFixed(1)} s (${(phonon.lastAudioSeconds / (phonon.lastSynthMs / 1000)).toFixed(1)}× real time).`;
  } catch (e) { phStatus.textContent = "Error: " + (e as Error).message; }
  btn.disabled = false; btn.textContent = old;
}
function playPcm(pcm: Float32Array, sr: number) {
  ctx ??= new AudioContext(); void ctx.resume();
  current?.stop();
  const buf = ctx.createBuffer(1, pcm.length, sr);
  buf.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0);
  current = ctx.createBufferSource(); current.buffer = buf; current.connect(ctx.destination); current.start();
}
function phPick(voice: string, speed: number) {
  const s = loadSettings();
  s.voice.provider = "phonon"; s.voice.phonon.voice = voice; s.voice.phonon.speed = speed;
  const fx = olderFx(); s.voice.older = fx.amount; s.voice.tremor = fx.tremor;
  saveSettings(s);
  $("phChosen").textContent = `Saved for this browser: Phonon ${voice} at speed ${speed}. Press “Prepare Socrates” in the control panel to record the set speeches in this voice.`;
  document.querySelectorAll("#phGrid tr").forEach((r) => r.classList.toggle("picked", (r as HTMLElement).dataset.voice === voice));
}
const phBody = document.querySelector("#phGrid tbody")!;
for (const [name, note] of PHONON_VOICES) {
  const tr = document.createElement("tr"); tr.dataset.voice = name;
  if (settings.voice.provider === "phonon" && settings.voice.phonon.voice === name) tr.classList.add("picked");
  tr.innerHTML = `<td class="name">${name}<small>${note}</small></td>`;
  for (const sp of [0.85, 0.9, 1.0]) {
    const td = document.createElement("td");
    const b = document.createElement("button"); b.className = "btn small play ph"; b.textContent = "▶ Play"; b.disabled = true;
    b.addEventListener("click", () => phPlay(name, sp, b));
    td.append(b); tr.append(td);
  }
  const td = document.createElement("td");
  const use = document.createElement("button"); use.className = "btn small"; use.textContent = "Use this";
  td.append(use); tr.append(td); phBody.append(tr);
  let lastSpeed = settings.voice.phonon.speed || 0.9;
  tr.querySelectorAll<HTMLButtonElement>("button.ph").forEach((b, i) => b.addEventListener("click", () => (lastSpeed = [0.85, 0.9, 1.0][i])));
  use.addEventListener("click", () => phPick(name, lastSpeed));
}
$("phLoad").addEventListener("click", async () => {
  const b = $<HTMLButtonElement>("phLoad"); b.disabled = true;
  try {
    await phonon.init((p) => (phStatus.textContent = p.status + (p.pct !== undefined ? ` ${Math.round(p.pct)}%` : "")));
    const li = phonon.loadInfo!;
    phStatus.textContent = `Phonon ready (${li.backend}${li.threads ? `, ${li.threads} threads` : ""}), loaded in ${(li.loadMs / 1000).toFixed(1)} s.`;
    document.querySelectorAll<HTMLButtonElement>("button.ph").forEach((x) => (x.disabled = false));
  } catch (e) { phStatus.textContent = "Could not load Phonon: " + (e as Error).message; b.disabled = false; }
});
$("georgeBtn").addEventListener("click", async () => {
  const b = $<HTMLButtonElement>("georgeBtn"); b.disabled = true;
  kokoro.setConfig({ voice: "bm_george", speed: 0.9 });
  try { const r = await kokoro.synth(applyPronunciations(sample.value, pmap())); playPcm(r.pcm, r.sampleRate); }
  catch (e) { phStatus.textContent = "Load the Kokoro model below first. " + (e as Error).message; }
  b.disabled = false;
});

// ───────── Names: hear each word and fix how it is said ─────────
const nameBody = document.querySelector("#nameGrid tbody")!;
const nameStatus = $("nameStatus");
async function sayWord(text: string, btn: HTMLButtonElement) {
  if (!phonon.loadInfo) { nameStatus.textContent = "Press “Load Phonon” above first."; return; }
  phonon.setConfig({ ...settings.voice.phonon });
  btn.disabled = true; const old = btn.textContent; btn.textContent = "…";
  try { const r = await phonon.synth(`Now, ${text}, tell me.`); playPcm(r.pcm, r.sampleRate); nameStatus.textContent = ""; }
  catch (e) { nameStatus.textContent = "Error: " + (e as Error).message; }
  btn.disabled = false; btn.textContent = old;
}
function addNameRow(word: string, spoken: string, edited: boolean) {
  const tr = document.createElement("tr");
  const w = document.createElement("td"); w.className = "name"; w.textContent = word;
  const inp = document.createElement("input"); inp.type = "text"; inp.value = spoken; inp.setAttribute("aria-label", `How to say ${word}`);
  const ti = document.createElement("td"); ti.append(inp);
  const mk = (label: string, fn: (b: HTMLButtonElement) => void) => { const td = document.createElement("td"); const b = document.createElement("button"); b.className = "btn small"; b.textContent = label; b.addEventListener("click", () => fn(b)); td.append(b); return td; };
  tr.append(w, ti,
    mk("▶ As written", (b) => void sayWord(word, b)),
    mk("▶ This spelling", (b) => void sayWord(inp.value || word, b)),
    mk("Save", () => {
      const o = readPronunciationOverrides(); o[word] = inp.value.trim(); savePronunciationOverrides(o);
      tr.classList.add("picked"); nameStatus.textContent = `Saved “${word}” as “${inp.value.trim()}” in this browser. Press “Prepare Socrates” in the control panel to re-record the set speeches.`;
    }));
  if (edited) tr.classList.add("picked");
  nameBody.append(tr);
}
function buildNames() {
  nameBody.innerHTML = "";
  const base = (pron as { words: Record<string, string> }).words, ov = readPronunciationOverrides(), all = pmap();
  for (const k of Object.keys({ ...base, ...ov }).filter((x) => !x.startsWith("_")).sort((a, b) => a.localeCompare(b))) addNameRow(k, all[k] ?? k, k in ov);
}
buildNames();
$("nameAdd").addEventListener("click", () => {
  const w = $<HTMLInputElement>("nameNew").value.trim();
  if (!w) return;
  addNameRow(w, w, false); $<HTMLInputElement>("nameNew").value = "";
});
$("nameReset").addEventListener("click", () => {
  if (!confirm("Forget every spelling you changed in this browser and go back to the standard list?")) return;
  localStorage.removeItem("socrates.pron.v1"); buildNames(); nameStatus.textContent = "Back to the standard list.";
});
