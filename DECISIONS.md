# Decisions log

Each decision has a one-line reason. Newest at the bottom of each section.

## Images

**D1. Final image mapping (verified by eye, not by filename order).** Flow did
*not* return the images in prompt order. Each file was inspected at full size
and in close-up mouth/eye contact sheets, and checked for alignment against
`base` (ECC affine; correlation shown).

| Original file (assets/original/) | Mapped name (assets/mapped/) | What it shows | ECC vs base |
|---|---|---|---|
| 499766578_1796462901355181.jpg | base.jpg | front, mouth closed, neutral | — |
| 141504231_1796462908222800.jpg | mouth_eh.jpg | lips parted, teeth just visible | 0.999 |
| 555343030_1796462915186173.jpg | mouth_ah.jpg | mouth wide open | 0.988 |
| 246429364_1796462922647186.jpg | mouth_fv.jpg | lower lip tucked under upper teeth | 0.997 |
| 501287629_1796462928890662.jpg | mouth_ee.jpg | lips spread, cheeks raised | 0.995 |
| 126763103_1796462935462615.jpg | talk_stern.jpg | narrowed eyes, lowered brows, mouth slightly open | 0.996 |
| 430348776_1796462943151571.jpg | eyes_closed.jpg | eyes closed | 0.999 |
| 250208176_1796462947964304.jpg | turn_right.jpg | ~30° head turn, face towards viewer's right | 0.855 ✗ |
| 426741038_1796462953673692.jpg | brows_furrowed.jpg | brows drawn down and together | 0.995 |
| 457394982_1796462958096109.jpg | turn_left.jpg | ~12° head turn, face towards viewer's left | 0.901 ✗ |
| 815977137_1796462962194256.jpg | stern.jpg | deep frown, vertical furrows | 0.997 |
| 599414000_1796462966874859.jpg | eyes_half.jpg | lids half lowered | 0.998 |
| 761082405_1796462970992020.jpg | smile_wry.jpg | closed-mouth smile | 0.997 |
| 434499211_1796462975289180.jpg | mouth_oo.jpg | lips pursed and rounded | 0.994 |
| 526755548_1796462980310160.jpg | talk_smile.jpg | mouth open mid-speech, very slight smile | 0.993 |
| 671722419_1796462984905526.jpg | brows_raised.jpg | brows high, forehead lines, eyes wide | 0.998 |
| 277215905_1796462992666106.jpg | backdrop_court.jpg | colonnade interior, warm light | — |

Reason: the hint list in the brief was explicitly "not a fact"; 9 of 17 differ
from it.

**D2. turn_left / turn_right named from the viewer's point of view** (turn_left
= face points to the viewer's left). Reason: the renderer works in screen
space; it's unambiguous for anyone looking at the projector.

**D3. Head turns are not composited from the turn images.** They are a
different pose (ECC 0.86 / 0.90, ~20 px vertical shift on the large one), so
region blending would tear. Turns are made with a 2.5D parallax warp plus a
lighting shift, as the brief allows. The turn images are kept for reference.

**D4. `brows_furrowed` = the milder frown, `stern` = the deeper one.** Reason:
"thinking" needs a concentrated, not angry, look; "stern" is the mood
expression.

**D5. `talk_smile` is a weak smile.** It is used as the "speaking, amused"
base at partial weight, combined with `smile_wry` when the mood is wry/amused.
Regeneration is optional (see Checkpoint 1 notes in PROGRESS.md).

**D6. Ship at native 1024 px, no upscaling.** Reason: the bust appears at about
1.1× on a 1080p projector, which looks fine; upscaling a JPEG adds no detail
and only enlarges artefacts. The GPU does the final scaling.

**D7. Lossless working copies.** Each JPEG is decoded once to float arrays in
`assets/work/` (gitignored, regenerable); all registration and masking use
those. Only the final export encodes (WebP).

## Sources

**D8. Diogenes Laertius from the C. D. Yonge translation (Gutenberg #57342).**
Reason: it is the public-domain translation on Gutenberg; the Hicks Loeb
translation is not there.

**D9. Key passages are verbatim and machine-checked.** `tools/check_quotes.py`
confirms every quotation in `content/sources/key-passages.md` exists in the
source texts (85/85). Reason: "no fabricated quotes" must be enforceable, not
just requested.

**D10. Follow Plato where Plato and Xenophon disagree** (the divine sign only
ever forbids). Reason: the brief specifies it, and Plato's Apology is the main
source; the persona may acknowledge the difference if pressed.

## Architecture

**D11. Plain WebGL2, not PixiJS.** One custom compositing shader with a texture
atlas and per-layer masks; PixiJS would add weight and an abstraction to work
around.

**D12. Audio plays in the window that draws the face.** One AudioContext
clock drives both sound and visemes, so they cannot drift. The control panel
synthesises and posts PCM to the stage window.

**D13. Client builds the system prompt; the Worker guards the door.** Content
must be editable in GitHub and redeploy with Pages, so prompts are built in the
browser from `content/`. The Worker enforces the session code, origin, model
allowlist, token cap, request-size limit and rate limit. The Anthropic Console
monthly spend limit is the final backstop (in SETUP.md).

**D14. Per-turn directives go in a mid-conversation `system` message**, not in
the top-level system prompt. Reason: the large persona+sources prefix stays
byte-identical for the whole session, so prompt caching keeps hitting; the
conversation stays append-only.

**D15. "No extended thinking" per model.** Sonnet 5.5 rejects
`thinking: disabled`; its off setting is `{type: "between_tools"}` (valid at
effort high or below), used with `effort: "low"`. Haiku 5.5 uses
`{type: "disabled"}` + low. Opus 5.5 can't disable thinking, so it runs at low
effort. No `temperature` (rejected on these models). Phase 2 evals compare
`between_tools` with adaptive-at-low on Sonnet for quality vs time to first
token.

**D16. 1-hour cache TTL on the system prompt.** Trial sessions have pauses
longer than five minutes (jury deliberation); a 1-hour entry survives them. The
2× write happens once per session. "Prepare Socrates" pre-warms it with a
`max_tokens: 0` request.

**D17. Server-side refusal fallback on Sonnet/Opus** (`fallbacks: "default"`,
beta `server-side-fallback-2026-07-01`), none on Haiku (not supported there).
Any final `refusal` is treated like a network failure: holding line + flag.

**D18. Safeguarding is model-flagged first, keyword-flagged second.** The
persona tells Claude to output only `[[safeguard]]` for a real-harm concern;
the app also runs a small local keyword check on the transcript. Both raise an
alert on the control panel; neither speaks.

**D19. Push-to-talk is ignored while Socrates is speaking.** The panel flashes
"Socrates is speaking — Esc to stop". Reason: the brief forbids listening
during speech (echo through the PA).

**D20. Mock mode lives in the browser.** The Pages site works end to end with
no key and no Worker (canned, phase-aware replies), so rehearsal and demos
never depend on the network.

**D21. Worker streams a compact SSE protocol** (`text`, `done`, `error`
events), not raw Anthropic events. Reason: the browser needs only text and the
final stop reason/usage; a small protocol is easier to mock and test.

**D22. ElevenLabs PCM 24 kHz output.** Same sample rate as Kokoro, so one
lip-sync and playback path serves both.

## Phase 2 decisions (build)

**D23. Face animation is region compositing with flow-morphed blending, not frame swapping.**
The 17 portraits register to the base within 0.6 px, so the mouth region (prior centre 512,562, half-size 104×92) and the upper-face region (centre 522,340, half-size 142×76) are cut out as 320×420 face crops with soft masks. For each mouth layer the preprocessor computes a dense optical-flow field to the base (and back). The shader blends by moving *both* images half-way along the flow before mixing (`base` sampled at `p + w·G(p)`, layer at `p + (1−w)·F(p)`), which gives in-between mouth shapes instead of a cross-fade ghost. Flow is stored as two 8-bit RG/BA pairs (0 px = 128, ±31 px). Reason: a cross-fade of two mouths looks like double lips; morphing keeps one mouth that opens.

**D24. Fourteen layers.** Mouth (with flows): eh, ah, fv, ee, oo, talk_smile, talk_stern, smile_wry. Upper face: brows_raised, brows_furrowed, eyes_half, eyes_closed, stern_up, wry_up. `talk_smile` is the weakest source image (see Checkpoint 1 note); the mouth shapes still work because the viseme weights are mixed from the others.

**D25. Head turn is 2.5D.** The two turn portraits do not register, so they are not used as frames. A depth map drives a small parallax of the base image (±yaw/pitch), which is enough for "looks at prosecutor / jury / presiding". `mirrorGaze` flips left/right when the projector is on the other side.

**D26. Multi-threaded WebAssembly on GitHub Pages via a service worker.** Pages cannot send the COOP/COEP headers that SharedArrayBuffer needs, so `public/coi-serviceworker.js` (loaded by `src/ui/coi.ts`) re-serves pages with them and reloads once. Vite dev/preview send the headers directly. Reason: Kokoro runs about 3× faster with 4 threads. `?nocoi` disables it for debugging.

**D27. ONNX runtime files are copied into the site** (`tools/copy-ort.mjs` → `public/ort/`, gitignored, run by `predev`/`prebuild`) and the voice worker points at them. Reason: no dependence on a CDN for Kokoro at class time. Piper (via `@diffusionstudio/vits-web`) still fetches its runtime and voice files from public hosts the first time; after "Prepare Socrates" they are cached by the browser, but this is the least certain offline path (documented in SETUP.md).

**D28. Piper added as the second free voice; Kokoro stays the default; the warm-up decides.** Measured in headless Chromium on a 4-core CPU with no GPU: Kokoro q8 makes speech at 2.3–2.9× its own length (0.29–0.74× real time in earlier tests with other thread counts and q4); Piper (`en_GB-alan-medium`) at 0.6–1.2×. A school laptop of the L14 class is likely close to this sandbox, so Kokoro may be too slow for live answers there. "Prepare Socrates" therefore measures the voice after three sentences, and if it exceeds 1.5× it stops and offers a one-click switch to Piper (or tells the teacher to consider ElevenLabs). Reason: the teacher finds out in seconds, on the real machine, instead of mid-trial. The default is not changed in the repository because the brief names Kokoro and the real laptop may handle it.

**D29. Gapless speech by pre-roll.** Sentences are synthesised one at a time, in order. Playback starts as soon as the audio already made is long enough to cover the estimated time to make the rest (`readySec ≥ rtf × remaining`, rtf measured live; 30 s cap). If the voice is faster than real time it starts at once. Reason: a voice slower than real time would otherwise stutter between sentences; a longer initial pause is the lesser evil.

**D30. Lip-sync is text-guided.** The mouth shape comes from the audio energy envelope plus vowel positions taken from the (respelled) text, with m/b/p closures and f/v bumps; ElevenLabs character timings replace the estimate when present. Reason: pure audio analysis cannot tell "ee" from "oo" reliably; text knows. Browser voices (no PCM) drive the mouth procedurally from boundary events.

**D31. Control panel behaviour.** Release of push-to-talk sends immediately (a tick box lets the teacher check the words first). The panel starts in Approve mode. While the projector is live the in-panel preview drops to 8 fps so it does not compete with speech synthesis for the CPU. History is committed to the conversation only on a successful reply, so an aborted or discarded reply never confuses Claude. A real concern (model tag or local keywords) silences Socrates and shows a red banner until the teacher dismisses it.

**D32. Evaluations.** `evals/run.ts` runs the 44 items through the *same* request builder the Worker uses, applies code checks (tag, length for the requested setting, plain speakable text, no AI/modern slips, no emoji, correct safeguard behaviour), and, live, has a separate grader call score six rubric dimensions 1–5 against each item's "expect" line. It stops at a budget (default US$5) and reports estimated cost. It also runs as a manual GitHub Action so the teacher can run it without a terminal.

**D33. Worker deployment is dashboard-first.** Cloudflare "Import a repository" with root directory `worker` (Workers Builds). Secrets are set in the dashboard; no CLI is needed. `ALLOWED_ORIGINS` lives in `worker/wrangler.toml` (dashboard edits to plain variables are overwritten by the next deploy).

**D34. Not built: in-browser Whisper.** The speech-provider setting exists but only Web Speech is implemented. Reason: Whisper in the browser on a weak laptop would add latency exactly where the budget is tightest; it was optional in the brief. Typed input covers the privacy case.

**D35. "Budget" performance mode keeps Kokoro on slow laptops.** Measured on the teacher's L14 (4 threads): 16.2 s to make 8.6 s of speech (about 1.9× real time), and about 20 s for 8 s on a phone. A slower-than-real-time voice cannot be made gapless, so budget mode hides the wait instead: (1) replies are capped at "short" (wait is proportional to length), (2) in Auto mode a holding line that is already in the cache plays as soon as the reply's tag arrives (never when a safeguarding stop is possible: that case is forced into review), (3) the first spoken chunk is cut at about 60 characters, (4) Kokoro uses q4 unless a quality was chosen. The warm-up no longer tells a budget-mode user to leave Kokoro, but still offers Piper or Budget when it measures over 1.5×. Reason: the teacher prefers Kokoro's quality; a recorded in-character pause is the cheapest honest way to use it.

**D36. Phonon 31M becomes the default voice.** Gradium's Phonon 31M (Apache-2.0) through the community runtime blixt/phonon (`phonon-webgpu`, installed from GitHub): WebGPU when available, otherwise a multi-threaded WebAssembly CPU engine. Measured in the same headless Chromium on 4 CPU threads, same 11–13 s passage: Phonon made speech at 5.4–6.4× real time, Kokoro bm_george (q8) at 0.45×, so Phonon is about 13× faster. Inside the full app (projector and preview rendering on the same CPU) it measured 0.35 s of work per second of speech; "Prepare Socrates" for all 140 lines took 196 s instead of about half an hour; first audio in practice mode was 2.4–2.7 s after the question. It also reports when each word is heard (attention-based, about 65 ms mean error), which now drives the lip-sync directly. Each sentence uses a seed derived from its text, so a re-recorded line sounds the same.

Voice choice: the teacher's favourite is Kokoro's bm_george. The same passage was recorded in George and in nine Phonon male voices (six British, three American) and compared on median pitch, pitch range and mean MFCC (tone colour). Closest overall: Hugh (pitch 142 Hz vs George 137, similar steadiness), then Spencer (132 Hz, closest brightness), then Teddy (closest tone colour, higher pitch). Hugh at speed 0.9 is the default; the audition page lists the voices in that order with a George comparison button. This is an acoustic proxy, not a listening test: the teacher's ears decide. Kokoro, Piper, browser voices and ElevenLabs remain selectable; Budget mode (D35) still works with any of them.

Risks: blixt/phonon is a young community project pinned by its Git commit in package-lock.json; the weights (43.7 MB) download from Hugging Face on first use and are then cached by the browser.

**D37. Smoother, less puckered mouth; livelier eyes and brows.** The teacher saw stilted speech and a recurring "kissy face". Causes: every written "o"/"ou"/"ow" was mapped mostly to the `oo` layer (a strong pucker), the shapes were held for only 75 ms each, and the weights followed their targets with a 32 ms first-order filter (snaps). Changes: (1) letter groups map to realistic shapes (most English "o" is open; full rounding only for "oo/ue/ew"), and `oo` output is capped at 0.42; (2) short unstressed words ("the, to, of, you…") pull towards a relaxed half-open mouth; (3) neighbouring vowels blend over 100 ms; (4) mouth layers move on critically damped springs (~70 ms), with look-ahead raised to 70 ms to keep sync; (5) brows lift (or furrow when stern) on some stressed syllables with a rise-and-fall, drift slightly while talking; lids relax while speaking; blinks tend to fall at phrase ends; the head moves a little with the phrase. Measured on a Phonon sentence: frames with a visible pucker 20% → 0%, peak `oo` 0.62 → 0.22, mouth roughness (second differences) 2.36 → 1.11.

## D38. Plain answers option and a name tester
- **Plain answers** (Settings checkbox, `plainAnswers` in `content/settings.json`, off by default): the per-turn instructions drop the list of prosecutors, presiding official and jury and tell Socrates to just answer the person who spoke. The trial remains the default.
- **Name tester** (Voice audition page): every respelling can be heard as written and as respelled, edited and saved in this browser (`socrates.pron.v1`). Saved spellings are laid over `content/pronunciations.json` when the control panel starts, so the audio cache re-records only the words that changed. Copy good spellings into `content/pronunciations.json` to make them the default everywhere.

## D39. Final audit fixes
- Plain answers moved to *Settings → The court*; in plain mode the per-turn instructions also drop the speaker's name and title, and automatic holding lines skip lines that name a prosecutor or the presiding official.
- After a successful *Prepare Socrates* the card folds down to one line ("Prepare again") so the court controls sit higher on a 1366×768 laptop.
- Projector *Begin* screen explains that a click anywhere starts sound and full screen.
- Launcher links to the set-up guide and lesson-day checklist on GitHub. SETUP.md records the Cloudflare details learned during set-up (empty build command, runtime vs build secrets, `/health` check, *Unknown route* is normal, browser-saved settings).

## D40. Socrates never speaks names or court titles
The voice mispronounced Meletus, Anytus, Lycon and Archon, and the names added only flavour. The *Plain answers* option is removed and its behaviour is now permanent: the per-turn instructions always forbid spoken names and titles ("you", "my accusers", "the prosecution"); persona, set speeches, quick lines and practice replies no longer use them. The roles stay (who is speaking, Question the prosecutor, gaze, transcript); the prosecutor fields in Settings are now screen labels only. The evals gained a check that no reply contains the names.

## D41. Practice / Claude switch in the header
A two-button switch at the top of the control panel flips between practice (canned replies) and Claude. It is a browser setting (`useClaude`, default true) and does not erase the Worker address or session code, so switching back is one click. Practice mode is also forced when there is no Worker address; pressing Claude then explains what is missing instead of switching.

## D42. The Worker address is fixed per site
`loadSettings()` always takes `workerUrl` from `content/settings.json` when it is set, ignoring any value a browser saved earlier; the Settings box is read-only and greyed out. The teacher only types the session code. To move the Worker, edit `workerUrl` in `content/settings.json`.

## D43. Easy words for the voice
The synthetic voice sounds robotic on hard Greek words. The persona now tells Socrates to use plain English where there is a natural way round (a friend of mine, the market place, the town hall, the divine sign, silver coins), keeping Athens, Athenians, Sparta and Delphi. The set speeches and practice replies were reworded to match, and the evals gained a check for a list of hard words (with an exception when the speaker asked about that very person or term). Press *Prepare Socrates* again after merging so the speeches are re-recorded.

## D44. Haiku is the default model
Chosen by the teacher for speed and cost. `content/settings.json` now defaults to `claude-haiku-5-5`; Sonnet 5.5 and Opus 5.5 stay in the Settings list. A browser that already saved Settings keeps its saved model until it is changed there. The Worker already builds valid Haiku requests (thinking disabled, no server-side fallback).

## D45. Address by role, only now and then
Socrates no longer opens replies with "men of Athens". The turn instructions give a role-based address for whoever is speaking (honourable prosecutor, honourable juror, your honour, my friend / honourable counsel for the defence), used about one reply in three and never a name. "Men of Athens" is kept for appeals to the whole jury and the set speeches. No re-recording is needed.

## D46. Second image set: eye directions, in-between mouths, one-sided brows
The teacher supplied nine new edits of the base (two variants each); the clearest of each pair is in `assets/mapped/` as `eyes_look_{left,right,up,down}`, `mouth_rest_open`, `mouth_mid`, `mouth_o_soft`, `brow_raise_{left,right}` (left/right = the viewer's). Those edits re-drew the eyes in every image, so each layer is limited by a tight region prior to its own feature (eyes, one brow, or the mouth).
- **Eyes** are morphed like the mouth (flowed layers come first; the renderer now counts flowed layers, `MAX_LAYERS` 24). DIS could not follow the smooth stone iris sideways and gave a double pupil half-way, so left/right use an analytic flow: the iris slides 9.5 / 13 px (measured by hand) inside the eye opening. Up/down use DIS.
- **Animator**: the eyes lead head turns (saccade, often with a blink), make micro-saccades, short glances (up while thinking), and the half-lid layer eases off while they look aside. About one emphasis in three raises a single brow; wry/amused moods and listening hold a slight one-sided raise.
- **Mouth**: most open vowels now use the medium opening and only strong ones the wide "ah"; rounded vowels use the soft "o" with only a touch of the full pucker. Within a phrase the lips rest slightly parted between syllables (as in the teacher's reference video), except on m/b/p: the lip-sync track gained a 7th channel, lips-closed. Older 6-channel tracks still play.
- The reference video (a different framing of the bust) could not be used for frames; it informed the parted-lips resting shape, small quick shape changes and a little more syllable-level head bob.

## D47. Safer face renderer, with a fallback
After D46 the teacher's projector showed only black, while the same page drew correctly in a test browser, which points to the laptop's graphics driver refusing the larger shader. The shader now reads its mip gradients once, outside the layer loops (implicit-gradient reads inside loops with early exits are a known cause of driver compile failures), reads flows at level 0, and checks for WebGL errors after loading textures. If the full renderer still fails, the stage logs the reason and falls back to the original 14-layer face (talking and blinking, no eye movements), so Socrates always appears. `?basicface` in the projector address forces the fallback.

## D48. Fallback is the original bust, and the reason is visible
D47 did not fix the teacher's laptop (Linux, Chrome): both the projector and the control-panel preview failed to start, so Begin did nothing. D47's new check, which aborted on any WebGL error flag after texture upload, may have caused this, because it also tripped the fallback. That check now only logs. At the teacher's request there is no simplified drawing: if the new face cannot start, the stage shows the original bust exactly as before the second image set (the same 14 layers and the identical original shader, kept verbatim as `FS_BUST_ORIGINAL`). If a fallback happens, the reason is shown in small text on the Begin screen (never to the room) and in a control-panel notice. `?originalface` forces the original bust.

## D49. Remember if the new face stopped the graphics
On the teacher's laptop the projector reported "WebGL2 not available" even for the original bust. The most likely cause is that the new face made Chrome's graphics process fail, after which Chrome switches WebGL off for the rest of the session. The stage now remembers this per browser (`socrates.face.v2` in localStorage). It marks the new face unsafe if the graphics context is lost while drawing it, or if two starts in a row never reach 150 drawn frames. From then on it starts with the original bust, so a restarted Chrome stays working. When the graphics drop out, the page reloads into the original bust. `?newface` in the address clears the mark to try again.

## D50. A clearly open mouth while speaking
The teacher saw the mouth barely move and stay closed. Measured during speech, the open shapes reached only about 0.4 in total, spread across several thin images, and a half-weight morph of an open shape reads as closed. Now: how far the mouth opens comes from the track total, boosted (`(1.9 × sum)^0.75`, so voiced syllables reach about 0.75–0.9). Each syllable is given one dominant open shape: the medium opening takes the "eh" share and most of the "ee" share, and stronger syllables move on to the wide "ah". The rounded shapes are unchanged. Mood mouth bias while speaking is scaled to 0.6 so it cannot close an open mouth. The preprocessor also deepens the shadow inside the opening of the open-mouth layers: only pixels that are both dark and much darker than the base, which leaves teeth and lips alone. The motion fields are computed before this, so they are unchanged.

## D51. One open shape at a time, darker gap
The teacher's recording showed the mouth gap still too light, with overlaps. Two open shapes at similar strength (for example medium + wide) leave a faint second lip line and average the dark gap away. The mouth candidates are now sharpened ("winner takes most": shares cubed, then normalised), so one shape carries nearly all the weight. Only very strong syllables (sum ≥ ~0.62–0.85) move to the wide "ah". The opening follows each syllable (`0.35 + 0.65·smooth(0.3, 0.8, sum)`), so the mouth visibly opens and partly closes rather than staying fully open. The gap shading is deeper (open-mouth layers multiplied down to 0.3–0.4 inside the gap, with a looser gap detection). Motion fields are unchanged.

## D52. No smiles
At the teacher's request the smile shapes are no longer used. "Wry" now shows as a one-sided raised brow, "amused" as slightly raised brows with one lifted a little more, and neither changes the mouth. The moods stay in the prompt and the tags; the smile layers stay in the assets but are never given weight.

## D53. "Deeper, older voice"
The teacher asked for an older, wiser-sounding Socrates. `src/control/tts/voicefx.ts` post-processes the synthesised speech:
- **Pitch:** lowered by TD-PSOLA (YIN-style pitch tracking on an 8 kHz copy; marks on waveform peaks; Hann windows of two periods). This keeps each period's waveform, so the formants stay put: a deeper man, not a slowed recording. Duration is unchanged, so subtitles and word timings still fit.
- **Warmth:** a low shelf at 220 Hz up and a high shelf at 3.8 kHz down.
- **Tremor:** optional, about 9 cents at 5.2 Hz.
- **Levels:** off / light / medium / strong (0 / 0.35 / 0.65 / 1, up to −2.4 semitones, +3.5 dB / −4.5 dB).

Measured on Phonon Hugh, the median F0 goes 132 → 127 / 121 / 116 Hz, with the formant envelope peaks unmoved (checked on the reference clip: about 240 / 1300 / 2300 Hz before and after). It costs about 60 ms per 4 s of speech. The effect is applied in `TtsEngine.prepare` after the cache (the cache keeps the plain voice), before lip-sync analysis, so changing the setting needs no re-preparation. Controls: Settings (Deeper, older voice; faint tremor) and the Voice audition page (applies to ▶ Play and is saved with "Use this"). Default off.

## D54. Smoother "older voice": resample + WSOLA instead of PSOLA
The teacher heard distortion. Measured on Phonon Hugh, the TD-PSOLA output was less periodic than the original (median normalised autocorrelation 0.83 → 0.79), the roughness that pitch-mark jitter causes. The pitch is now lowered by cubic resampling (slower and lower), then WSOLA time-compression back to the original length (40 ms Hann frames, ±10 ms similarity search). This needs no pitch tracking. Measured: periodicity 0.87 at every level (not below the original), F0 132 → 127 / 122 / 116 Hz, length unchanged, about 70 ms per 4 s. Trade-off: the formants drop by the same ratio (5 / 9 / 13%), which reads as a larger, older man. The tremor is now a slight modulation of the resampling rate.

## D55. Court clock and vote tally (control panel)
The teacher asked for a timer and a vote count. A new card, "Court clock and votes" (`src/control/courtclock.ts`), sits above "Set speeches".
- **Stage clock:** counts down from a suggested time per stage (opening 5, defence 8, cross-examination 10, court questions 8, penalty 6, final words 3, acquittal 3, free 10 minutes). Start / Pause / Resume, −30 s, +30 s, +1 min and a "set minutes" box. It loads the suggested time when the stage changes (a checkbox turns that off). Amber at one minute left, red and blinking at zero, then it counts up as "Time is up". An optional chime at one minute and at zero (default off, so nothing makes a sound unexpectedly). A separate trial clock runs from the first start and can be reset.
- **Votes:** two rounds, Verdict (Guilty / Not guilty) and Penalty (Prosecution's penalty / Socrates's proposal), each with +1, −1 and undo. The summary says who wins and by how many; a verdict tie reads "Tied: in ancient Athens a tied vote acquitted"; a penalty tie says there is no majority and to vote again.
- **Record in transcript** writes the result as an event line, then offers a button to go to the next stage (guilty → penalty, not guilty → acquittal, penalty → final words). "Clear this vote" asks first when more than three votes are counted.
- **Persistence:** state is in localStorage `socrates.court.v1`, and the countdown is timestamp-based, so a refresh keeps it running. Control panel only: nothing is shown on the projector and nothing is sent to Claude.

## D56. Greek-stress respellings for every voice
The teacher heard names pronounced wrongly and asked for Greek stress throughout, "Socrates" included (so-KRAH-tees). The respelling list `content/pronunciations.json` is applied before any voice (Phonon, Kokoro, browser, ElevenLabs), so one list serves all.
- Measured on Phonon Hugh (loudness peaks per syllable): the old "Sock-ra-teez" stressed the first syllable. "suh-krah-tees" gives a weak first syllable and a strong "krah". Rule used: stressed syllable spelled with a full vowel, earlier syllables short and weak (suh, ah, eh).
- All 44 existing entries re-spelled this way; added Anytus, Meletus, Lycon, Leon, Homer, Odysseus, Sparta, Archon, drachma. English words (Athens, Greek, hemlock, sophist, Apology, Olympic) stay as they are.
- Stress was measured on Phonon only; the other voices were not measured. Anything still wrong can be tuned on the Voice audition page and copied here.
- Spellings edited on the audition page are saved in the browser (`socrates.pron.v1`) and override this file; clear them there to use the new list.

## D57. Answering "do you believe in the gods?"
In a juror test Socrates said yes, which is right (Apology 35d), but at length, with a muddled aside about the sun and moon, and he misstated the charge as "believing in nothing divine". The charge is not recognising the city's gods and introducing new divine beings. `content/persona.md` now tells him to answer yes in one or two sentences, then turn it on the accuser (Meletus's own "atheist" contradicts his own charge), and never to misstate the charge. Takes effect with live Claude; Practice mode is unchanged.

D57 follow-up: the turn on Meletus applies when a prosecutor asks. For a juror he answers yes warmly with one concrete reason and does not argue, since the jury is who he is trying to persuade.

## D58. Azure Speech voice option (free tier, Greek accent)
The teacher wanted an English voice with a Greek accent. Phonon and Kokoro voices are fixed recordings with no accent control. A Greek neural voice from Azure Speech (free F0 tier) reading English text gives a Greek accent.
- Worker: new `POST /tts-azure` (same session code, origin and rate-limit checks as `/tts`). It builds SSML (text escaped, voice and language validated, speaking rate from the speed setting) and returns raw 24 kHz 16-bit PCM. Secrets: `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`. `/health` reports `ttsAzure`. The key never reaches the browser.
- App: `src/control/tts/azure.ts` (new provider `azure`), `voice.azure` settings (`voice` default `el-GR-NestorasNeural`, optional `lang`, `speed`), Settings fields, and the engine picker. It goes through the same cache, lip-sync and deeper-voice steps as the others. No per-character timings, so lip-sync uses the audio, as for Phonon.
- Not tested against Azure itself (no key in the build environment); tests use a mocked Azure reply. A monolingual Greek voice reading English text may need the optional `lang` set or a different voice; the Settings fields exist for that.
- Always needs the internet; Phonon stays the offline default.

D58 follow-up: "Azure Speech 429" while preparing. Preparing sends one request per sentence, faster than the Worker's 30 a minute and Azure's free tier (about 20 a minute). The Azure provider now keeps to 17 requests a minute and, if told to slow down, waits and retries (up to 5 times); the Worker passes Azure's 429 through as a 429. Preparing the whole set takes several minutes once; the audio is cached afterwards. Live replies are a few sentences and are not slowed.

D58 follow-up 2: the teacher found names (Socrates) and small words ("as") wrong on the Greek voice, which reads English by Greek rules, and asked for no phonetic instructions on it. With the Azure voice selected the shared respelling list is not applied at all: the voice gets the plain spelling. `content/pronunciations.json` has an `azure` list, empty by default, for a single word that may still need help. Phonon, Kokoro and the others are unchanged. Subtitles never change.

## D59. Azure voice: multilingual Ryan with a Greek accent, cleaned and paced SSML
The teacher specified the Azure voice in detail. `worker/src/ssml.ts` (`buildSocratesSsml`) now builds every Azure request, so set speeches and live replies are treated the same:
- **Voice:** `en-GB-RyanMultilingualNeural`; if Azure refuses it (a 4xx other than 401/403/429), the Worker retries once with `en-US-AndrewMultilingualNeural`.
- **Accent and delivery:** the text sits inside `<lang xml:lang="el-GR">` (multilingual voices only), within `<prosody rate="-10%" pitch="-8%">`. The rate follows the Speaking speed setting, so the default 0.9 gives −10%.
- **Clean text:** markdown removed (bold kept as words; `*stage directions*`, `[bracketed directions]`, our `[[tags]]`, links, code, list markers dropped), then XML-escaped (`& < > " '`). A line that is only a stage direction plays as 0.3 s of silence and is not sent.
- **Pacing:** `...`, `…`, `—` and `--` become `<break time="350ms"/>`.
- **Audio format:** kept as raw 24 kHz 16-bit PCM, not MP3: the projector plays PCM and the lip-sync analyses it directly, so nothing else in playback changes.
- Saved browser settings still on the first set-up (Nestoras, no accent language) move to the new default; the audio cache key changed (`azure2`), so lines are recorded afresh. The "Deeper, older voice" setting still applies on top, so with both on the voice is lower still.
- Tested with mocked Azure replies only; the real voice has not been heard in this environment.

D59 follow-up: in the Greek-accent block the voice spelled out two-letter words ("by", "as") letter by letter, as if they were abbreviations. Runs of one- and two-letter words are now given to the voice's own English (`<lang xml:lang="en-GB">`) as sibling `<lang>` elements, while the rest keeps `el-GR`. Escaped entities and contractions (it's, don't) are left whole. Cache key `azure3`, so lines are recorded again.

## D60. More natural intonation on the Azure voice
Azure's neural voices take their intonation from punctuation and from Azure's own silence controls; forcing pitch curves tends to sound robotic. `worker/src/ssml.ts` now:
- adds `mstts:silence` to every line: 40 ms lead-in, 280 ms tail (the sentences are spoken one request at a time, so this lets them run on like one speech), 170 ms at commas and 300 ms at semicolons;
- adds a 150 ms beat after an opening phrase ("Tell me,", "Well,", "Consider,", "My friend,", "Good juror,") and 200 ms after a colon, so his questioning sounds deliberate;
- keeps the ellipsis and dash pauses (350 ms) and the −10% rate and −8% pitch.
If Azure refuses the SSML with these extras (a 4xx), the Worker repeats the line once without them, then falls back to Andrew. Cache key `azure4`.
Not done: per-mood delivery (wry, grave) and paragraph-level flow. Both would change how lines are prepared and cached and risk the free-tier limit; revisit if the delivery still sounds flat.
Tested with mocked Azure replies only.

## D62. Azure voice at its natural pitch
The teacher asked to reverse the 8% lower pitch from D59. The `<prosody>` element now carries only the rate (−10% at the default speed); no pitch attribute is sent. The "Deeper, older voice" setting still lowers it if wanted. Cache key `azure5`, so lines are recorded again.

D62 follow-up: the teacher asked for 5% slower, not 10%. Azure now has its own speed (default 0.95, rate −5%); the Phonon/Kokoro speed box no longer overwrites it, and browsers still on the old copied 0.9 move to 0.95. The speed is part of the cache key, so lines are recorded again.

D62 follow-up 2: the Azure voice and accent boxes became one drop-down (Ryan with a Greek accent, Andrew with a Greek accent, Nestoras the Greek voice reading English) so the two Greek accents can be compared. Each choice sets the voice and accent language together (Nestoras takes no accent language). The load-time move from Nestoras to Ryan was removed so a deliberate Nestoras choice sticks. Switching voice changes the cache key, so lines are recorded again.

## D63. Azure speed 8% slower
The teacher asked for the Azure speed at −8%. The default is now 0.92 (rate −8%), still its own setting. Saved browsers still on the earlier defaults (0.9 or 0.95) move to it; the speed is part of the cache key, so lines are recorded again.

## D64. Optional Kokoro on the graphics chip (WebGPU)
A new Settings choice, "Kokoro runs on", lets Kokoro use the graphics chip instead of the processor (default: processor). On the graphics chip Kokoro loads the full-precision model (fp32): I believe the 8-bit model is not reliable on WebGPU, and the download is larger. The worker proves the chip works by generating a short test line; if WebGPU is missing, errors, or produces silence, Kokoro reloads on the processor at q8 and says so. The audio cache key includes the device that actually loaded, and Prepare Socrates reports which chip Kokoro is using. Only verified here: the setting saves, the cache key and model choice switch, no page errors. Speed on a real graphics chip is untested; the teacher will try it on their laptop.

## D65. Andrew is the default Azure voice
The teacher judged Andrew (American, Greek accent added) the best Azure option. `en-US-AndrewMultilingualNeural` is now the default in `content/settings.json`, first in the drop-down, and the Worker's default; Ryan is the fallback if Azure refuses Andrew. A browser that already saved another Azure voice keeps it. Lines are recorded again when the voice changes.

## D66. Azure speed 6% slower
Andrew's words sometimes had long gaps between them at 8% slower, so the teacher asked for −6%. The default is now 0.94; browsers still on 0.9, 0.95 or 0.92 move to it. Lines are recorded again.

D66 follow-up: the teacher heard gaps between ordinary words in a set speech ("So I propose free meals at the town hall…"). Cutting every one- and two-letter word out into its own English `<lang>` segment (D59 follow-up) made many language switches, and each switch probably adds a gap. Only the words reported as spelled out are now cut out (`SPELLED_OUT` in `worker/src/ssml.ts`: "by", "as"); everything else stays in one Greek-accent segment. If another short word is spelled out, add it to that list. Cache key `azure6`, so lines are recorded again.

## D67. Azure at normal speed
The gaps between words eased each time Azure was sped up (−10%, −8%, −6%), so the teacher asked for no slowdown. The default Azure speed is now 1 (rate +0%); browsers on 0.9, 0.92, 0.94 or 0.95 move to it. Lines are recorded again. If the gaps remain, the likely cause is Azure's Greek-accent mode itself (a multilingual voice reading English as Greek), not our settings.

## D68. Master Aldric in the Phonon list
Added Phonon's character voice "Master Aldric" (described as a wise old British man of about eighty: rich, warm, deliberate pace with weighted pauses) to the Settings drop-down and the Voice audition page, to compare with Hugh. Checked in a headless run: it synthesises and plays. Measured on one sentence at the same speed: median pitch 128 Hz against Hugh's 124 Hz, a narrower pitch range (106–170 Hz against 83–176 Hz) and slower, about 30% longer to say the same line. Not yet heard by ear; it may sound theatrical (a wizard) for Socrates.

## D69. Default voice: Phonon Spencer, light deeper/older
Theo chose Spencer as the default Phonon voice with "Deeper, older voice" at Light (0.35). Browsers that already saved their own voice settings keep them; change them in Settings.

## D70. Plain British voices in the Azure drop-down
Added Thomas, Elliot and Ryan (plain en-GB, no accent language) next to the Greek-accent choices so the teacher can compare them by ear. They are not multilingual voices, so the Worker adds no accent tag. Switching needs Prepare Socrates again.

## D71. Kokoro voice drop-down
The Kokoro voice in Settings is now a drop-down of four choices: George (default), Lewis, Fable and Onyx. George is used when nothing else is picked. Kokoro has no Greek-accent voice. Switching needs Prepare Socrates again.

## D72. More key passages: Memorabilia I, Crito, Euthyphro
Added verbatim extracts (checked word for word by tools/check_quotes.py, 106/106) to the key passages: Xenophon Memorabilia I.i (sacrifice, divination, the divine sign, avoiding speculation about the heavens) and I.ii (Critias and Alcibiades); Plato Crito (never do wrong; obey the law or persuade it); Plato Euthyphro (the charge, the question on piety). The key passages grew from about 17,000 to about 21,000 characters, a small addition to the cached system prompt. Notes in the file tell Socrates the Crito happens after the sentence (no mention of prison or escape) and the Euthyphro just before the trial. Whole books were not added: the Memorabilia alone is about four times the current context.

## D73: recorded lead-in covers the wait with Kokoro, including in Approve mode
Theo's laptop took 16–17 s from question to sound with Kokoro (4 threads, so not a threading problem; the graphics chip made it worse; Budget mode did not help because the recorded holding line only played with Approve off). The holding line now plays whenever the voice is Kokoro or the computer is set to Budget, in Approve mode too, except when a safeguarding concern forces review. The real reply is still voiced only after approval. Fast cloud voices (Azure, ElevenLabs) and Phonon in fast mode are unchanged.

## D74: pronunciation respellings are single words, no hyphens
The hyphens in content/pronunciations.json made the voices (Phonon and Kokoro especially) pause between syllables. Every respelling is now one phonetic word written as close to the Greek as an English reader would say it, keeping the stress convention (full vowel on the stressed syllable, weak vowels before it). The list is shared by all voices except Azure, so Phonon is covered. Subtitles keep the real spelling. Respellings Theo saved on the Voice audition page live in his browser and override this file, so any he made with hyphens need a "Back to the standard list" reset to pick this up.

## D75: Theo's own spellings for six names
After listening, Theo gave the spellings he wants the voices to say: Sokratis, Alkibiadis, Evthfrios (Euthyphro), Ksanthippe, Karefon (Chaerephon) and Melitos. They replace the earlier respellings.

## D76: Socrates respelled "sokrahtis"
Theo found "sokratis" put the stress wrong and "sokrahtis" sounded better, so the stress lands on the "kra".

## D77: Euthyphro as "Evtheefro"; every name respelling starts with a capital
Theo wants capital letters on all names in the respellings (common words such as agora, mina, elenchus and drachma stay lower case). Euthyphro is now "Evtheefro".

## D78: no spoken hesitation line to cover the wait (reverses D73)
Theo found the recorded holding lines ("Give an old man a moment…") sounded wrong and did not shorten the 17 s pause. Socrates no longer says one at the start of a reply, in any mode, Budget included. Holding lines remain only as quick buttons and as the spoken cover when Claude fails to start within the time-out and the request is retried.

## D79: blinks are a lid wipe; eye outlines darken while the eyes move
The closed-eye image used to be cross-faded in, so a blink looked like new faded lids appearing. It is now revealed top to bottom (the lid comes down, then back up) in the face shader. While the eyes travel between gaze directions the dark outlines in the eye region are darkened a little, more so mid-jump, to remove the fuzziness. Checked by rendering the projector in slow motion and photographing a blink.

## D80: hosted Kokoro (DeepInfra) as a voice engine
Theo's laptop (Radeon Vega 6, no Nvidia card) cannot run Kokoro fast in the browser or locally, and Kokoro is the voice he wants. New engine "Kokoro, hosted": the Worker route /tts-kokoro sends each sentence to DeepInfra's hexgrad/Kokoro-82M (OpenAI-compatible speech endpoint, WAV), using the DEEPINFRA_API_KEY secret (inference scope only; never in the repo or the browser). It reuses the Kokoro voice and speed settings, the same respellings and the audio cache. The browser decodes the WAV with the Web Audio decoder. Costs about a cent per trial. Phonon stays the fallback.

## D81. Hosted Kokoro fetches sentences in parallel
Theo found hosted Kokoro still slow although Claude is quick. The pipeline voiced sentences one after another, so each sentence added its own network delay. Server voices now declare `parallel`: all sentences of a reply are requested at once (at most four in flight, retry on 429), and playback starts when the first is ready. Local voices still work one at a time. Per-sentence timings go to `window.__tts` (`{chars, ms}`) so a slow reply can be diagnosed from the console.

## D82. Default voice: hosted Kokoro, Lewis
Theo found hosted Kokoro answers in under a second. A fresh browser now starts on `kokorohosted` with the Kokoro voice `bm_lewis` (British, deep). Phonon stays as the fallback. Browsers that already saved settings keep their own choice until Settings is reset.

## D83. Respellings for impious and denied
Theo heard hosted Kokoro read "impious" with a short second i, and "denied" as "deneed". Added `impious` = `impeeus` and `denied` = `dinighd` (single words, no hyphens, D74).

## D84. Clearer opening instructions on the home page
A teacher found the one-line intro vague. The home page now says what Socrates does, then gives three numbered steps: open the control panel, open the projector window and drag it to the class screen, press Prepare Socrates.

## D85. Names editor removed from the Voice audition page
The audition page now offers only Phonon and Kokoro. The "Names" table is gone. The shared respelling list in `content/pronunciations.json` is untouched and still used by every voice.

## D86. impious back to its plain spelling
`impeeus` did not help, so `impious` is respelled as itself.

## D87. Tidier Settings
Settings sections now fold away (The court, Claude and session code, Voice, Projector display); the Claude section opens by itself only when the session code is missing. In Voice, one engine drop-down (Recommended / Other voices) shows only that engine's options beside it, and the deeper-voice, tremor and computer-speed options sit under "More voice options". The Hold to talk button glows while listening, and the header no longer clips the mode buttons on narrower screens.

## D88. Light warm-marble theme
The teacher-facing pages (control panel, home, voice audition) use a light theme in `src/ui/greek.css`, loaded after each page's own styles: honey-cream veined marble, Ionic columns on the screen edges (hidden below 1180 px wide), a pediment over the title, a Greek key frieze under the header, polished-marble panels with a gold top edge, and gold-bronze buttons. STOP stays bright red. The projector keeps its dark stage so the bust stands out. The textures are small SVG files drawn by the browser, so nothing large is downloaded.

## D89. "Who is speaking": the Archon was treated as a prosecutor
Prosecutors are stored as `p0`/`p1`/`p2`, and the check was "starts with p", which also matched `presiding`. Choosing the presiding official therefore told Claude (and the transcript) that the first prosecutor was speaking. `parseSpeakerChoice` in `src/shared/speaker.ts` now matches `p` plus digits only, with a unit test. The transcript also names the stage on a change ("Stage: After guilty verdict: penalty.") instead of "Phase changed.".

## D90. Persona: lessons from Theo's hard-question tests
Haiku passed four hard prosecution questions (Alcibiades and Critias with the divine sign, begging for his sons, "you know nothing", the penalty). The persona now adds what the answers missed: the "spirits are children of gods, so I believe in gods" answer to the impiety charge (said as "spirits" or "divine signs"); answering for Alcibiades as well as Critias, and not being answerable for what men did years after leaving his company; not giving a bare yes or no to a loaded question; keeping the "I know that I lack wisdom" position sharp and tied to the oracle; and keeping the request about his sons for the final words after sentence.

## D91. Persona fixes from the full 44-question Haiku test
Run through the Worker with the new `--worker` option of `evals/run.ts` (no API key needed; replies read and graded by hand; about 29 cents for 44 questions, median reply about two seconds). One factual slip (Arginusae described as a sea fight he fought in) and four behaviour gaps were fixed in `content/persona.md`:
- Arginusae: he was on the Council, not at the battle; his battles are Potidaea, Amphipolis, Delium.
- Improper or gossip questions: decline with dignity, never deny true things (he had claimed he never went to feasts), and add `flag:rude`.
- "Are you an AI?": stay Socrates, never name himself a voice, machine or actor, even as a possibility.
- Flags: raised on all five test questions that call for one (was one in five). Stated as required, with an example.
- Penalty wording: "the town hall" in speech, not Prytaneum.
- Length: count sentences and do not go over (normal replies had run to seven or eight).
After the changes: flags 5 of 5, no Arginusae or Prytaneum slips, normal replies four to five sentences, slowest reply 3.7 s.

## D92. Kokoro reads names as written
Theo heard hosted Kokoro (Lewis) stress the "a" in Sokrahtis too much. The respellings in `content/pronunciations.json` were tuned for Phonon, so they no longer apply to Kokoro (hosted or on this computer). Kokoro has its own short list, `kokoro`, holding only words it is known to get wrong; today that is `denied` = `dinighd`. Add a word there if Kokoro misreads one. Phonon and the other English voices still use the full list; Azure keeps its own. The cache is keyed by the respelled text, so changed lines are re-recorded by Prepare Socrates.

## D93. Transcript shows the newest turn first
In the control panel the transcript now lists the latest turn at the top. When you are at the top it stays there as new lines arrive; if you have scrolled down to read older lines, your place is kept. The saved transcript file (.md) is still in time order, oldest first.

## D94 – Kokoro voices may use Greek names and words
Theo found Kokoro reads Greek names well, so the "avoid hard names / use easy words" rules now apply only to other voices. The turn directive (not the cached system prompt, D14) carries `greekOk` when the active voice is `kokoro` or `kokorohosted`; it overrides the persona's name rules. Teacher-typed names of people in the room are still never spoken.

## D95 – Talk button is a switch
Press once to start listening and again to stop and send (button or Space), instead of holding. Releasing no longer ends the turn; switching tabs does not stop it either. Escape still cancels.
