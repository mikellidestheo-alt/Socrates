import { content } from "../shared/content.ts";
import { fillPlaceholders } from "../shared/parse.ts";
import { splitSentences } from "../shared/sentences.ts";
import { parseHead, stripTags } from "../shared/tags.ts";
import type { Settings } from "../shared/types.ts";
import type { LlmSelector } from "./llm/index.ts";
import type { TtsEngine } from "./tts/index.ts";

export interface WarmStatus {
  phase: "idle" | "voice" | "render" | "claude" | "done" | "error";
  text: string;
  pct: number;
  lines: string[];
  /** set when this computer is too slow for the chosen voice */
  advice?: "phonon" | "elevenlabs";
}

export interface WarmSummary { at: string; rendered: number; skipped: number; rtf: number | null; provider: string; claude: string }

/** "Prepare Socrates": load the voice, pre-render every set speech and quick line, warm Claude's prompt cache. */
export class Warmup {
  private tts: TtsEngine;
  private llm: LlmSelector;
  private getSettings: () => Settings;
  running = false;
  private stopRequested = false;
  cancel() { this.stopRequested = true; }
  last: WarmSummary | null = null;

  constructor(tts: TtsEngine, llm: LlmSelector, getSettings: () => Settings) {
    this.tts = tts; this.llm = llm; this.getSettings = getSettings;
    try { this.last = JSON.parse(localStorage.getItem("socrates.warm") ?? "null"); } catch { /* none */ }
  }

  /** Every sentence that should be ready in advance, with placeholders filled for the given prosecutor. */
  sentences(prosecutor: string, presiding: string): string[] {
    const vars = { prosecutor, presiding };
    const out = new Set<string>();
    // Quick lines first (they are the safety net), then the set speeches in the order of the trial.
    for (const g of content.fallbacks) for (const l of g.lines) for (const s of splitSentences(fillPlaceholders(l.text, vars))) out.add(s);
    for (const sp of content.setpieces) for (const p of sp.paragraphs) for (const s of splitSentences(stripTags(parseHead(fillPlaceholders(p, vars)).rest))) out.add(s);
    return [...out];
  }

  async run(onStatus: (s: WarmStatus) => void): Promise<WarmSummary | null> {
    if (this.running) return null;
    this.running = true; this.stopRequested = false;
    const st: WarmStatus = { phase: "voice", text: "Loading the voice…", pct: 0, lines: [] };
    const push = () => onStatus({ ...st, lines: [...st.lines] });
    const s = this.getSettings();
    let rendered = 0, skipped = 0, rtfSum = 0, rtfN = 0;
    try {
      push();
      await this.tts.init((p) => { st.text = p.status; st.pct = Math.round((p.pct ?? 0) * 0.3); push(); });
      st.lines.push(this.tts.active.kind === "pcm" ? `Voice loaded: ${this.tts.active.label}.` : "Browser voice: nothing to load.");
      if (this.tts.activeId === "kokoro" && this.tts.kokoro.loadInfo) {
        const li = this.tts.kokoro.loadInfo;
        st.lines.push(`Kokoro is running on the ${li.device === "webgpu" ? "graphics chip (WebGPU)" : "processor"}, ${li.dtype}, loaded in ${(li.loadMs / 1000).toFixed(1)} s.${li.note ? " " + li.note : ""}`);
      }

      if (this.tts.active.kind === "pcm") {
        st.phase = "render";
        const list = this.sentences(s.roles.prosecutors[0] ?? "Meletus", s.roles.presidingTitle);
        const t0 = performance.now(); let made = 0;
        for (let i = 0; i < list.length; i++) {
          if (this.stopRequested) { if (!st.advice) st.lines.push(`Stopped after ${i} of ${list.length}. Press the button again to carry on where it left off.`); break; }
          const eta = made >= 2 ? Math.round(((performance.now() - t0) / made) * (list.length - i) / 60000) : 0;
          st.text = `Recording the set speeches and quick lines… ${i + 1} of ${list.length}${eta ? `, about ${eta} min left` : ""}`;
          st.pct = 30 + Math.round((60 * i) / list.length);
          push();
          if (await this.tts.isCached(list[i])) { skipped++; continue; }
          const p = await this.tts.prepare(list[i]);
          rendered++; made++;
          const dur = p.pcm.length / p.sampleRate;
          if (dur > 0.5 && !p.cached) { rtfSum += p.ms / 1000 / dur; rtfN++; }
          // Slow computer: find out after three sentences instead of making the teacher wait half an hour.
          if (rtfN === 3 && rtfSum / rtfN > 1.5 && ["kokoro", "piper", "phonon"].includes(this.tts.activeId) && !(this.getSettings().performance === "budget" && this.tts.activeId === "kokoro")) {
            st.advice = this.tts.activeId === "phonon" ? "elevenlabs" : "phonon";
            const name = { kokoro: "Kokoro", piper: "Piper", phonon: "Phonon" }[this.tts.activeId as "kokoro"];
            st.lines.push(`This computer makes speech at ${(rtfSum / rtfN).toFixed(1)}× its own length. That is too slow for ${name}.`);
            this.stopRequested = true;
          }
        }
        st.lines.push(`Recorded ${rendered} sentences${skipped ? ` (${skipped} were already ready)` : ""}.`);
        if (rtfN) {
          const rtf = rtfSum / rtfN;
          st.lines.push(`Voice speed: speech takes ${rtf.toFixed(2)}× its own length to make${rtf > 1 ? ". Live answers will start after a pause. Use Approve mode, or switch to Phonon or ElevenLabs for faster answers." : ". That is fast enough for live answers."}`);
        }
      }

      const stopped = this.stopRequested && !st.advice;
      st.phase = "claude"; st.text = "Warming up Claude…"; st.pct = 92; push();
      let claude = "Practice mode (no Claude)";
      if (!this.llm.practice) {
        const r = await this.llm.provider().warm({ system: content.systemPrompt, messages: [], model: s.model, maxTokens: 0, effort: s.effort, thinking: s.thinking });
        claude = r.message; st.lines.push(r.message);
      } else st.lines.push("Practice mode: replies are canned. Add the Worker address in Settings to use Claude.");

      const summary: WarmSummary = { at: new Date().toISOString(), rendered, skipped, rtf: rtfN ? rtfSum / rtfN : null, provider: this.tts.activeId, claude };
      this.last = summary;
      localStorage.setItem("socrates.warm", JSON.stringify(summary));
      st.phase = "done"; st.text = st.advice ? "Socrates needs a faster voice on this computer." : stopped ? "Stopped. Quick lines and set speeches recorded so far are kept." : "Socrates is ready."; st.pct = 100; push();
      return summary;
    } catch (e) {
      st.phase = "error"; st.text = `Could not finish: ${(e as Error).message}`; push();
      return null;
    } finally { this.running = false; }
  }
}
