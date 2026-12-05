import "./voices.css";
import { KokoroProvider } from "../control/tts/kokoro.ts";
import { loadSettings, saveSettings } from "../shared/settings.ts";
import { applyPronunciations } from "../shared/pronounce.ts";
import pron from "../../content/pronunciations.json";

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
  } catch (e) {
    setStatus("Could not load the voice: " + (e as Error).message);
    $<HTMLButtonElement>("loadBtn").disabled = false;
  }
}

async function play(voice: string, speed: number, btn: HTMLButtonElement) {
  kokoro.setConfig({ voice, speed });
  const text = applyPronunciations(sample.value, (pron as { words: Record<string, string> }).words);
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
