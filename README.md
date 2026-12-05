# Socrates on Trial

A live, speaking marble bust of Socrates for a school trial simulation (The Heritage Private School, Cyprus).
A teacher runs a control panel on a laptop; the class sees Socrates on the projector. Students put questions to him; Claude writes his answer in the voice of Plato's and Xenophon's Socrates; a synthetic voice speaks it, and the bust's mouth, brows, blinks and gaze move with it.

**Start here**

- Teacher? Read the **[Teacher guide](TEACHER-GUIDE.md)** first: what the app is, practice mode vs live mode, how to turn on Claude, and what to do on the day.
- First time setting up? Read **[SETUP.md](SETUP.md)**. Everything is done in a web browser.
- On the day? Use **[RUN-OF-SHOW.md](RUN-OF-SHOW.md)**.
- Why it is built the way it is: [PLAN.md](PLAN.md), [DECISIONS.md](DECISIONS.md), progress in [PROGRESS.md](PROGRESS.md).

**Live site:** `https://mikellidestheo-alt.github.io/Socrates/`
(launcher, control panel, projector, rehearsal mode, voice audition)

## What is where

| Path | What |
|---|---|
| `content/` | Everything you can edit without code: persona, set speeches, quick lines, pronunciations, settings, source texts |
| `src/stage/` | The projector: WebGL2 renderer, animation, lip-sync playback |
| `src/control/` | The control panel: push-to-talk, review and approval, voices, session record |
| `src/shared/` | Prompt building, reply tags, sentence splitting, name correction (shared with the evaluation) |
| `worker/` | The Cloudflare Worker that keeps the Anthropic and ElevenLabs keys secret |
| `evals/` | 44 test questions, the runner and its results |
| `tools/` | Source-text fetcher, quote checker, image preprocessor |
| `assets/` | Original portraits (untouched) and the processed set the site uses |
| `.github/workflows/` | Automatic deploy to Pages; manual evaluation run |

## For developers

```bash
npm install --ignore-scripts
npm run dev          # http://localhost:5173 ; set ANTHROPIC_API_KEY to use a real Claude locally
npm test             # shared-module tests (the Worker has its own: cd worker && npm test)
npm run typecheck
npm run build        # BASE_PATH=/Socrates/ for GitHub Pages
npm run eval:mock    # evaluation with canned replies; npm run eval for the real thing
npm run assets       # re-run the image preprocessing (Python: opencv, numpy, pillow)
```

Secrets are never committed. Keys live in environment variables, `.dev.vars` (ignored) or Cloudflare secrets.

## Credits and licences

- Translations of Plato (Benjamin Jowett), Xenophon (H. G. Dakyns) and Diogenes Laertius (C. D. Yonge) are in the public domain; fetched from Project Gutenberg by `tools/fetch_sources.py`.
- Voices: [Phonon 31M](https://huggingface.co/gradium/phonon-31m-en) by Gradium (Apache-2.0) through [blixt/phonon](https://github.com/blixt/phonon) (Apache-2.0); [Kokoro](https://github.com/hexgrad/kokoro) (Apache-2.0) and [Piper](https://github.com/rhasspy/piper) voices through `@diffusionstudio/vits-web`; model licences are shown on their pages. ONNX Runtime Web (MIT).
- Typeface: Cormorant Garamond (SIL Open Font Licence).
- Portraits supplied by the teacher.
