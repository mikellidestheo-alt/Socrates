# Socrates on Trial — Plan

A live, voice-driven marble Socrates for a classroom trial simulation: about 40
people, a PA microphone, a projector, and one teacher on a control laptop
(Lenovo L14 Gen 1, Linux Mint, Chrome, integrated graphics).

This document covers the architecture, modules, rendering, latency budget and
risks. Decisions and their reasons are logged in `DECISIONS.md`; status is in
`PROGRESS.md`.

---

## 1. Architecture at a glance

```
          ┌──────────────── teacher's laptop (one Chrome, two windows) ────────────────┐
          │                                                                            │
PA mic ──▶│  CONTROL PANEL (control.html)              PROJECTOR VIEW (projector.html) │──▶ projector
          │  ─ push-to-talk + Web Speech (en-GB)        ─ WebGL2 stage (bust + scene)   │
          │  ─ name correction                          ─ AudioContext: plays speech    │──▶ PA speakers
          │  ─ conversation + prompt builder            ─ viseme track ↔ audio clock    │
          │  ─ Claude client (stream, sentence split)   ─ subtitles (one serif line)    │
          │  ─ TTS engine (Kokoro in a Web Worker)      ─ never shows errors            │
          │  ─ queue, Approve/Auto, kill switch                                         │
          │  ─ transcript (autosave, .md export)   ◀── BroadcastChannel "socrates" ──▶ │
          └───────────────────────────┬────────────────────────────────────────────────┘
                                      │ HTTPS (session code header)
                           ┌──────────▼───────────┐          ┌──────────────────┐
                           │ Cloudflare Worker    │─────────▶│ Anthropic API    │
                           │ /chat  (stream)      │          └──────────────────┘
                           │ /tts   (ElevenLabs,  │─────────▶ ElevenLabs (off until enabled)
                           │         off)         │
                           └──────────────────────┘
```

* **Static site** on GitHub Pages (Vite + TypeScript, no framework). Pages:
  `index.html` (launcher), `control.html` (control panel; `?rehearsal=1` for
  typed-only rehearsal), `projector.html`, `voices.html` (voice audition).
* **Two windows, one machine**, synced with `BroadcastChannel`. The control
  panel owns all state. The projector is a dumb, robust renderer + audio player.
  If no projector window is open, the control panel's own preview stage plays
  the audio instead (projector sends a heartbeat; whoever "owns the stage"
  plays).
* **Audio plays in the same window that renders the face**, so lip-sync is
  driven by one `AudioContext` clock. The control window synthesises speech and
  posts PCM + viseme tracks to the stage window (structured clone of
  `Float32Array`).
* **Everything except Claude and ElevenLabs works offline** once warmed up:
  Kokoro model cached by the browser (Cache Storage via transformers.js),
  pre-rendered set speeches and fallback lines in IndexedDB.

## 2. Modules

```
src/
  shared/
    bus.ts            BroadcastChannel protocol (typed messages, heartbeat)
    content.ts        loads content/*.md|json at build time (Vite ?raw imports)
    prompt.ts         builds the system prompt + per-turn directives (also used by evals)
    tags.ts           parses/strips the [[mood:… gaze:…]] reply tag; safeguard/flag detection
    sentences.ts      streaming sentence splitter (handles "Mr.", numbers, ellipses)
    pronounce.ts      respelling map for TTS (subtitles keep real spelling)
    names.ts          fuzzy name correction for speech-recognition output
  control/
    main.ts           control panel UI wiring, keyboard map
    session.ts        transcript model, autosave (localStorage), Markdown export
    orchestrator.ts   one-request-in-flight state machine: listen → think → speak
    approve.ts        Approve mode: editable reply, pre-synthesis, Regenerate/Shorten/Discard
    stt/              SpeechProvider interface: webspeech.ts, whisper.ts (optional, transformers.js)
    llm/              ChatProvider interface: worker.ts (streaming SSE), mock.ts (canned replies)
    tts/              TtsProvider interface: kokoro.ts (+ kokoro.worker.ts), browser.ts (Web Speech
                      fallback), elevenlabs.ts (via Worker /tts), cache.ts (IndexedDB)
    lipsync.ts        audio → viseme track (10 ms frames), phoneme-guided when available
    warmup.ts         "Prepare Socrates": load model, pre-render set pieces & fallbacks, pre-warm cache
  stage/
    main.ts           projector entry: fullscreen gesture, audio unlock, bus listener
    renderer.ts       WebGL2: backdrop pass, bust compositing pass, light/vignette/dust
    animator.ts       idle life (breath, noise sway, blinks, brows), states, gaze, mood blending
    player.ts         AudioContext scheduler, fade-out kill, viseme playback with coarticulation
    subtitles.ts      single-line serif subtitles, sentence-synchronised
  voices/main.ts      audition page
worker/src/index.ts   Cloudflare Worker (/chat, /tts, /health)
tools/                preprocess_assets.py, fetch_sources.py, check_quotes.py, dev proxy
evals/                questions.md, run.ts (generation + rubric grading), results-<date>.md
content/              persona.md, setpieces.md, fallback-lines.md, pronunciations.json,
                      name-corrections.json, settings.json, sources/
```

Providers sit behind small interfaces so that switching speech recognition,
Claude transport or voice is a settings change (`content/settings.json`), not a
code change.

## 3. The avatar: rendering approach

**Engine: plain WebGL2, no PixiJS.** One full-screen pass for the backdrop and
one textured quad (on a subdivided mesh) for the bust. A single fragment shader
does all the region compositing. Reason: the job is one custom shader plus a few
uniforms; PixiJS would add ~400 KB and an abstraction we would fight for
texture arrays and per-layer masks. (Logged in DECISIONS.md.)

### 3.1 Preprocessing (`tools/preprocess_assets.py`, rerunnable)

1. Decode every JPEG **once** into float32 working arrays (`assets/work/`,
   gitignored). No JPEG is re-encoded.
2. **Register** each expression image to `base` with ECC (affine). Measured at
   Checkpoint 1: all 14 expression images align at correlation 0.987–0.999 with
   sub-pixel shifts (largest 0.6 px). The two head-turn images do **not**
   register (0.86 and 0.90) — they are a different pose.
3. **Alpha cut-out** from `base`: distance from the flat charcoal background in
   Lab colour, smoothed, morphological open/close, guided-filter edge
   refinement, then defringe (pull edge RGB towards interior colour to kill the
   JPEG halo). One shared alpha for the whole bust.
4. **Change masks per layer**: |aligned − base| in Lab, Gaussian blur (σ≈2 px)
   to suppress JPEG block noise, hysteresis threshold, open/close, keep
   components inside the face region, dilate, then feather (σ≈8–14 px). Each
   layer gets its own soft mask, stored in that layer's alpha channel.
   Region priors (mouth/jaw/beard, eyes, brows/forehead) constrain each mask so
   that, for example, `mouth_ee`'s cheek change does not leak into the eyes.
5. **Colour matching**: per-layer gain/offset in the mask's feather ring so that
   patches meet the base without a visible tone step.
6. **Optical-flow fields** (DIS flow, base → each mouth/eye layer) for
   morph-blending (§3.3). Stored as 2-channel half-float data in a small PNG pair.
7. **Export**: `public/assets/` — base bust as WebP (RGBA, lossless alpha),
   face-crop layers packed into one atlas (WebP, quality ~90), masks in alpha,
   flow atlas, backdrop cropped to 16:9 and pre-blurred. Native resolution
   (1024 px source) — no upscaling, the GPU scales. Originals never deployed.

### 3.2 Compositing (fragment shader)

```
colour = base
for each active expression layer (mood):    colour = mix(colour, layer, w·mask)
brows layer (raised / furrowed):            colour = mix(colour, layer, w·mask)
eyes layer (half / closed):                 colour = mix(colour, layer, w·mask)
mouth: convex blend of visemes, morph-warped (see 3.3), over mouth mask
then: alpha cut-out, key light, rim, flicker, vignette
```

Weights are continuous floats from the animator, so nothing ever hard-swaps.

### 3.3 Mouth: morph-blend rather than cross-dissolve

A plain cross-fade between "closed" and "ah" shows a ghosted double mouth
mid-transition. Instead the shader warps the base towards each viseme along its
precomputed flow field by the viseme weight, then blends colour. Lips appear to
open rather than fade in. This is the main realism lever; plain cross-fade
remains as a fallback setting.

### 3.4 Life

* Breathing: scale 0.2–0.4 % on a 4–5 s cycle, anchored at the bust base.
* Head sway/tilt: two octaves of smooth value noise, ≤0.6° roll, ≤4 px drift.
* Blinks: Poisson interval 3–7 s, half → closed → half over ~180 ms, 15 %
  double blinks; suppressed while eyes are already half-lowered.
* Emphasis: brow-raise pulses and a small nod on stressed syllables (energy
  peaks in the viseme track).
* States: **listening** (slight lean, brows up a little, gaze to prosecutor),
  **thinking** (brows furrowed, eyes half, slow breath, gaze down), **speaking**
  (mood from the reply tag sets base expression: talk_smile / talk_stern /
  neutral, blended at 40–70 %).
* **Gaze and turns**: the turn images don't register, so turns are a 2.5D
  effect: a synthetic depth map (distance-transform dome of the cut-out,
  nose/brow ridge bumps from luminance) drives a small parallax yaw (≤4°) and
  pitch, plus a lighting shift. Socrates turns slightly towards the prosecutor
  (stage left), jury (front), presiding official (stage right) or down.
* Scene: backdrop cropped 16:9 and blurred; soft contact shadow behind the bust;
  warm oil-lamp key light from upper left with 2–3 % flicker (noise, not
  sine); faint cool rim light; vignette; optional sparse dust motes (≤25
  particles, slow, additive). Restrained by default.

### 3.5 Performance target

60 fps at 1080p on Intel UHD-class graphics. One texture atlas (~1024×2048),
one draw for backdrop, one for the bust, a 64×64 vertex grid; all maths per
fragment is a handful of texture reads. The backdrop is blurred offline. A
frame-time watchdog lowers render scale to 0.85 if the 95th-percentile frame
time goes over 18 ms.

## 4. Speech in and out

### Hearing
Web Speech API (`en-GB`, `continuous`, `interimResults`), running **only while
push-to-talk is held**, and refused while Socrates is speaking (no echo).
Interim text appears live in an editable box. After the final result, fuzzy
name correction (`content/name-corrections.json`, edit distance + phonetic
key). Typed input always available. Optional in-browser Whisper
(transformers.js, `whisper-base.en`) behind the same interface for schools that
prefer audio not to leave the laptop.

### Thinking
Control panel → Worker `/chat` → Claude, streamed. Model from
`content/settings.json` (default `claude-sonnet-5-5`; Haiku 5.5 / Opus 5.5 in
the dropdown).

* **Prompt layout (cache-friendly):** top-level `system` = persona + accuracy
  and safety rules + key passages + the full Jowett *Apology* text, with an
  explicit 1-hour cache breakpoint. It is byte-identical for the whole session.
  Each turn appends `user` (the speaker's words, labelled) and then a
  mid-conversation `system` message carrying the per-turn directives (trial
  phase, role names, reply length, mood override, input type: question /
  statement / commentary / cross-examine). Earlier directives stay in history,
  so the conversation is append-only and the cache keeps hitting. Top-level
  automatic caching covers the growing tail.
* **No extended thinking for live replies.** Sonnet 5.5:
  `thinking: {type: "between_tools"}` (its "off" setting; `disabled` is
  rejected) with `effort: "low"`. Haiku 5.5: `thinking: {type: "disabled"}`,
  effort low. Opus 5.5 cannot turn thinking off: effort low. No temperature.
* **Refusals**: `stop_reason: "refusal"` is handled before any text is used;
  the app plays a holding line and flags the teacher. Sonnet/Opus requests opt
  into server-side fallback (`fallbacks: "default"`).
* **Output format**: reply begins with `[[mood:wry gaze:prosecutor]]`
  (optional `flag:rude`). A real safeguarding concern produces only
  `[[safeguard]]`: nothing is spoken and the control panel raises an alert.
  The tag is parsed before any text reaches the voice.
* **Sentence streaming**: each complete sentence goes to TTS as soon as it
  arrives; the first sentence may be split at a clause boundary to start
  speaking sooner.
* **Reliability**: one request in flight; hard `max_tokens` cap (Worker enforces
  ≤1200); 8 s time-to-first-token timeout → automatic fallback line; network
  failure → fallback lines and a red status light; projector never shows errors.

### Speaking
Pluggable `TtsProvider`:
1. **Kokoro-82M** via `kokoro-js` in a Web Worker (WASM; WebGPU if present).
   Benchmark q8 vs q4 on the target; pick per device at warm-up. British male
   voices auditioned on `/voices.html` at speeds 0.85/0.9/1.0.
2. **Piper** evaluated as a faster alternative if Kokoro's real-time factor on
   the L14 is too slow.
3. **Browser speech** fallback (procedural mouth from `boundary` events).
4. **ElevenLabs** via Worker `/tts` (stream with timestamps), off until a
   secret and a setting are added.

Pronunciation respelling from `content/pronunciations.json` is applied before
synthesis only; subtitles keep the true spelling.

### Lip-sync
For each synthesised sentence: 10 ms frames of RMS energy + band energies
(F1 ≈ 250–900 Hz, F2 ≈ 900–2500 Hz, fricative > 4 kHz) → viseme weights
(rest, eh, ah, oo, ee, fv). When Kokoro's phoneme string is available, phonemes
are aligned to voiced segments to label rounding (oo) and labiodentals (fv),
which acoustics alone detect poorly. Then smoothing (attack ~40 ms, release ~90
ms) and coarticulation (look-ahead 60 ms blend). Played against the
AudioContext clock. ElevenLabs alignment, when used, gives character timings
instead.

## 5. Latency budget (end of question → first audio)

| Step | Target | Notes |
|---|---|---|
| Push-to-talk release → final transcript | 0.3–0.7 s | Chrome finalisation |
| Control → Worker → Anthropic | 0.1 s | |
| Claude time to first token | 0.6–1.2 s | cached prefix, low effort, no thinking |
| First sentence complete | 0.3–0.6 s | first clause can be cut early |
| Kokoro synth of first chunk | 0.5–2.0 s | **the bottleneck** on CPU-only WASM |
| **Total, Auto mode** | **≈ 2–4 s** | covered by the "thinking" animation |
| **Approve mode, after teacher's click** | **< 0.2 s** | audio already synthesised |

Mitigations: short first chunk, Kokoro warm and resident, WebGPU when
available, Piper as plan B, Approve mode (the default) hides synthesis time
entirely. Measured numbers go into the final report.

## 6. Worker (Cloudflare)

`POST /chat`: checks session code (`X-Session-Code` vs `SESSION_CODE` secret),
CORS origin (Pages origin + localhost), model allowlist, caps `max_tokens`,
limits request size, simple per-IP rate limit; streams Claude's reply as a
compact SSE protocol (`text`, `done` with usage and stop reason, `error`).
`POST /tts`: ElevenLabs stream-with-timestamps, disabled unless
`ELEVENLABS_API_KEY` is set. `GET /health`: reports which features are
configured (never secret values). No transcript logging anywhere.

Local development: a Vite dev-server plugin loads the same Worker module and
serves `/api/*` with `ANTHROPIC_API_KEY` from the environment. **Mock mode**
(canned, phase-aware replies in the browser) makes the whole app run with no
key and no Worker — that is also what the public Pages site does until a Worker
URL is configured.

## 7. Evaluation

`evals/questions.md` (≈40 inputs across charges, cross-examination, factual
traps, Critias/Alcibiades, emotional appeals, verdict phases, derails,
inappropriate input, misheard transcript, rambling, empty, statement).
`evals/run.ts` sends each through the real prompt builder and phase settings,
then grades each reply with a separate Claude call (structured JSON) against
the nine-point rubric. A deterministic quote checker (`tools/check_quotes.py`
logic) independently flags any quoted text not found in the sources. Results
in `evals/results-<date>.md`, spend logged, total budget ≤ US$5.

## 8. Risks and mitigations

| Risk | Likelihood | Mitigation |
|---|---|---|
| Kokoro too slow on L14 CPU | Medium | Approve mode default; first-chunk split; q4; Piper; ElevenLabs switch ready |
| Mouth blending looks fake | Medium | morph-blend via flow fields; tight masks; colour matching; restrained weights |
| Images only 1024 px | Low | bust shows at ≈1.1× on 1080p, acceptable; regeneration at 2K is optional (see Checkpoint 1) |
| Head turns don't register | Certain | 2.5D parallax yaw from synthetic depth instead |
| Web Speech mishears names | High | fuzzy name map; editable transcript before sending; typed fallback |
| PA feedback / echo | Medium | recognition only while PTT held, never while speaking; RUN-OF-SHOW echo test |
| School network blocks Worker/Anthropic | Medium | test on the day; mock + fallback lines; phone hotspot plan |
| Socrates says something wrong or unsuitable | Low–Medium | Approve mode; persona rules; safeguard tag; evals; kill switch |
| Prompt cache misses (slow first reply) | Low | "Prepare Socrates" pre-warms the cache with `max_tokens: 0` |
| Worker URL abused | Low | session code, origin check, model allowlist, token caps, rate limit, Anthropic spend limit |
| Chrome audio autoplay blocked on projector | Medium | projector needs one click ("Begin") which unlocks audio and enters fullscreen |
| Projector window closed mid-trial | Low | control preview takes over audio automatically |
