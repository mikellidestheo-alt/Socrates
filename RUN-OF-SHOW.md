# Run of show: Socrates on Trial

One page for you on the day. Plain steps; nothing here needs code.

## A week before

- [ ] Set-up finished (see `SETUP.md`); the control panel's Claude light is green.
- [ ] Do a full rehearsal in the real room with the real PA and projector.
- [ ] Decide which students play the prosecutors and who plays the presiding official. Type their names in **Settings → The court** if you want them on your transcript. Socrates never says these names; he says "you" and "my accusers".
- [ ] Brief the class: speak **one at a time**, close to the microphone, and **wait until Socrates has finished** before the next question.
- [ ] Read `content/persona.md` and the eight speeches in `content/setpieces.md`. Edit anything you want different.
- [ ] Run the evaluation (SETUP.md) and read the "Replies to look at first" list.

## The day before

- [ ] Charge the laptop. Use the same Chrome profile you will use on the day.
- [ ] Open the control panel, press **Prepare Socrates**, wait for "Socrates is ready."
- [ ] Press **Esc** and **Space** once each to feel them. Press **Save transcript** to confirm downloads work.
- [ ] Put a printed copy of the quick-line buttons list beside the laptop.

## Thirty minutes before

1. Plug in power, the projector (extend the display, do not mirror), the PA, and the microphone you will speak into.
2. Open `https://mikellidestheo-alt.github.io/Socrates/control.html` in Chrome on the laptop.
3. **Open projector window**, click **Begin**, drag it to the projector, then press **Full screen** (top right, or **F**). To move it again, move the mouse and press **Exit full screen**. If the picture is mirrored from where Socrates should look, tick *Mirror his gaze* in Settings.
4. Press **Prepare Socrates** (or check it still says ready).
5. Set the **Stage of the trial**, **Who is speaking** and keep **Approve** mode on.
6. Sound check: type *"Socrates, can you hear me?"* → **Speak**. Adjust the PA volume. Press **Esc** to prove the stop button works.
7. Mic check: hold **Space**, say a sentence, release. If the words are right, you are set. Turn the **Mic** light green.
8. Clear the transcript with **New session** so the record starts clean.

## During the trial

**Each exchange**

1. Pick who is speaking (prosecutor / jury / presiding official) so he looks at them and answers them.
2. **Hold Space** (or the big button) while the person speaks into your microphone; release when they finish. Check the words appear correctly.
3. Approve mode: read Socrates's reply as it appears. Edit it if needed. Press **Speak** (**Ctrl+Enter**). If it is poor, **Try again** or **Shorter** or **Discard**.
4. Auto mode (when you trust it): the reply is spoken straight away. Watch the transcript and be ready for **Esc**.

**Stages (the *Stage of the trial* menu)**

| Stage | Typical use |
|---|---|
| Opening | Court assembles. Use the *Opening defence* set speech if you want the full scene. |
| Defence speech | Set speeches: oracle, old accusers, daimonion, gadfly. |
| Cross-examination | Prosecutors question him; use **Socrates questions the prosecutor** to turn the tables. |
| Questions from court / jury | The class asks. |
| After guilty verdict: penalty | Set speech *Penalty*. Use the **Note to Socrates** box for the vote count, e.g. "The class voted twelve to eight to convict." |
| After sentence: final words | Set speech *Final words*. |
| After acquittal | Set speech *Acquittal*. |
| Free | Open conversation. |

**Quick lines** (left column) cover awkward moments: *holding lines* buy a few seconds; *I did not catch that*; *after a longer interruption*.

**The notes box and mood override** let you steer a reply without typing it: e.g. Note: "press him on piety", Mood: stern.

**If a student is rude or off topic:** Socrates handles it in character and the reply is flagged ⚑ in the transcript. You do not need to do anything.

**If a student seems genuinely upset, or says something that sounds like a real concern:** the panel shows a red banner, **Socrates stays silent**, and the moment is flagged in the transcript. Step out of the role-play and handle it as you normally would. Press **I have dealt with it** when you are ready to continue.

**Emergency stop:** **Esc**, or the red **STOP** button. He stops mid-word, the picture fades to idle, nothing more is spoken. Then carry on with a quick line or a new question.

## If something fails

| Problem | Do this |
|---|---|
| Claude is slow or down | Socrates says a holding line by himself in Auto mode. In Approve mode, press a **Quick line**, or type the reply into the review box yourself and press **Speak**. |
| Internet drops | Quick lines and set speeches still work (they are recorded). Typing replies yourself still works. |
| Voice too slow | **Settings → How fast is this computer? → Budget** (then Prepare Socrates again), or Approve mode, or **Voice engine → Piper**. |
| Mic not working | Type the question in the box. |
| Projector window lost | **Open projector window** again, click **Begin**. |
| Wrong name heard ("Melitus") | It is corrected automatically for the main names; fix the text before sending if not. |
| Laptop hot or choppy picture | The picture lowers its own quality to stay smooth. Close other tabs. |

## After

1. **Save transcript (.md)** and keep the file for assessment (it has timestamps, who spoke, mood, and flags).
2. Press **Esc**, close the projector window.
3. In the Anthropic console, delete the API key if you will not use it again.
4. Note anything that went wrong in `PROGRESS.md` or tell me, and I can fix it for next time.
