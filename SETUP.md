# Setting it up (about 40 minutes, once)

Everything here is done in a web browser. You never need a terminal.
You will make three accounts' worth of settings: **GitHub** (you have this), **Anthropic** (the AI), **Cloudflare** (a small go-between that keeps the AI key secret).
ElevenLabs (a paid, better voice) is optional and comes at the end.

**Where things live**

| Thing | Where | Address |
|---|---|---|
| The website (projector + control panel) | GitHub Pages | `https://mikellidestheo-alt.github.io/Socrates/` |
| The go-between (keeps the key secret) | Cloudflare Worker | `https://socrates-trial.<your-name>.workers.dev` (you will see it in step 3) |
| The AI | Anthropic | nothing to visit after step 2 |

Without steps 2 and 3 the site still works in **practice mode** (canned replies). That is good for rehearsing the buttons, the voice and the projector.

---

## 1. Turn the website on

1. Merge the pull request I opened (GitHub → **Pull requests** → open it → **Merge pull request**).
2. GitHub → your repository → **Settings** → **Pages**. Under **Build and deployment**, set **Source** to **GitHub Actions**.
3. Click the **Actions** tab. A run called *Deploy site to GitHub Pages* starts by itself (if not: choose it on the left, **Run workflow**). Wait for the green tick, about three minutes.
4. Open `https://mikellidestheo-alt.github.io/Socrates/`. You should see the launcher page with four cards.

> If the repository is **public**, anyone can see the code. That is fine: it contains no secrets. Keys only ever go into Cloudflare (step 3), never into GitHub files.

## 2. Get an Anthropic key (the AI)

1. Go to **console.anthropic.com** and create an account (this is separate from a claude.ai chat account).
2. **Settings → Billing**: add a card and buy **US$10** of credit. A full trial costs well under a dollar.
3. **Settings → Limits**: set a **monthly spend limit** of US$10. This is your safety net.
4. **Settings → API keys → Create key**. Name it `socrates`. **Copy the key now** (it starts with `sk-ant-`); it is shown only once. Keep it somewhere private until step 3, then you will not need it again.

## 3. Put the go-between on Cloudflare

1. Create a free account at **dash.cloudflare.com**.
2. **Workers & Pages → Create → Import a repository** (sometimes called *Connect to Git*). Allow Cloudflare to see your `Socrates` repository.
3. Fill in the form:
   - **Project name:** `socrates-trial` (it must be exactly this)
   - **Build command:** leave it **empty** (the Worker has no build step; `npm run build` fails).
   - **Deploy command:** `npx wrangler deploy`
   - **Path / Root directory** (under *Advanced*): `worker`
   - **API token:** leave *Create new token*. Leave the build *Variable name / value* boxes empty: never put a key there, build variables show up in build logs.
   - Press **Save and Deploy**. If the build sits on *Initializing* for many minutes, cancel it and retry later; Cloudflare's build service is sometimes slow. A Worker that is already live keeps working.
4. Open the Worker → **Settings**. Use the **top** section, **Runtime variables and secrets** (Production tab), not the *Build variables and secrets* further down: only the top one reaches the running Worker. Add two items, type **Secret**:
   - `ANTHROPIC_API_KEY` = the key from step 2. Copy the whole key, nothing before or after it.
   - `SESSION_CODE` = a code word only you know: three unrelated words and a number work well. Do not copy an example from anywhere, and never write it in a file on GitHub. Anyone who finds the Worker address without the code gets nothing.
   Then press **Deploy** so the Worker picks them up.
5. Copy the Worker's address from the top of its page. It looks like `https://socrates-trial.something.workers.dev`.
6. Check it: open that address followed by `/health`. You should see `"ok":true,"chat":true`. (`"chat":false` means the key is missing: see step 4.) Opening the bare address shows *Unknown route*: that is normal, the Worker has no page of its own. The app is always opened from the GitHub address.

The Worker only accepts requests from `https://mikellidestheo-alt.github.io` (see `worker/wrangler.toml`). If you ever use a different school address, change `ALLOWED_ORIGINS` there on GitHub.

## 4. Tell the website where the Worker is

> **Already done for this site:** `content/settings.json` contains `https://socrates-trial.mikellidestheo.workers.dev` and every browser uses it automatically (the Worker address box in Settings is greyed out). You only need to type the **session code** (step 4.4). If you ever move the Worker, change `workerUrl` in `content/settings.json`.

1. On GitHub open `content/settings.json`, click the pencil (**Edit**).
2. Change `"workerUrl": ""` to `"workerUrl": "https://socrates-trial.something.workers.dev"` (your address, with the quotes).
3. **Commit changes** (to `main`). The site redeploys in about three minutes.
4. Open the control panel. Press **Settings**, type your **Session code** (it is stored in that browser only), **Save**. The top-left light should read **Claude · ready**.

Other messages: *wrong code* → retype the session code; *Worker has no key* → step 3.4; *no connection* → check the address has no spaces and no trailing slash.

## 5. The voice

Open the control panel and press **Prepare Socrates**. It downloads the voice (about 44 MB for Phonon, once per browser), records every set speech and quick line, and warms up Claude.

- It checks how fast the voice is on this computer. If speech takes more than about 1.5 times its own length to make, it stops early and offers a faster voice. With Phonon this should not happen.
- **Older laptop?** In **Settings → How fast is this computer?** choose **Budget**. Answers are kept short, Socrates says a recorded "let me think" line while the real answer is made, and Kokoro uses its lighter setting. Press **Prepare Socrates** again afterwards. A MacBook or a recent laptop can stay on **Fast**.
- Do this on the laptop that will run the trial, in the same Chrome profile, with the internet on. After that, recorded lines are replayed from the browser's storage.
- Choose between voices on the **Voice audition** page (card on the launcher). You can change voice, speed and engine in **Settings**.
- **Names said wrongly?** On the **Voice audition** page, press **Load Phonon**, then use the **Names** section: hear each name as written and as respelled, change the spelling until it sounds right, **Save**. Then press **Prepare Socrates** again. Spellings saved there apply to that browser; send good ones to be copied into `content/pronunciations.json` to make them the default everywhere.
- **Names:** Socrates never says a prosecutor's name or a court title (the voice mispronounces them). The prosecutor fields in **Settings → The court** are labels on your screen and transcript only.

**Voice engines, honestly:**

| Engine | Cost | Sounds | Speed on a school laptop |
|---|---|---|---|
| **Phonon** (default) | free | natural; British male voices (Hugh, Spencer, Teddy…) | several times faster than real time |
| Kokoro | free | natural (George) | slower than real time on a weak laptop |
| Piper | free | plainer, clearly synthetic | fast enough for live answers |
| Browser voice | free | robotic | instant |
| ElevenLabs | paid | best | fast (a network call) |

### Optional: ElevenLabs
1. Create an account at **elevenlabs.io**, choose a plan that fits the character allowance (a full trial is a few tens of thousands of characters; check their current plans).
2. Pick a deep, older male voice in their Voice Library, add it to *My Voices*, and copy its **Voice ID**.
3. In Cloudflare → your Worker → **Settings → Variables and Secrets**, add the secret `ELEVENLABS_API_KEY`.
4. In the control panel **Settings**: Voice engine = *ElevenLabs*, paste the Voice ID, **Save**, then press **Prepare Socrates** again.

### Optional: Azure Speech (free tier, Greek accent)
1. In the Azure portal create a **Speech** service on the **Free (F0)** tier (any European region that accepts new users, for example North Europe). Open it → **Keys and Endpoint** and note one key and the region name (for example `northeurope`).
2. In Cloudflare → your Worker → **Settings → Runtime variables and secrets** (the top section), add the secret `AZURE_SPEECH_KEY`. The region is not secret and lives in `worker/wrangler.toml` (`AZURE_SPEECH_REGION`; change it there if yours differs). Press **Deploy**. Never paste the key anywhere else.
3. Check `https://socrates-trial.<your-name>.workers.dev/health`: it should now show `"ttsAzure":true`.
4. In the control panel **Settings**: Voice engine = *Azure*, **Save**, then press **Prepare Socrates** again. The default voice is `en-US-AndrewMultilingualNeural` reading English with a Greek accent (`el-GR`) at normal speed; the Worker uses `en-GB-RyanMultilingualNeural` if Andrew is refused. The **Azure voice** drop-down in Settings compares Andrew (American, accent added: the default), Ryan (British, accent added) and Nestoras (a Greek voice reading English). After switching, press **Prepare Socrates** again.
5. Azure needs the internet during the trial. Keep Phonon as the offline backup.

## 6. Check it all

1. Open the **control panel**. Press **Open projector window**, drag it onto the projector screen, click **Begin** (this allows sound and goes full screen; **F** toggles full screen).
2. In the panel: type *"Socrates, who taught you?"*, press Enter, read the reply, press **Speak**.
3. Lights at the top: Claude, Voice, Projector should be green. Mic turns green after the first time you allow the microphone.

## The microphone (and privacy)

Push-to-talk uses **Chrome's built-in speech recognition. Chrome sends the audio to Google** to turn it into text. If that is not acceptable for your students, use the typed input (type in the box) (an in-browser Whisper option, where audio never leaves the laptop, is designed for but not built yet). The AI replies are generated by Anthropic through your Worker; the Worker does not store what is said. The transcript is saved only in the browser you use and in the `.md` file you download.

## Run the evaluation (checks how good Socrates is)

Easiest, in the browser:
1. GitHub → **Settings → Secrets and variables → Actions → New repository secret**: name `ANTHROPIC_API_KEY`, value = a key (you can reuse the one from step 2).
2. **Actions → Run the Socrates evaluation (manual) → Run workflow**. It asks 44 questions, grades each reply with a second AI call, and costs about US$1 to 3 (it stops at US$5).
3. When it finishes, open the run: the summary is on the page and the full results are in the **eval-results** download. The mock-run example is `evals/results-<date>-mock.md`.

## Editing what Socrates says (no code)

On GitHub, open the file, press the pencil, edit, **Commit changes**. Wait for the green tick on the Actions tab, then press **Prepare Socrates** again so new set speeches are re-recorded.

| File | What it is |
|---|---|
| `content/persona.md` | Who Socrates is and the rules he follows |
| `content/setpieces.md` | The eight set speeches (button labels too) |
| `content/fallback-lines.md` | Quick lines and holding lines |
| `content/pronunciations.json` | How names are spoken |
| `content/name-corrections.json` | Fixes when the microphone mishears a name |
| `content/settings.json` | Defaults: model, names of the prosecutors, Worker address |

## If you ever want to try it on your own computer (optional)

```bash
npm install --ignore-scripts
ANTHROPIC_API_KEY=sk-ant-... npm run dev
```

Then open `http://localhost:5173/control.html`. The page talks to a built-in copy of the Worker. Keep the key out of every file; it lives only in that one command.

## After the trial

- In the Anthropic console **delete the API key** (or leave the spend limit low).
- Download the transcript from the control panel (**Save transcript**).
- Delete the Cloudflare Worker secrets if you will not use it again.

## Safety checklist before sharing the repository

- [ ] No file in the repository contains `sk-ant-` or an ElevenLabs key. (GitHub search: `sk-ant`.)
- [ ] `.dev.vars` and `.env` are not in the repository (they are ignored).
- [ ] The session code is not written in any file.
- [ ] The Anthropic key has a monthly spend limit.

## When something goes wrong

| What you see | What to do |
|---|---|
| Projector black | Press **Open projector window** again, click **Begin**. The preview in the panel will keep working. |
| *Claude · no connection* | Check the school Wi-Fi. Use the quick-line buttons while you fix it. |
| Voice slow | Switch to **Piper** in Settings, or use **Approve** mode so the reply is made while you read it. |
| Mic blocked | Click the padlock in Chrome's address bar → allow Microphone. Or type. |
| A reply is not right | **Discard**, or edit the text and **Speak**. In an emergency press **Esc**. |
| Everything is on fire | Press **Esc** (STOP). Socrates falls silent at once. |
