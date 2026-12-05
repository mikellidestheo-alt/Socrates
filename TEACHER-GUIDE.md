# Teacher guide: Socrates on Trial

For the teacher running the trial. No code, no technical knowledge needed.
Everything happens in the Chrome browser.

**The app:** https://mikellidestheo-alt.github.io/Socrates/
(Control panel: add `control.html` to the end of that address.)

---

## 1. What you have

Two windows, both open on **one laptop**:

| Window | Who sees it | What it does |
|---|---|---|
| **Control panel** | You, on the laptop screen | Where you talk to Socrates, approve his replies, and press STOP |
| **Projector window** | The class, on the projector | Shows Socrates speaking, with subtitles |

You press **Open projector window** in the control panel, drag the new window onto the projector, and click **Begin** on it. The two windows talk to each other inside the same browser. They cannot be on two different computers.

---

## 2. Practice mode and Live mode: the difference

| | **Practice mode** | **Live mode** |
|---|---|---|
| Who writes Socrates's answers | The app, from a small set of **canned replies** | **Claude** (an AI), writing a fresh answer to what was actually said |
| Do answers match the question? | **No.** The same few replies come back whatever you ask | **Yes.** He answers the question, in character, using Plato's and Xenophon's accounts |
| Needs internet? | No (apart from loading the page) | **Yes** |
| Costs money? | **No** | A few cents for a whole trial |
| What it is good for | Learning the buttons, testing the projector, the sound and the microphone | The real trial |
| Top-left light says | **Claude · practice** (blue) | **Claude · ready** (green) |

The voice, the face, the projector and the set speeches work **exactly the same** in both modes. Only the *thinking* differs.

**How to tell which one you are in:** look at the light at the top left of the control panel, and the blue note under the typing box ("Practice mode: replies are canned").

---

## 3. Turning on Live mode (done once per browser)

Live mode needs three things. Two are already done for this site. You do the third on each laptop you use.

1. **The site knows the Worker address.** Already set: `https://socrates-trial.mikellidestheo.workers.dev`. This is the small go-between service on Cloudflare that holds the secret AI key, so the key is never in the web page.
2. **The Worker has the AI key.** Already set on Cloudflare. To check it any time, open the Worker address with `/health` on the end. You should see `"ok":true,"chat":true`.
3. **You type your session code word into the control panel.** This is the code word you chose when you set up Cloudflare. It proves that it is you using the AI.

### Steps on the control panel

1. Open the control panel in Chrome.
2. Press **Settings** (top right).
3. In the **Claude** section:
   - **Session code:** type your code word. (It shows dots as you type.)
   - **Worker address:** this should already show `https://socrates-trial.mikellidestheo.workers.dev`. If it is empty, paste it in exactly as shown, with no space and no `/` at the end.
4. Press **Save** at the bottom of Settings.
5. Look at the top-left light. It should change to **Claude · ready** (green).

The code word is saved **in that browser only**. If you use a different browser, a different laptop, or clear the browser's data, type it again once.

### If the light is not green

| What the light says | What it means | What to do |
|---|---|---|
| **Claude · practice** | No Worker address in Settings | Paste the Worker address (step 3) and Save |
| **Claude · wrong code** | The code word does not match | Retype the code word in Settings and Save |
| **Claude · no connection** | The laptop cannot reach the Worker | Check the internet; check the address has no spaces or trailing `/` |
| **Claude · Worker has no key** | The key is missing on Cloudflare | See `SETUP.md` step 3, "Runtime variables and secrets" |
| Light is green, but a message says the **key was rejected** after you ask a question | The AI key on Cloudflare is wrong, revoked or the account has no credit | Check the key and your credit in the Anthropic console, then replace the key on Cloudflare (`SETUP.md` step 3) |

### The money side (so there are no surprises)

- Live mode uses your Anthropic account. A whole trial costs **a few cents to well under a dollar**.
- You set a **monthly spend limit** (US$10) in the Anthropic console. That is the safety net: it cannot be exceeded.
- After the project, you can delete the key in the Anthropic console, and live mode stops working until you make a new one.

---

## 4. Before the lesson

**A week before**
- [ ] Do one full rehearsal in the real room, with the real projector, speakers and microphone.
- [ ] Decide which students play the prosecutors and who plays the presiding official.
- [ ] Brief the class: speak one at a time, close to the microphone, and **wait until Socrates has finished** before the next question.

**The day before, on the laptop you will use**
1. Open the control panel in Chrome. Use the same Chrome profile on the day.
2. Check the light says **Claude · ready** (Section 3).
3. Press **Prepare Socrates** and wait for "Socrates is ready." This downloads the voice and records the set speeches. It takes a few minutes and needs the internet. You only need to do it again if you change the voice, the speed, or the wording of a speech.
4. Press **Esc** once, to feel the emergency stop.

---

## 5. On the day

### Thirty minutes before
1. Plug in power, the projector (set the display to **Extend**, not Mirror), the speakers and the microphone.
2. Open the control panel in Chrome.
3. Press **Open projector window**. Drag the window onto the projector and click **Begin**. It goes full screen and turns the sound on.
4. Check the lights at the top: **Claude, Voice, Projector** should be green. The **Mic** light turns green after you first allow the microphone.
5. Choose the **Stage of the trial**, and keep **Approve** mode on.
6. Sound check: type "Socrates, can you hear me?", press Enter, then press **Speak**. Adjust the volume. Press **Esc** to prove the stop button works.
7. Mic check: hold **Space**, say a sentence, release. Check the words are right.
8. Press **New session** so the transcript starts clean.

### Asking Socrates a question
1. Pick **Who is speaking** (a prosecutor, the jury, the presiding official, or someone else). He will look towards them and answer them.
2. **Hold the big Hold to talk button** (or hold **Space**) while the person speaks. Let go when they finish. The words appear in the box. Fix any wrong words.
3. If Claude is not ready, you can also just **type** the question and press **Enter**.
4. In **Approve** mode, Socrates's reply appears in a box for you to read. Choose:
   - **Speak** (or Ctrl+Enter): he says it.
   - **Shorter**: asks for a shorter version.
   - **Try again**: asks for a new answer.
   - **Discard**: throw it away.
   You can also edit the text before pressing Speak.
5. In **Auto** mode, replies are spoken straight away. Use it only once you trust it, and keep a finger near **Esc**.

**Socrates never says the prosecutors' or officials' names.** He says "you" and "my accusers". The names you type in Settings are labels for your own transcript only.

### The stages of the trial
Use the **Stage of the trial** menu. It tells Socrates what is happening.

| Stage | When to use it |
|---|---|
| Opening | The court is assembling |
| Defence speech | Socrates is making his defence |
| Cross-examination by prosecution | The prosecutors question him. Use the **Socrates questions …** button to let him question back |
| Questions from court / jury | The class asks questions |
| After guilty verdict: penalty | The class found him guilty and he must propose a penalty |
| After sentence: final words | The sentence has been passed |
| After acquittal | The class found him not guilty |
| Free | Open conversation |

For the verdict stages, type the result in **Note to Socrates**, for example "The class voted twelve to eight to convict."

### The set speeches (buttons on the left)
Eight prepared speeches, recorded in advance so they play instantly, with no internet needed: *Opening defence*, *The oracle at Delphi*, *Reply to the old accusers*, *The divine sign*, *The gadfly*, *Counter-proposal*, *Final words*, *Words after an acquittal*. Press one to play it.

### Quick lines (buttons on the left)
Short recorded lines for awkward moments:
- **Holding lines** buy a few seconds while he "thinks".
- **I did not catch that** for when the microphone mishears.
- **After a longer interruption** to bring him back.

### Steering without typing
- **Note to Socrates:** a hint such as "press him on piety".
- **Mood:** make him stern, amused, and so on.

### Emergency stop
Press **Esc**, or the red **STOP** button. He stops mid-word and nothing more is spoken. Then carry on with a quick line or a new question.

### If a student is upset or says something worrying
The panel shows a **red banner** and **Socrates stays silent**. Step out of the role-play and handle it as you normally would. Press **I have dealt with it** when ready to carry on.

---

## 6. If something goes wrong

| Problem | What to do |
|---|---|
| The light says practice, not ready | Section 3: check the Worker address and code word in Settings |
| Claude is slow or down | In Approve mode, press a **Quick line**, or type the reply into the box yourself and press **Speak** |
| The internet drops | Quick lines and set speeches still work. You can type replies yourself |
| Microphone not working | Type the question in the box. (The mic uses Chrome's built-in speech recognition, which needs the internet and a Google Chrome browser) |
| Voice too slow on an older laptop | **Settings → How fast is this computer? → Budget**, then **Prepare Socrates** again |
| Projector window lost or black | Press **Open projector window** again, then **Begin** |
| Picture shows old content after an update | Press **Ctrl+Shift+R** to refresh |
| A name is said wrongly | **Voice audition → Names**: hear it, fix the spelling, Save, then **Prepare Socrates** again |
| Socrates is facing the wrong way for the class | **Settings → Mirror his gaze** |

---

## 7. After the trial
1. Press **Save transcript (.md)** and keep the file. It has the times, who spoke, his mood and any flags.
2. Press **Esc** and close the projector window.
3. If you will not use it again, delete the key in the Anthropic console.

---

## 8. Privacy, in plain words
- The **microphone** uses Chrome's built-in speech recognition, which sends the **audio to Google** to turn it into text. If that is not acceptable for your students, use the typed box instead.
- **What was said** is sent as text to Anthropic (the AI) through your Worker. The Worker does not store it.
- The **transcript** is saved only in your browser and in the file you download.
- Nothing secret is stored in the app's files. The AI key lives only on Cloudflare, and the code word only in your browser.

---

## 9. More help
- Full set-up steps (accounts, keys, Cloudflare): `SETUP.md`
- One-page checklist for the day: `RUN-OF-SHOW.md`
- Changing what Socrates says (persona, speeches, quick lines): the "Editing what Socrates says" section in `SETUP.md`
