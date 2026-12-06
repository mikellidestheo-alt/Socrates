import type { ReplyTag } from "../shared/types.ts";
import type { TtsEngine, Prepared } from "./tts/index.ts";
import type { StageLink } from "./stagelink.ts";

interface Item { text: string; tag: ReplyTag; idx: number; prep?: Prepared; err?: Error; spoke?: boolean }

export interface PipelineEvents {
  /** a sentence started playing (text for the transcript highlight) */
  onSpeakingStart(): void;
  onDone(): void;
  onError(message: string): void;
  onWaiting(waiting: boolean): void;
}

const CHARS_PER_SECOND = 14; // typical speech rate, used to guess how much audio is still to come

/**
 * Turns sentences into speech on the projector: synthesises them one at a time, builds the mouth track,
 * and starts playback only when it can run without gaps given how fast the voice engine is.
 */
export class SpeechPipeline {
  private tts: TtsEngine;
  private link: StageLink;
  private ev: PipelineEvents;
  private items: Item[] = [];
  private chain: Promise<void> = Promise.resolve();
  private gen = 0;
  private started = false;
  private finished = false;
  private sent = 0;
  private abort = new AbortController();
  private rtf = 0;
  private beganAt = 0;
  private liveRunning = false;
  private liveTimer: number | undefined;
  private doneFired = false;
  active = false;
  /** play whatever is ready at once (used for a recorded holding line that covers a slow voice) */
  eager = false;

  constructor(tts: TtsEngine, link: StageLink, ev: PipelineEvents) { this.tts = tts; this.link = link; this.ev = ev; }

  begin() {
    this.reset();
    this.active = true;
    this.eager = false;
    this.beganAt = performance.now();
    this.doneFired = false;
  }

  add(text: string, tag: ReplyTag) {
    const t = text.trim();
    if (!t || !this.active) return;
    const it: Item = { text: t, tag, idx: this.items.length };
    this.items.push(it);
    if (this.tts.active.kind === "pcm") {
      const gen = this.gen;
      const run = async () => {
        if (gen !== this.gen) return;
        try {
          const p = await this.tts.prepare(it.text, this.abort.signal);
          if (gen !== this.gen) return;
          it.prep = p;
          if (!p.cached) {
            const dur = p.pcm.length / p.sampleRate;
            if (dur > 0.3) { const r = p.ms / 1000 / dur; this.rtf = this.rtf ? this.rtf * 0.5 + r * 0.5 : r; }
          }
        } catch (e) {
          if (gen !== this.gen || (e as Error).name === "AbortError") return;
          it.err = e as Error;
          this.ev.onError(`The voice could not speak a sentence: ${(e as Error).message}`);
        }
        this.pump();
      };
      // a server voice fetches every sentence at once; a voice on this computer works one at a time
      if (this.tts.active.parallel) void run();
      else this.chain = this.chain.then(run);
    } else {
      this.pump();
    }
  }

  finish() { this.finished = true; this.pump(); }

  /** Called when the projector reports it has nothing left to play. */
  stageIdle() {
    if (this.started && this.finished && this.sent >= this.items.length) this.complete();
  }

  private complete() {
    if (this.doneFired) return;
    this.doneFired = true;
    this.active = false;
    this.ev.onDone();
  }

  private readyPrefix(): Item[] {
    const out: Item[] = [];
    for (const it of this.items) { if (it.prep) out.push(it); else if (it.err) continue; else break; }
    return out;
  }

  private shouldStart(): boolean {
    if (this.started) return true;
    const ready = this.readyPrefix();
    if (ready.length === 0) return false;
    const unready = this.items.filter((i) => !i.prep && !i.err);
    if (this.finished && unready.length === 0) return true;
    if (this.eager) return true;
    if (this.tts.active.parallel) return true;   // the rest is already being fetched alongside
    const rtf = this.rtf || 0.6;
    if (rtf <= 0.8) return true; // the voice keeps ahead of itself
    const readySec = ready.reduce((n, i) => n + i.prep!.pcm.length / i.prep!.sampleRate, 0);
    const remaining = unready.reduce((n, i) => n + i.text.length / CHARS_PER_SECOND, 0) + (this.finished ? 0 : 5);
    if (readySec >= rtf * remaining) return true;
    return performance.now() - this.beganAt > 30000; // never wait forever
  }

  private pump() {
    if (!this.active) return;
    if (this.tts.active.kind === "live") { this.pumpLive(); return; }
    if (!this.shouldStart()) { this.ev.onWaiting(true); return; }
    this.ev.onWaiting(false);
    if (!this.started) { this.started = true; this.ev.onSpeakingStart(); }
    while (this.sent < this.items.length) {
      const it = this.items[this.sent];
      if (!it.prep && !it.err) break;
      this.sent++;
      if (it.err) continue;
      this.link.send({ t: "speak", id: `${this.gen}-${it.idx}`, pcm: it.prep!.pcm, sampleRate: it.prep!.sampleRate, track: it.prep!.track, text: it.text, mood: it.tag.mood, gaze: it.tag.gaze });
    }
    if (this.finished && this.sent >= this.items.length && this.items.every((i) => i.err)) this.complete(); // nothing could be voiced
  }

  // ───────── browser voices: audio plays here, the mouth is driven procedurally ─────────
  private pumpLive() {
    if (this.liveRunning) return;
    this.liveRunning = true;
    this.started = true;
    this.ev.onSpeakingStart();
    const gen = this.gen;
    const provider = this.tts.browser;
    const run = async () => {
      let i = 0;
      let energy = 0;
      this.liveTimer = window.setInterval(() => { energy *= 0.78; this.link.send({ t: "mouth", energy: Math.max(0.28, energy) }); }, 90);
      while (gen === this.gen) {
        if (i < this.items.length) {
          const it = this.items[i++];
          this.link.send({ t: "look", mood: it.tag.mood, gaze: it.tag.gaze });
          this.link.send({ t: "subtitle", text: it.text });
          await new Promise<void>((res) => provider.speak(this.tts.respell(it.text), { onStart: () => { energy = 0.8; }, onBoundary: () => { energy = 1; }, onEnd: () => res(), onError: () => res() }));
        } else if (this.finished) break;
        else await new Promise((r) => setTimeout(r, 60));
      }
      window.clearInterval(this.liveTimer);
      if (gen === this.gen) { this.link.send({ t: "mouth", energy: -1 }); this.link.send({ t: "subtitle", text: "" }); this.sent = this.items.length; this.liveRunning = false; this.complete(); }
    };
    void run();
  }

  progress() { return { ready: this.items.filter((i) => i.prep).length, total: this.items.length }; }

  /** Drop everything (kill switch, discard, new turn). */
  reset() {
    this.gen++;
    this.abort.abort();
    this.abort = new AbortController();
    this.items = []; this.chain = Promise.resolve(); this.started = false; this.finished = false; this.sent = 0;
    this.active = false; this.liveRunning = false; this.rtf = this.rtf; // keep the speed estimate
    window.clearInterval(this.liveTimer);
    if (this.tts.browser.ready) this.tts.browser.cancel();
    this.ev.onWaiting(false);
  }
}
