# Progress

_Last updated: Checkpoint 1 (end of Phase 1)._
A fresh session can resume from here: read this file, then PLAN.md and DECISIONS.md.

## Done (Phase 1: plan and write)

- **Skills** installed in `.claude/skills/`: frontend-design, ui-ux-pro-max.
- **Images**: 17 originals from the Drive folder "Socrates Avatar" in `assets/original/` (untouched, all 1024×1024 JPEG). Verified names in `assets/mapped/`; mapping table in DECISIONS.md D1. Expression images register to the base within 0.6 px; the two turn images do not (handled as 2.5D, D3).
- **Sources** in `content/sources/`: Plato Apology, Euthyphro, Crito (Jowett); Xenophon Apology and Memorabilia (Dakyns); Diogenes Laertius II.18–47 (Yonge). `key-passages.md` has quotes with references, all 85 checked verbatim by `tools/check_quotes.py`. Re-fetch with `tools/fetch_sources.py`.
- **PLAN.md**: architecture, modules, rendering, speech, latency budget, Worker, evals, risks.
- **DECISIONS.md**: D1–D22.
- **Content** (editable without code): `persona.md`, `setpieces.md` (8 speeches), `fallback-lines.md`, `pronunciations.json`, `name-corrections.json`, `settings.json`.
- **Evals**: `evals/questions.md`, 44 items with expectations. Runner not yet written.
- **Worker** in `worker/` (not deployed): `/chat` streaming, `/tts` ElevenLabs (off until a key is set), `/health`; session code, origin allowlist, model allowlist, token cap, rate limiting, no transcript logging. `npm run typecheck` clean; `npm test` 20/20 pass; `wrangler deploy --dry-run` bundles (~200 KB gzipped).

## Next (Phase 2: build, run on Sonnet 5.5)

1. Vite + TypeScript app skeleton; GitHub Pages workflow with the right base path.
2. `tools/preprocess.py`: lossless decode, background alpha + defringe, region masks, mouth optical-flow fields, depth map; export WebP to `public/assets/`.
3. Stage window: WebGL2 renderer, compositing, morph-blend visemes, idle life, gaze/2.5D, scene lighting, subtitles, performance watchdog.
4. Control panel: push-to-talk + Web Speech, name corrections, typed input, orchestrator, Approve/Auto, phases, set speeches, quick lines, kill switch, settings, transcript autosave/export, rehearsal mode, flags/safeguard handling.
5. Speech output: Kokoro in a Web Worker (q8/q4 benchmark), `/voices` audition page, pronunciation respelling, "Prepare Socrates" warm-up with IndexedDB cache, browser-voice fallback, ElevenLabs provider (off).
6. Viseme track from audio + phoneme hints; procedural mouth for browser voices.
7. Mock mode and local dev proxy (`ANTHROPIC_API_KEY`).
8. Evals runner + grader; run live if a key is available (budget under US$5), else mock run and instructions.
9. SETUP.md (dashboard-first), RUN-OF-SHOW.md, README.md.
10. Deploy to GitHub Pages; Checkpoint 2 report.

## Open issues / waiting on Theo

- Anthropic API key (see Checkpoint 1 message). Without it: mock mode; live evals at the end.
- Optional image regeneration (talk_smile weak; see Checkpoint 1 message). Not blocking.
- Default Kokoro voice is provisional (`bm_george`) until the audition page exists.
- Cloudflare account and Worker deploy are Theo's steps (SETUP.md, Phase 2).
