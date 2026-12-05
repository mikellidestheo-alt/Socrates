import { content } from "../shared/content.ts";
import { correctNames } from "../shared/names.ts";
import { buildDirective, userTurnText, type TurnInfo } from "../shared/prompt.ts";
import { fillPlaceholders } from "../shared/parse.ts";
import { SentenceSplitter, splitSentences } from "../shared/sentences.ts";
import { DEFAULT_TAG, looksLikeSafeguardConcern, parseHead, stripTags } from "../shared/tags.ts";
import type { ChatTurn, InputType, Mood, PhaseId, ReplyLength, ReplyTag, Settings, SpeakerKind } from "../shared/types.ts";
import { ChatError, type ChatCall, type ChatProvider } from "./llm/types.ts";
import { SpeechPipeline } from "./pipeline.ts";
import type { Session, Turn } from "./session.ts";
import type { StageLink } from "./stagelink.ts";
import type { TtsEngine } from "./tts/index.ts";

export type OState = "idle" | "listening" | "thinking" | "review" | "speaking";
export type LlmHealth = "unknown" | "ok" | "slow" | "error" | "practice";

export interface Exchange {
  userText: string;
  heard?: string;
  speaker: SpeakerKind;
  speakerName: string;
  inputType: InputType;
  length: ReplyLength;
  userTurnId: number;
  userContent: string;
}

export interface Draft {
  text: string;
  tag: ReplyTag;
  streaming: boolean;
  turnId: number;
  ex: Exchange;
  presynth: { ready: number; total: number };
  heldForReview: boolean;
}

export interface Metrics { at: number; mode: string; provider: string; firstTokenMs: number; firstSentenceMs: number; firstAudioMs: number; model: string; cached?: boolean }

export interface Deps {
  settings: () => Settings;
  session: Session;
  tts: TtsEngine;
  link: StageLink;
  llm: () => ChatProvider;
}

export class Orchestrator {
  state: OState = "idle";
  mode: "approve" | "auto";
  phase: PhaseId;
  speaker: SpeakerKind = "prosecutor";
  prosecutorIndex = 0;
  inputType: InputType = "question";
  length: ReplyLength;
  moodOverride: Mood | "" = "";
  note = "";
  draft: Draft | null = null;
  llmHealth: LlmHealth = "unknown";
  waitingForVoice = false;
  alert: { ts: number; text: string; source: "model" | "keywords" } | null = null;
  notices: Array<{ ts: number; level: "info" | "warn" | "error"; text: string }> = [];
  metrics: Metrics[] = [];

  onChange: () => void = () => {};

  private d: Deps;
  private pipeline: SpeechPipeline;
  private inflight: AbortController | null = null;
  private genId = 0;
  private presynthChain: Promise<void> = Promise.resolve();
  private lastHolding = -1;
  private tAudioStart = 0;
  private metricsPending: Partial<Metrics> | null = null;

  constructor(d: Deps) {
    this.d = d;
    const s = d.settings();
    this.mode = s.defaultMode; this.phase = s.defaultPhase; this.length = s.replyLength;
    this.pipeline = new SpeechPipeline(d.tts, d.link, {
      onSpeakingStart: () => { this.setState("speaking"); },
      onDone: () => this.finishSpeaking(),
      onError: (m) => this.notice("error", m),
      onWaiting: (w) => { if (this.waitingForVoice !== w) { this.waitingForVoice = w; this.onChange(); } },
    });
    d.link.onFrom((m) => {
      if (m.t === "start") this.audioStarted();
      else if (m.t === "idle") this.pipeline.stageIdle();
    });
  }

  // ───────── small helpers ─────────
  get settings() { return this.d.settings(); }
  get roles() { return this.settings.roles; }
  get prosecutorName() { return this.roles.prosecutors[this.prosecutorIndex] ?? this.roles.prosecutors[0] ?? "the prosecutor"; }
  get busy() { return this.state === "thinking" || this.state === "speaking"; }

  notice(level: "info" | "warn" | "error", text: string) {
    this.notices.push({ ts: Date.now(), level, text });
    if (this.notices.length > 40) this.notices.shift();
    this.onChange();
  }
  private setState(s: OState) { this.state = s; this.onChange(); }
  private gazeForSpeaker(): "prosecutor" | "jury" | "presiding" { return this.speaker === "prosecutor" ? "prosecutor" : this.speaker === "presiding" ? "presiding" : "jury"; }

  setPhase(p: PhaseId) {
    this.phase = p;
    this.d.session.add({ kind: "event", phase: p, text: `Phase changed.` });
    this.onChange();
  }

  // ───────── listening ─────────
  canListen(): { ok: boolean; why?: string } {
    if (this.state === "speaking") return { ok: false, why: "Socrates is speaking. Press Esc to stop him, or wait until he finishes." };
    if (this.state === "thinking") return { ok: false, why: "Socrates is still thinking. Wait for the reply, or press Esc." };
    if (this.state === "review") return { ok: false, why: "Approve or discard the current reply first." };
    return { ok: true };
  }
  listeningStarted() { this.setState("listening"); this.d.link.send({ t: "state", state: "listening", gaze: this.gazeForSpeaker() }); }
  listeningStopped() { if (this.state === "listening") { this.setState("idle"); this.d.link.send({ t: "state", state: "idle" }); } }

  // ───────── a spoken or typed turn ─────────
  async submit(raw: string, opts: { fromSpeech?: boolean; inputType?: InputType } = {}) {
    const inputType = opts.inputType ?? this.inputType;
    const heard = raw.trim();
    if (this.busy) { this.notice("warn", "Socrates is busy. Press Esc to stop him first."); return; }
    if (this.state === "review") this.discard();
    if (inputType !== "cross-examine" && !heard) { this.notice("info", "Nothing to send."); return; }
    const text = inputType === "cross-examine" ? "" : correctNames(heard, content.names);
    let forceReview = false;
    if (inputType !== "cross-examine" && looksLikeSafeguardConcern(heard)) {
      this.alert = { ts: Date.now(), text: heard, source: "keywords" };
      forceReview = true;
      this.notice("warn", "That may be a real concern, not part of the trial. Socrates will not speak until you decide.");
    }
    const speakerName = this.speaker === "prosecutor" ? this.prosecutorName : this.speaker === "presiding" ? this.roles.presidingTitle : "";
    const turn = this.d.session.add({
      kind: "user", phase: this.phase, text: inputType === "cross-examine" ? "(Socrates questions the prosecutor)" : text,
      speaker: this.speaker, speakerName, heard: opts.fromSpeech && heard !== text ? heard : undefined, inputType,
    });
    const ex: Exchange = { userText: text, heard, speaker: this.speaker, speakerName, inputType, length: this.effectiveLength(), userTurnId: turn.id, userContent: userTurnText(text, inputType) };
    await this.generate(ex, 1, forceReview);
  }

  /** Budget mode keeps answers short: the wait is proportional to the length. */
  get budget() { return this.settings.performance === "budget" && this.d.tts.active.kind === "pcm"; }
  private effectiveLength(): ReplyLength { return this.budget ? "short" : this.length; }

  async crossExamine() { await this.submit("", { inputType: "cross-examine" }); }

  private info(ex: Exchange): TurnInfo {
    return { phase: this.phase, speaker: ex.speaker, inputType: ex.inputType, length: ex.length, roles: this.roles, prosecutorName: ex.speaker === "prosecutor" ? ex.speakerName : this.prosecutorName, plain: this.settings.plainAnswers, moodOverride: this.moodOverride, note: this.note };
  }

  // ───────── generation ─────────
  private async generate(ex: Exchange, attempt: 1 | 2, forceReview = false): Promise<void> {
    const s = this.settings;
    const llm = this.d.llm();
    const myGen = ++this.genId;
    const ac = new AbortController();
    this.inflight = ac;
    const reviewFirst = this.mode === "approve" || forceReview;
    this.setState("thinking");
    this.d.link.send({ t: "state", state: "thinking", gaze: "down" });

    const messages: ChatTurn[] = [...this.d.session.history, { role: "user", content: ex.userContent }, { role: "system", content: buildDirective(this.info(ex)) }];
    const call: ChatCall = { system: content.systemPrompt, messages, model: s.model, maxTokens: s.maxTokens[ex.length], effort: s.effort, thinking: s.thinking };
    const tTurn = performance.now();
    this.tAudioStart = tTurn;
    this.metricsPending = { at: Date.now(), mode: this.mode, provider: llm.id, model: s.model };

    const draft: Draft = { text: "", tag: { ...DEFAULT_TAG, gaze: this.gazeForSpeaker() }, streaming: true, turnId: 0, ex, presynth: { ready: 0, total: 0 }, heldForReview: reviewFirst };
    this.draft = draft;
    const sentences: string[] = [];
    const splitter = this.budget ? new SentenceSplitter({ firstChunkMax: 60, minLen: 12 }) : new SentenceSplitter();
    let raw = "", emitted = 0, tagResolved = false, firstTokenAt = 0, firstSentenceAt = 0, stop = false, timedOut = false;
    const ft = window.setTimeout(() => { if (!firstTokenAt) { timedOut = true; ac.abort(); } }, s.firstTokenTimeoutMs);
    if (!reviewFirst && !this.pipeline.active) this.pipeline.begin();
    if (!reviewFirst && attempt === 1) {
      // Slow-model insurance: if nothing arrives within the timeout the holding line covers the silence.
    }

    // Budget mode: choose a holding line that is already recorded, so it starts at once.
    const coverIdx = this.budget && !reviewFirst && attempt === 1 ? await this.cachedHolding() : -1;
    if (myGen !== this.genId) return;

    const onSentence = (sentence: string) => {
      const clean = stripTags(sentence);
      if (!clean) return;
      if (!firstSentenceAt) firstSentenceAt = performance.now();
      sentences.push(clean);
      draft.text = sentences.join(" ");
      if (reviewFirst) this.presynth(clean);
      else this.pipeline.add(clean, draft.tag);
      this.onChange();
    };

    const process = () => {
      const head = parseHead(raw, draft.tag);
      if (!head.resolved) return;
      if (!tagResolved) {
        tagResolved = true;
        draft.tag = { ...head.tag, mood: this.moodOverride || head.tag.mood };
        if (draft.tag.safeguard) { stop = true; ac.abort(); return; }
        this.d.link.send({ t: "look", mood: draft.tag.mood, gaze: draft.tag.gaze });
        // Slow computer: a recorded line covers the time the answer takes to make (never for a safeguarding stop).
        if (coverIdx >= 0) { this.pipeline.eager = true; this.holdingLine("holding", coverIdx); this.setState("speaking"); }
      }
      const body = head.rest;
      const delta = body.slice(emitted);
      emitted = body.length;
      for (const s2 of splitter.push(delta)) onSentence(s2);
    };

    try {
      const res = await llm.stream(call, (chunk) => {
        if (myGen !== this.genId) return;
        if (!firstTokenAt) { firstTokenAt = performance.now(); window.clearTimeout(ft); this.llmHealth = llm.id === "mock" ? "practice" : "ok"; }
        raw += chunk;
        process();
      }, ac.signal);
      window.clearTimeout(ft);
      if (myGen !== this.genId) return;
      if (stop || draft.tag.safeguard) return this.handleSafeguard(ex, "model");
      process();
      for (const s2 of splitter.flush()) onSentence(s2);
      if (res.stop === "refusal") return this.failTurn(ex, attempt, `Claude declined to answer${res.refusalCategory ? ` (${res.refusalCategory})` : ""}.`, reviewFirst, false);
      if (!sentences.length) return this.failTurn(ex, attempt, "Claude sent an empty reply.", reviewFirst, true);

      // success: commit to the conversation Claude sees
      draft.streaming = false;
      const tagText = tagToString(draft.tag);
      this.d.session.history.push({ role: "user", content: ex.userContent }, { role: "system", content: buildDirective(this.info(ex)) }, { role: "assistant", content: `${tagText} ${draft.text}` });
      const turn = this.d.session.add({
        kind: "socrates", phase: this.phase, text: draft.text, tag: draft.tag, flags: draft.tag.flags, model: res.model, usage: res.usage,
        latencyMs: Math.round(firstSentenceAt ? firstSentenceAt - tTurn : performance.now() - tTurn),
      });
      draft.turnId = turn.id;
      if (draft.tag.flags.length) this.notice("warn", `Flagged: ${draft.tag.flags.join(", ")}.`);
      Object.assign(this.metricsPending ?? {}, { firstTokenMs: Math.round(firstTokenAt - tTurn), firstSentenceMs: Math.round((firstSentenceAt || performance.now()) - tTurn) });
      this.tAudioStart = tTurn;
      if (reviewFirst) { this.setState("review"); this.d.link.send({ t: "state", state: "idle" }); }
      else { this.pipeline.finish(); this.d.session.save(); }
    } catch (err) {
      window.clearTimeout(ft);
      if (myGen !== this.genId) return;
      const aborted = (err as Error).name === "AbortError";
      if (stop) return this.handleSafeguard(ex, "model");
      if (aborted && !timedOut) return; // kill switch
      const ce = err instanceof ChatError ? err : new ChatError(timedOut ? "timeout" : "network", timedOut ? "Claude was too slow to start." : "Network problem.", true);
      this.failTurn(ex, attempt, ce.message, reviewFirst, ce.retryable || timedOut);
    }
  }

  private async failTurn(ex: Exchange, attempt: 1 | 2, message: string, reviewFirst: boolean, retryable: boolean) {
    this.llmHealth = attempt === 1 && retryable ? "slow" : "error";
    if (attempt === 1 && retryable) {
      this.notice("warn", `${message} Trying once more.`);
      if (!reviewFirst) this.holdingLine("holding");
      return this.generate(ex, 2, reviewFirst && this.mode !== "approve");
    }
    this.notice("error", `${message} Use a quick line, or type the reply yourself.`);
    this.draft = null;
    if (!reviewFirst) { this.holdingLine("not-caught"); this.pipeline.finish(); }
    else this.setState("idle");
    this.d.link.send({ t: "state", state: "idle" });
    this.onChange();
  }

  /** Warms the voice cache while the teacher reads, so approval is instant. */
  private presynth(sentence: string) {
    if (this.d.tts.active.kind !== "pcm") return;
    const d = this.draft;
    if (d) d.presynth.total++;
    this.presynthChain = this.presynthChain.then(async () => {
      try { await this.d.tts.prepare(sentence); } catch { /* ignored: the pipeline retries on approval */ }
      if (d) { d.presynth.ready++; this.onChange(); }
    });
  }

  // ───────── review ─────────
  approve(editedText: string) {
    const d = this.draft;
    if (!d || this.state !== "review") return;
    const text = stripTags(editedText).trim();
    if (!text) return this.discard();
    d.text = text; d.heldForReview = false;
    this.d.session.update(d.turnId, { text, tag: d.tag });
    const h = this.d.session.history;
    for (let i = h.length - 1; i >= 0; i--) if (h[i].role === "assistant") { h[i] = { role: "assistant", content: `${tagToString(d.tag)} ${text}` }; break; }
    this.d.session.save();
    this.tAudioStart = performance.now();
    this.d.link.send({ t: "look", mood: d.tag.mood, gaze: d.tag.gaze });
    this.pipeline.begin();
    for (const s of splitSentences(text)) this.pipeline.add(s, d.tag);
    this.pipeline.finish();
    this.setState("speaking");
  }

  discard() {
    const d = this.draft;
    if (!d) return;
    this.genId++; this.inflight?.abort();
    if (d.turnId) {
      this.d.session.update(d.turnId, { discarded: true });
      const h = this.d.session.history;
      // remove the user / directive / assistant triple committed for this reply
      for (let i = h.length - 1; i >= 0; i--) if (h[i].role === "assistant") { h.splice(Math.max(0, i - 2), 3); break; }
      this.d.session.save();
    }
    this.pipeline.reset();
    this.draft = null;
    this.setState("idle");
    this.d.link.send({ t: "state", state: "idle" });
  }

  /** Same question, new answer; optionally shorter. */
  async regenerate(shorter = false) {
    const d = this.draft;
    if (!d || this.state !== "review") return;
    const ex = { ...d.ex, length: shorter ? "short" as ReplyLength : d.ex.length };
    const turnId = d.turnId;
    this.discard();
    if (turnId) this.d.session.update(d.ex.userTurnId, {});
    await this.generate(ex, 1, true);
  }

  // ───────── set speeches and quick lines ─────────
  playSetPiece(id: string) {
    const sp = content.setpieces.find((s) => s.id === id);
    if (!sp) return;
    if (this.busy) { this.notice("warn", "Socrates is busy. Press Esc first."); return; }
    if (this.state === "review") this.discard();
    const vars = { prosecutor: this.prosecutorName, presiding: this.roles.presidingTitle };
    this.pipeline.begin();
    const texts: string[] = [];
    let firstTag: ReplyTag | null = null;
    for (const para of sp.paragraphs) {
      const head = parseHead(fillPlaceholders(para, vars), DEFAULT_TAG);
      const tag: ReplyTag = head.hadTag ? head.tag : (firstTag ?? DEFAULT_TAG);
      if (!firstTag) firstTag = tag;
      texts.push(head.rest);
      for (const s of splitSentences(stripTags(head.rest))) this.pipeline.add(s, tag);
    }
    this.pipeline.finish();
    const full = texts.join(" ");
    this.d.session.add({ kind: "setpiece", phase: this.phase, text: `${sp.label}: ${stripTags(full)}`, tag: firstTag ?? DEFAULT_TAG });
    const h = this.d.session.history;
    h.push({ role: "user", content: `(Socrates delivers his prepared speech: ${sp.label}.)` }, { role: "assistant", content: `${tagToString(firstTag ?? DEFAULT_TAG)} ${stripTags(full)}` });
    this.d.session.save();
    this.tAudioStart = performance.now();
    this.d.link.send({ t: "look", mood: (firstTag ?? DEFAULT_TAG).mood, gaze: (firstTag ?? DEFAULT_TAG).gaze });
    this.setState("speaking");
  }

  playFallback(group: string, index?: number) {
    const g = content.fallbacks.find((x) => x.id === group);
    if (!g || !g.lines.length) return;
    if (this.busy && group !== "holding") { this.notice("warn", "Socrates is busy. Press Esc first."); return; }
    this.pipeline.begin();
    this.holdingLine(group, index);
    this.pipeline.finish();
    this.d.session.add({ kind: "quickline", phase: this.phase, text: this.lastQuickText });
    this.setState("speaking");
  }
  private lastQuickText = "";

  /** index of a holding line whose audio is already in the cache, or -1 */
  private async cachedHolding(): Promise<number> {
    const g = content.fallbacks.find((x) => x.id === "holding");
    if (!g) return -1;
    const vars = { prosecutor: this.prosecutorName, presiding: this.roles.presidingTitle };
    const ok: number[] = [];
    for (let i = 0; i < g.lines.length; i++) {
      if (!this.namesOk(g.lines[i].text)) continue;
      let all = true;
      for (const s of splitSentences(fillPlaceholders(g.lines[i].text, vars))) if (!(await this.d.tts.isCached(s))) { all = false; break; }
      if (all) ok.push(i);
    }
    const pick = ok.filter((i) => i !== this.lastHolding);
    const pool = pick.length ? pick : ok;
    return pool.length ? pool[Math.floor(Math.random() * pool.length)] : -1;
  }

  /** In plain-answer mode, skip lines that address a prosecutor or the presiding official by name. */
  private namesOk(text: string) { return !this.settings.plainAnswers || !/\{(prosecutor|presiding)\}/.test(text); }

  private holdingLine(group: string, index?: number) {
    const g = content.fallbacks.find((x) => x.id === group);
    if (!g || !g.lines.length) return;
    if (!this.pipeline.active) this.pipeline.begin();
    // Automatic picks avoid lines that name someone when plain answers are on.
    const allowed = g.lines.map((_, k) => k).filter((k) => this.namesOk(g.lines[k].text));
    const pool = allowed.length ? allowed : g.lines.map((_, k) => k);
    let i = index ?? pool[Math.floor(Math.random() * pool.length)];
    if (index === undefined && pool.length > 1 && i === this.lastHolding) i = pool[(pool.indexOf(i) + 1) % pool.length];
    this.lastHolding = i;
    const line = g.lines[i];
    const text = fillPlaceholders(line.text, { prosecutor: this.prosecutorName, presiding: this.roles.presidingTitle });
    const tag = line.tag ? parseHead(line.tag + " x").tag : DEFAULT_TAG;
    this.lastQuickText = text;
    this.d.link.send({ t: "look", mood: tag.mood, gaze: tag.gaze });
    for (const s of splitSentences(text)) this.pipeline.add(s, tag);   // same units "Prepare Socrates" recorded
  }

  // ───────── safeguarding ─────────
  private handleSafeguard(ex: Exchange, source: "model" | "keywords") {
    this.inflight?.abort(); this.genId++;
    this.pipeline.reset();
    this.d.link.send({ t: "kill" });
    this.alert = { ts: Date.now(), text: ex.userText, source };
    this.d.session.add({ kind: "event", phase: this.phase, text: "⚑ Possible safeguarding concern. Socrates stayed silent. Handle this outside the role-play.", flags: ["safeguard"] });
    this.draft = null;
    this.setState("idle");
    this.d.link.send({ t: "state", state: "idle" });
  }
  dismissAlert() { this.alert = null; this.onChange(); }

  // ───────── kill switch ─────────
  kill() {
    this.genId++;
    this.inflight?.abort();
    this.pipeline.reset();
    this.d.link.send({ t: "kill" });
    const d = this.draft;
    if (d && d.turnId && !d.heldForReview) this.d.session.update(d.turnId, { interrupted: true });
    if (d && d.heldForReview && d.turnId) { /* left for the teacher to discard */ this.draft = d.streaming ? null : d; if (!d.streaming) { this.setState("review"); return; } }
    this.draft = null;
    this.d.session.add({ kind: "event", phase: this.phase, text: "Stopped by the teacher." });
    this.setState("idle");
  }

  // ───────── speaking finished ─────────
  private audioStarted() {
    if (this.metricsPending && this.metricsPending.firstAudioMs === undefined && this.tAudioStart) {
      this.metricsPending.firstAudioMs = Math.round(performance.now() - this.tAudioStart);
      const m = this.metricsPending as Metrics;
      if (m.firstTokenMs !== undefined) { this.metrics.push(m); (window as unknown as { __metrics?: Metrics[] }).__metrics = this.metrics; }
      this.metricsPending = null;
    }
  }
  private finishSpeaking() {
    this.draft = null;
    this.setState("idle");
    this.d.link.send({ t: "state", state: "idle" });
  }
}

export function tagToString(t: ReplyTag): string {
  return `[[mood:${t.mood} gaze:${t.gaze}${t.flags.map((f) => ` flag:${f}`).join("")}]]`;
}
export type { Turn };
