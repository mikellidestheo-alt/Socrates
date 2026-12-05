# Progress

_Last updated: Checkpoint 2 (end of Phase 2)._
A fresh session can resume from here: read this file, then PLAN.md and DECISIONS.md.

## Done

**Phase 1 (plan and write):** sources and quote check, PLAN.md, DECISIONS.md D1–D22, persona, set speeches, quick lines, pronunciations, name corrections, 44 eval questions, Cloudflare Worker (tested, not deployed).

**Phase 2 (build):**
- Image pipeline (`tools/preprocess_assets.py`): cut-out, region masks, colour matching, optical-flow fields, depth map, backdrop.
- Projector (`src/stage/`): WebGL2 renderer (morph-blended visemes, upper-face expressions, 2.5D gaze, lamp lighting, dust, vignette), animator (blinks, breathing, sway, nods), audio player with look-ahead, subtitles, performance watchdog, BroadcastChannel link.
- Control panel (`src/control/`): push-to-talk, typed input, rehearsal mode, name correction, Approve/Auto, editable streaming review with background pre-synthesis, Regenerate/Shorter/Discard, phases, speaker, mood override, note to Socrates, cross-examine, set speeches, quick lines, kill switch (Esc), status lights, safeguarding banner, settings, transcript with export, "Prepare Socrates".
- Voices: Kokoro (worker, q8/q4), Piper, browser voices, ElevenLabs via the Worker (off until configured), IndexedDB cache, pronunciation respelling, audition page.
- Mock mode (practice replies) and dev proxy (`/api`, uses `ANTHROPIC_API_KEY`).
- Evals runner, mock results committed (`evals/results-*-mock.md`), manual GitHub Action for the live run.
- GitHub Pages workflow; SETUP.md, RUN-OF-SHOW.md, README.md.
- Tests: `npm test` 20/20, worker 20/20, typecheck clean, production build clean and smoke-tested under `/Socrates/`.

## Next / open

1. **Theo:** merge the PR; Settings → Pages → Source: GitHub Actions; follow SETUP.md steps 2–4 (Anthropic key, Cloudflare Worker, Worker address in `content/settings.json`).
2. **Run the live evaluation** (Action or `npm run eval`) and read "Replies to look at first". Not run yet: no key in the build environment.
3. **Real-laptop test** (Lenovo L14 Gen 1, Linux Mint, Chrome): frame rate, voice speed (press "Prepare Socrates"), microphone in the real room.
4. Choose the voice on the audition page (default `bm_george` is provisional; nobody has listened to it yet) or decide on ElevenLabs.
5. Optional: Opus red-team review of persona and evaluation transcripts.

## Known limitations

- Free voices may be too slow for live answers on a weak laptop (D28). Approve mode, Piper and ElevenLabs are the mitigations.
- `talk_smile` source image is weak (Checkpoint 1 note); regenerate if the smiling speech looks off.
- Piper's runtime and voice files come from public hosts on first load (D27).
- In-browser Whisper not built (D34).
- No GPU was available while testing: all frame-rate numbers are software-rendered and pessimistic.
