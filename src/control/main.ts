import "./control.css";
import "../ui/greek.css";   // light marble theme, after the page styles so it wins
import { ensureIsolation } from "../ui/coi.ts";
import { parseSpeakerChoice } from "../shared/speaker.ts";
import { content } from "../shared/content.ts";
import { loadSettings, saveSettings, resetSettings } from "../shared/settings.ts";
import { MOODS, PHASES, type Mood, type PhaseId, type Settings, type SpeakerKind } from "../shared/types.ts";
import { fillPlaceholders } from "../shared/parse.ts";
import { loadPronunciations } from "../shared/pronounce.ts";
import { Stage } from "../stage/stage.ts";
import { Session, type Turn } from "./session.ts";
import { CourtClock } from "./courtclock.ts";
import { StageLink } from "./stagelink.ts";
import { TtsEngine } from "./tts/index.ts";
import { LlmSelector, getSessionCode, setSessionCode } from "./llm/index.ts";
import { Orchestrator } from "./orchestrator.ts";
import { WebSpeechStt } from "./stt/webspeech.ts";
import { Warmup } from "./warmup.ts";

void ensureIsolation();

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const q = new URLSearchParams(location.search);
const rehearsal = q.has("rehearsal");
const MIRROR_KEY = "socrates.mirror";

let settings: Settings = loadSettings();
const getSettings = () => settings;
const mirror = () => localStorage.getItem(MIRROR_KEY) === "1";

// ───────── core objects ─────────
const link = new StageLink();
const llm = new LlmSelector(getSettings);
const tts = new TtsEngine(settings, loadPronunciations(content.pronunciations), content.pronunciationsAzure, { url: () => llm.url(), code: () => getSessionCode() || "dev" }, content.pronunciationsKokoro);
const session = new Session(() => renderLog());
const orch = new Orchestrator({ settings: getSettings, session, tts, link, llm: () => llm.provider() });
const warm = new Warmup(tts, llm, getSettings);
orch.onChange = () => render();

Object.assign(window, { __warm: warm, __orch: orch, __session: session, __tts: tts, __llm: llm, __link: link });

// ───────── preview stage ─────────
let preview: Stage | null = null;
async function startPreview() {
  try {
    preview = new Stage({
      canvas: $<HTMLCanvasElement>("preview"), subtitle: null, assetsUrl: import.meta.env.BASE_URL + "assets/", audio: true, maxFps: 30,
      emit: (m) => link.previewEvent(m), settings: settings.stage, mirrorGaze: mirror(),
    });
    await preview.init();
    preview.start();
    link.attachPreview(preview);
    link.configure(settings.stage, mirror());
    link.send({ t: "subtitles", on: settings.subtitles });
    (window as unknown as { __preview: Stage }).__preview = preview;
    if (preview.renderMode !== "full") orch.notice("info", `The preview is using the original bust on this computer (${preview.renderNotes.join(" | ")}).`);
  } catch (e) {
    console.error("[preview]", e);
    orch.notice("warn", "The small preview could not start on this computer: " + (e instanceof Error ? e.message : String(e)));
  }
}
const unlockOnce = () => { void preview?.unlockAudio().catch(() => {}); };
window.addEventListener("pointerdown", unlockOnce, { once: true });
window.addEventListener("keydown", unlockOnce, { once: true });
link.onOpenChange = (open) => { if (open) link.send({ t: "subtitles", on: settings.subtitles }); render(); };

// ───────── speech input ─────────
let pttActive = false;
let micPerm: "unknown" | "granted" | "denied" | "prompt" = "unknown";
let micFault = "";
const stt = new WebSpeechStt(settings.speech.lang, {
  onInterim: (t) => { if (pttActive) heard.value = t; },
  onError: (kind, msg) => { micMsg(msg); if (kind === "denied" || kind === "unsupported") { micFault = kind; render(); } },
});
const heard = $<HTMLTextAreaElement>("heard");
const micMsgEl = $("micMsg");
let micMsgTimer = 0;
function micMsg(t: string) { micMsgEl.textContent = t; clearTimeout(micMsgTimer); if (t) micMsgTimer = window.setTimeout(() => (micMsgEl.textContent = ""), 7000); }

async function pttStart() {
  if (rehearsal || pttActive) return;
  const c = orch.canListen();
  if (!c.ok) { micMsg(c.why ?? "Not now."); return; }
  if (!stt.start()) return;
  pttActive = true; heard.value = ""; micMsg("");
  orch.listeningStarted(); render();
}
async function pttEnd() {
  if (!pttActive) return;
  pttActive = false;
  const text = await stt.stop();
  orch.listeningStopped();
  render();
  if (!text.trim()) { micMsg("Nothing was heard. Try again, or type."); return; }
  heard.value = text;
  if ($<HTMLInputElement>("checkHeard").checked) { heard.focus(); micMsg("Check the words, then press Enter."); return; }
  void send(true);
}
async function send(fromSpeech = false) {
  const text = heard.value.trim();
  if (!text) return;
  heard.value = "";
  await orch.submit(text, { fromSpeech });
}

const ptt = $<HTMLButtonElement>("ptt");
ptt.addEventListener("pointerdown", (e) => { e.preventDefault(); ptt.setPointerCapture(e.pointerId); void pttStart(); });
ptt.addEventListener("pointerup", () => void pttEnd());
ptt.addEventListener("pointercancel", () => void pttEnd());
ptt.addEventListener("contextmenu", (e) => e.preventDefault());
$("sendBtn").addEventListener("click", () => void send());
heard.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } });

window.addEventListener("keydown", (e) => {
  const t = e.target as HTMLElement;
  const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
  if (e.key === "Escape" && !$<HTMLDialogElement>("settings").open) { e.preventDefault(); killAll(); return; }
  if (e.code === "Space" && !typing && !e.repeat && !$<HTMLDialogElement>("settings").open) { e.preventDefault(); void pttStart(); }
});
window.addEventListener("keyup", (e) => { if (e.code === "Space" && pttActive) { e.preventDefault(); void pttEnd(); } });
window.addEventListener("blur", () => { if (pttActive) void pttEnd(); });

function killAll() {
  if (pttActive) { stt.abort(); pttActive = false; orch.listeningStopped(); }
  orch.kill();
}
$("killBtn").addEventListener("click", killAll);

// ───────── review panel ─────────
const draftText = $<HTMLTextAreaElement>("draftText");
let draftDirty = false, shownDraft: unknown = null;
draftText.addEventListener("input", () => { draftDirty = true; });
draftText.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); approve(); } });
function approve() { if (orch.state === "review") { orch.approve(draftText.value); } }
$("approveBtn").addEventListener("click", approve);
$("discardBtn").addEventListener("click", () => orch.discard());
$("regenBtn").addEventListener("click", () => void orch.regenerate(false));
$("shortenBtn").addEventListener("click", () => void orch.regenerate(true));
$("alertDismiss").addEventListener("click", () => orch.dismissAlert());

// ───────── situation controls ─────────
const phaseSel = $<HTMLSelectElement>("phase"), speakerSel = $<HTMLSelectElement>("speaker"), moodSel = $<HTMLSelectElement>("mood");
phaseSel.innerHTML = PHASES.map((p) => `<option value="${p.id}">${p.label}</option>`).join("");
moodSel.innerHTML = `<option value="">Let Socrates decide</option>` + MOODS.map((m) => `<option value="${m}">${m[0].toUpperCase() + m.slice(1)}</option>`).join("");
function fillSpeakers() {
  const r = settings.roles;
  const opts: Array<[string, string]> = [
    ...r.prosecutors.map((n, i) => [`p${i}`, `Prosecutor: ${n}`] as [string, string]),
    ["juror", "A member of the jury / class"], ["presiding", `Presiding official (${r.presidingTitle})`], ["other", "Someone else"],
  ];
  speakerSel.innerHTML = opts.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join("");
  speakerSel.value = orch.speaker === "prosecutor" ? `p${orch.prosecutorIndex}` : orch.speaker;
}
phaseSel.value = orch.phase;
$<HTMLSelectElement>("length").value = orch.length;
const clock = new CourtClock({
  root: $("courtclock"),
  getPhase: () => orch.phase,
  setStage: (p) => { orch.setPhase(p); phaseSel.value = p; clock.onStage(p); },
  record: (text) => session.add({ kind: "event", phase: orch.phase, text }),
});
clock.onStage(orch.phase);
phaseSel.addEventListener("change", () => { orch.setPhase(phaseSel.value as PhaseId); clock.onStage(phaseSel.value as PhaseId); });
speakerSel.addEventListener("change", () => {
  const c = parseSpeakerChoice(speakerSel.value);
  orch.speaker = c.speaker;
  if (c.prosecutorIndex !== undefined) orch.prosecutorIndex = c.prosecutorIndex;
  orch.onChange();
});
$<HTMLSelectElement>("inputType").addEventListener("change", (e) => { orch.inputType = (e.target as HTMLSelectElement).value as typeof orch.inputType; });
$<HTMLSelectElement>("length").addEventListener("change", (e) => { orch.length = (e.target as HTMLSelectElement).value as typeof orch.length; });
moodSel.addEventListener("change", () => { orch.moodOverride = moodSel.value as Mood | ""; });
$<HTMLInputElement>("note").addEventListener("input", (e) => { orch.note = (e.target as HTMLInputElement).value; });
$("crossBtn").addEventListener("click", () => void orch.crossExamine());
function setClaude(on: boolean) {
  if (on && !llm.canUseClaude) { orch.notice("warn", "There is no Worker address yet. Open Settings, paste the Worker address and your session code, then press Claude again."); render(); return; }
  const s = structuredClone(settings); s.useClaude = on; applySettings(s);
  orch.notice("info", on ? "Claude is on: Socrates now writes real answers. Check the Claude light is green." : "Practice mode is on: replies are canned, free and need no internet. Press Claude to go live.");
}
$("modePractice").addEventListener("click", () => setClaude(false));
$("modeClaude").addEventListener("click", () => setClaude(true));
$("modeApprove").addEventListener("click", () => { orch.mode = "approve"; render(); });
$("modeAuto").addEventListener("click", () => { orch.mode = "auto"; render(); });
$<HTMLInputElement>("subsToggle").addEventListener("change", (e) => {
  settings.subtitles = (e.target as HTMLInputElement).checked; saveSettings(settings); link.send({ t: "subtitles", on: settings.subtitles });
});

// ───────── set speeches and quick lines ─────────
function buildButtons() {
  const sp = $("setpieces");
  sp.innerHTML = content.setpieces.map((s) => `<button class="btn" data-sp="${esc(s.id)}">${esc(s.label)}</button>`).join("");
  sp.onclick = (e) => { const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-sp]"); if (b) orch.playSetPiece(b.dataset.sp!); };
  const ql = $("quicklines");
  const vars = () => ({ prosecutor: orch.prosecutorName, presiding: settings.roles.presidingTitle });
  ql.innerHTML = content.fallbacks.map((g) => `<div class="qgroup"><h3>${esc(g.label)}</h3><div class="chips">${g.lines.map((l, i) =>
    `<button class="btn small" data-g="${esc(g.id)}" data-i="${i}" title="${esc(fillPlaceholders(l.text, vars()))}">${esc(shorten(fillPlaceholders(l.text, vars()), 34))}</button>`).join("")}</div></div>`).join("");
  ql.onclick = (e) => { const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-g]"); if (b) orch.playFallback(b.dataset.g!, Number(b.dataset.i)); };
}
const shorten = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t);
function esc(s: string) { return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!); }

// ───────── Azure voices to compare ─────────
// Ryan and Andrew are multilingual voices asked to read English with a Greek accent (lang el-GR);
// Nestoras is a Greek voice reading English, so it takes no accent language.
const AZURE_CHOICES: Record<string, { voice: string; lang: string }> = {
  andrew: { voice: "en-US-AndrewMultilingualNeural", lang: "el-GR" },
  ryan: { voice: "en-GB-RyanMultilingualNeural", lang: "el-GR" },
  nestoras: { voice: "el-GR-NestorasNeural", lang: "" },
  // Plain British voices: no accent language, so they read English in their own accent.
  thomas: { voice: "en-GB-ThomasNeural", lang: "" },
  elliot: { voice: "en-GB-ElliotNeural", lang: "" },
  ryanplain: { voice: "en-GB-RyanNeural", lang: "" },
};
const azureChoiceOf = (a: { voice: string }) => Object.entries(AZURE_CHOICES).find(([, c]) => c.voice === a.voice)?.[0] ?? "andrew";

/** Select a value in a drop-down, adding it first if the list does not have it (e.g. a hand-edited voice name). */
function setSelect(id: string, value: string) {
  const el = $<HTMLSelectElement>(id);
  if (value && ![...el.options].some((o) => o.value === value)) el.add(new Option(value, value));
  el.value = value;
}

// ───────── prepare Socrates ─────────
const prepBtn = $<HTMLButtonElement>("prepareBtn");
prepBtn.addEventListener("click", async () => {
  if (warm.running) { warm.cancel(); prepBtn.textContent = "Stopping…"; prepBtn.disabled = true; return; }
  prepBtn.textContent = "Stop preparing";
  const bar = $("prepBar");
  bar.hidden = false;
  let finalText = "", hadAdvice = false;
  const res = await warm.run((s) => {
    finalText = s.text; hadAdvice = !!s.advice;
    ($("prepBar").firstElementChild as HTMLElement).style.width = `${s.pct}%`;
    $("prepText").textContent = s.text;
    $("prepLines").innerHTML = s.lines.map((l) => `<li>✓ ${esc(l)}</li>`).join("")
      + (s.advice === "phonon" ? `<li><button id="switchVoice" class="btn small primary" data-to="phonon">Switch to the fast Phonon voice and prepare again</button></li>` : "")
      + (s.advice === "phonon" && tts.activeId === "kokoro" ? `<li><button id="budgetMode" class="btn small">Keep Kokoro: use Budget mode and prepare again</button></li>` : "")
      + (s.advice === "elevenlabs" ? `<li><button id="switchVoice" class="btn small primary" data-to="elevenlabs">Open Settings to choose ElevenLabs</button></li>` : "");
    render();
  });
  prepBtn.disabled = false; prepBtn.textContent = "Prepare Socrates";
  if (res) setTimeout(() => (bar.hidden = true), 1500);
  if (res && !hadAdvice && finalText === "Socrates is ready.") compactPrep();
  render();
});
/** After a good preparation, fold the card down so the court controls sit higher. */
function compactPrep() {
  $("prepLines").innerHTML = "";
  $("prepText").textContent = "Socrates is ready. Prepare again only after changing the voice, the speed or the names.";
  prepBtn.textContent = "Prepare again";
  prepBtn.classList.remove("primary");
}
$("prepLines").addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("#budgetMode")) { const s = structuredClone(settings); s.performance = "budget"; applySettings(s); prepBtn.click(); return; }
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("#switchVoice"); if (!b) return;
  if (b.dataset.to === "phonon") { const s = structuredClone(settings); s.voice.provider = "phonon"; applySettings(s); prepBtn.click(); }
  else openSettings();
});
$("openProjector").addEventListener("click", () => {
  const w = window.open(new URL("projector.html", location.href).href, "socrates-projector");
  if (!w) orch.notice("warn", "The browser blocked the pop-up. Allow pop-ups for this site, then press the button again.");
});

// ───────── settings dialog ─────────
const dlg = $<HTMLDialogElement>("settings");
const val = (id: string) => $<HTMLInputElement>(id);
function openSettings() {
  const r = settings.roles;
  [0, 1, 2].forEach((i) => (val(`s-p${i}`).value = r.prosecutors[i] ?? ""));
  val("s-presiding").value = r.presidingTitle; val("s-jury").value = r.juryAddress;
  $<HTMLSelectElement>("s-model").innerHTML = settings.modelOptions.map((m) => `<option>${esc(m)}</option>`).join("");
  val("s-model").value = settings.model;
  val("s-code").value = getSessionCode(); val("s-worker").value = settings.workerUrl;
  val("s-perf").value = settings.performance; val("s-voice").value = settings.voice.provider; val("s-speed").value = String(settings.voice.provider === "phonon" ? settings.voice.phonon.speed : settings.voice.kokoro.speed); val("s-phvoice").value = settings.voice.phonon.voice;
  val("s-older").value = String([0, 0.35, 0.65, 1].reduce((a, b) => (Math.abs(b - (settings.voice.older ?? 0)) < Math.abs(a - (settings.voice.older ?? 0)) ? b : a)));
  (document.getElementById("s-tremor") as HTMLInputElement).checked = (settings.voice.tremor ?? 0) > 0;
  setSelect("s-kvoice", settings.voice.kokoro.voice); val("s-kdev").value = settings.voice.kokoro.device ?? "wasm"; val("s-pvoice").value = settings.voice.piper.voiceId; val("s-evoice").value = settings.voice.elevenlabs.voiceId; val("s-azvoice").value = azureChoiceOf(settings.voice.azure);
  val("s-subs").checked = settings.subtitles; val("s-mirror").checked = mirror();
  syncEngine();
  $<HTMLDetailsElement>("sec-claude").open = !getSessionCode();   // open it only when the code is missing
  dlg.showModal();
}
/** Show only the options that belong to the chosen voice engine. */
function syncEngine() {
  const p = val("s-voice").value;
  document.querySelectorAll<HTMLElement>(".eng").forEach((el) => { el.hidden = !(el.dataset.for ?? "").split(" ").includes(p); });
}
$("s-voice").addEventListener("change", syncEngine);
$("settingsBtn").addEventListener("click", openSettings);
$("s-save").addEventListener("click", (e) => {
  e.preventDefault();
  const s = structuredClone(settings);
  s.roles.prosecutors = [0, 1, 2].map((i) => val(`s-p${i}`).value.trim()).filter(Boolean);
  if (!s.roles.prosecutors.length) s.roles.prosecutors = ["the prosecutor"];
  s.roles.presidingTitle = val("s-presiding").value.trim() || "Archon";
  s.roles.juryAddress = val("s-jury").value.trim() || "men of Athens";
  s.model = val("s-model").value;
  s.performance = val("s-perf").value as Settings["performance"];
  s.voice.provider = val("s-voice").value as Settings["voice"]["provider"];
  const speed = Math.min(1.3, Math.max(0.77, Number(val("s-speed").value) || 0.9));
  s.voice.kokoro.speed = speed; s.voice.phonon.speed = speed;   // Azure keeps its own speed (D62)
  s.voice.older = Number(val("s-older").value) || 0;
  s.voice.tremor = (document.getElementById("s-tremor") as HTMLInputElement).checked ? 0.5 : 0;
  s.voice.phonon.voice = val("s-phvoice").value;
  s.voice.kokoro.voice = val("s-kvoice").value.trim() || s.voice.kokoro.voice;
  s.voice.kokoro.device = val("s-kdev").value === "webgpu" ? "webgpu" : "wasm";
  s.voice.elevenlabs.voiceId = val("s-evoice").value.trim();
  Object.assign(s.voice.azure, AZURE_CHOICES[val("s-azvoice").value] ?? AZURE_CHOICES.andrew);
  s.voice.piper.voiceId = val("s-pvoice").value.trim() || s.voice.piper.voiceId;
  s.subtitles = val("s-subs").checked;
  setSessionCode(val("s-code").value);
  localStorage.setItem(MIRROR_KEY, val("s-mirror").checked ? "1" : "0");
  applySettings(s);
  dlg.close();
});
$("s-reset").addEventListener("click", () => {
  if (!confirm("Go back to the site defaults? Your changes in this browser will be forgotten.")) return;
  resetSettings(); localStorage.removeItem(MIRROR_KEY);
  applySettings(loadSettings()); dlg.close();
});
function applySettings(s: Settings) {
  settings = s; saveSettings(s);
  tts.update(s); stt.setLang(s.speech.lang);
  link.configure(s.stage, mirror()); link.send({ t: "subtitles", on: s.subtitles });
  $<HTMLInputElement>("subsToggle").checked = s.subtitles;
  if (orch.prosecutorIndex >= s.roles.prosecutors.length) orch.prosecutorIndex = 0;
  fillSpeakers(); buildButtons();
  void checkClaude(); render();
}

// ───────── exports ─────────
$("exportBtn").addEventListener("click", () => {
  const md = session.toMarkdown({ model: settings.model, mode: orch.mode, voice: tts.active.label });
  const d = new Date();
  const name = `socrates-trial-${d.toISOString().slice(0, 10)}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}.md`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([md], { type: "text/markdown" })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});
$("newBtn").addEventListener("click", () => {
  if (session.turns.length && !confirm("Start a new session? Save the transcript first if you need it. The current conversation will be cleared.")) return;
  orch.kill(); session.clear(); orch.alert = null; render();
});

// ───────── status lights ─────────
let claudeHealth: { s: "ok" | "bad" | "idle"; text: string } = { s: "idle", text: "Claude · not checked" };
async function checkClaude() {
  if (llm.practice) { claudeHealth = { s: "idle", text: "Claude · practice" }; render(); return; }
  const h = await llm.workerProvider.health();
  if (!h) claudeHealth = { s: "bad", text: "Claude · no connection" };
  else if (!h.chat) claudeHealth = { s: "bad", text: "Claude · Worker has no key" };
  else if (!h.sessionCodeValid) claudeHealth = { s: "bad", text: "Claude · wrong code" };
  else claudeHealth = { s: "ok", text: "Claude · ready" };
  render();
}
function setLight(id: string, s: "ok" | "warn" | "bad" | "info" | "", text: string, title = "") {
  const li = $(id); if (s) li.dataset.s = s; else delete li.dataset.s;
  li.querySelector("span")!.textContent = text; li.title = title || text;
}
function lights() {
  if (llm.practice) setLight("lt-claude", "info", "Claude · practice", settings.useClaude ? "Replies are canned. Add the Worker address in Settings to use Claude." : "Practice mode is on. Press Claude at the top to use the real AI.");
  else if (orch.llmHealth === "error") setLight("lt-claude", "bad", "Claude · problem", "The last request failed.");
  else if (orch.llmHealth === "slow") setLight("lt-claude", "warn", "Claude · slow");
  else setLight("lt-claude", claudeHealth.s === "ok" ? "ok" : claudeHealth.s === "bad" ? "bad" : "", claudeHealth.text);

  const a = tts.active;
  if (a.kind === "live") setLight("lt-voice", "ok", "Voice · browser");
  else if (a.ready) {
    const m = orch.metrics[orch.metrics.length - 1];
    const sec = (n: number) => (n / 1000).toFixed(1) + "s";
    const t = (window as unknown as { __ttsTimes?: { ms: number }[] }).__ttsTimes;
    const v = t && t.length ? ` · voice request ${sec(t[t.length - 1].ms)}` : "";
    setLight("lt-voice", "ok", `Voice · ${a.id}` + (m?.firstAudioMs !== undefined ? ` · Claude 1st sentence ${sec(m.firstSentenceMs)} · first sound ${sec(m.firstAudioMs)}${v}` : " ready"));
  }
  else if (warm.running || tts.loading) setLight("lt-voice", "warn", "Voice · loading…");
  else setLight("lt-voice", "warn", "Voice · not loaded", "Press “Prepare Socrates”. It will also load on the first reply, with a delay.");

  if (link.projectorAlive) setLight("lt-stage", "ok", "Projector · on");
  else if (link.projectorOpen) setLight("lt-stage", "warn", "Projector · press Begin", "Click “Begin” on the projector window so it can play sound.");
  else setLight("lt-stage", "", "Projector · not open", "Press “Open projector window”. The small preview here works without it.");

  if (rehearsal) setLight("lt-mic", "", "Mic · not used");
  else if (!stt.supported || micFault === "unsupported") setLight("lt-mic", "bad", "Mic · use Chrome", "This browser has no speech recognition.");
  else if (micPerm === "denied" || micFault === "denied") setLight("lt-mic", "bad", "Mic · blocked", "Allow the microphone in the address bar.");
  else if (micPerm === "granted") setLight("lt-mic", "ok", "Mic · ready");
  else setLight("lt-mic", "warn", "Mic · will ask", "The browser will ask for the microphone the first time.");
}
try {
  void navigator.permissions.query({ name: "microphone" as PermissionName }).then((p) => {
    const upd = () => { micPerm = p.state as typeof micPerm; if (micPerm === "granted") micFault = ""; render(); };
    upd(); p.onchange = upd;
  }).catch(() => {});
} catch { /* not supported */ }

// ───────── rendering ─────────
const STATE_TEXT: Record<string, string> = { idle: "Ready", listening: "Listening…", thinking: "Thinking…", review: "Waiting for you", speaking: "Speaking" };
function render() {
  const st = orch.state;
  $("talkState").textContent = orch.waitingForVoice && st === "speaking" ? "Preparing the voice…" : STATE_TEXT[st] ?? st;
  const ps = $("previewState"); ps.textContent = STATE_TEXT[st] ?? st; ps.dataset.s = st;
  ptt.setAttribute("aria-pressed", String(pttActive));
  $("modePractice").setAttribute("aria-pressed", String(llm.practice));
  $("modeClaude").setAttribute("aria-pressed", String(!llm.practice));
  $("modeApprove").setAttribute("aria-pressed", String(orch.mode === "approve"));
  $("modeAuto").setAttribute("aria-pressed", String(orch.mode === "auto"));
  $("modeAuto").dataset.warn = "true";
  const busy = orch.busy;
  $("sendBtn").toggleAttribute("disabled", busy || st === "review");
  $("crossBtn").toggleAttribute("disabled", busy || st === "review");
  $("crossName").textContent = orch.prosecutorName;
  document.querySelectorAll<HTMLButtonElement>("#setpieces button").forEach((b) => (b.disabled = busy));
  document.querySelectorAll<HTMLButtonElement>("#quicklines button").forEach((b) => (b.disabled = busy && b.dataset.g !== "holding"));

  // alert
  const al = $("alert"); al.hidden = !orch.alert; if (orch.alert) $("alertText").textContent = `“${shorten(orch.alert.text, 160)}”`;

  // review
  const d = orch.draft;
  const showReview = !!d && d.heldForReview;
  $("review").hidden = !showReview;
  if (showReview && d) {
    if (shownDraft !== d) { shownDraft = d; draftDirty = false; draftText.value = ""; }
    if (!draftDirty) draftText.value = d.text;
    $("reviewTitle").textContent = d.streaming ? "Socrates is replying…" : "Check Socrates's reply";
    $("reviewMeta").textContent = `${d.tag.mood} · looks to ${d.tag.gaze}${d.tag.flags.length ? ` · ⚑ ${d.tag.flags.join(", ")}` : ""}`;
    $("presynth").textContent = tts.active.kind === "pcm" && d.presynth.total ? `Voice ready for ${d.presynth.ready} of ${d.presynth.total} sentences` : "";
    $<HTMLButtonElement>("approveBtn").disabled = st !== "review";
    $<HTMLButtonElement>("regenBtn").disabled = d.streaming; $<HTMLButtonElement>("shortenBtn").disabled = d.streaming;
  } else if (!showReview) { shownDraft = null; }

  // notices (recent only)
  const now = Date.now();
  $("notices").innerHTML = orch.notices.filter((n) => now - n.ts < 25000).slice(-3).map((n) => `<li class="${n.level}">${esc(n.text)}</li>`).join("");
  lights();
}

let lastSig = "";
function renderLog() {
  const t = session.turns;
  const last = t[t.length - 1];
  const sig = `${t.length}|${last?.id}|${last?.text.length}|${t.filter((x) => x.discarded).length}`;
  if (sig === lastSig) return;
  lastSig = sig;
  const log = $("log");
  const atTop = log.scrollTop < 60;            // newest turn is shown first (D93)
  const heightBefore = log.scrollHeight;
  const hm = (ts: number) => new Date(ts).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  log.innerHTML = [...t].reverse().map((x: Turn) => {
    const cls = [x.kind, x.discarded ? "discarded" : ""].join(" ");
    if (x.kind === "event") return `<li class="${cls}">${hm(x.ts)} · ${esc(x.text)}</li>`;
    const who = x.kind === "user"
      ? (x.speaker === "prosecutor" ? `Prosecutor ${x.speakerName ?? ""}` : x.speaker === "juror" ? "Jury" : x.speaker === "presiding" ? `Presiding (${x.speakerName ?? ""})` : "Court")
      : x.kind === "setpiece" ? "Socrates · set speech" : x.kind === "quickline" ? "Socrates · quick line" : `Socrates${x.tag ? ` · ${x.tag.mood}` : ""}`;
    const flags = (x.flags ?? []).map((f) => `<span class="flag">${esc(f)}</span>`).join("");
    const heardLine = x.heard && x.heard !== x.text ? `<span class="heard">heard as: ${esc(x.heard)}</span>` : "";
    return `<li class="${cls}"><span class="who">${hm(x.ts)} · ${esc(who.trim())}${x.interrupted ? " · interrupted" : ""}${flags}</span>${esc(x.text)}${heardLine}</li>`;
  }).join("");
  if (atTop) log.scrollTop = 0;
  else log.scrollTop += log.scrollHeight - heightBefore;   // keep reading where you were when new lines arrive above
}

// ───────── start-up ─────────
async function boot() {
  $("rehearsalTag").hidden = !rehearsal;
  if (rehearsal) { ptt.disabled = true; $("heardLabel").textContent = "Type the question for Socrates"; $("micMsg").textContent = "Rehearsal: typed questions only, no microphone."; }
  $<HTMLInputElement>("subsToggle").checked = settings.subtitles;
  fillSpeakers(); buildButtons(); renderLog(); render();
  await llm.detectDevProxy();
  void checkClaude();
  void startPreview();
  if (llm.practice) orch.notice("info", settings.useClaude ? "Practice mode: replies are canned. Add the Worker address in Settings to use Claude." : "Practice mode is on: replies are canned. Press Claude at the top to go live.");
  // If the voice was prepared before, load it quietly now so the first reply is not delayed.
  if (warm.last && tts.active.kind === "pcm") void tts.init(() => {}).then(render).catch(() => {});
  setInterval(() => { render(); preview?.setMaxFps(link.projectorAlive ? 8 : 30); }, 1000);
  if (!rehearsal) heard.focus();
}
void boot();
