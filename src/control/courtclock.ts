/**
 * Court clock and vote tally (DECISIONS.md D55): a stage timer, a trial clock and a two-column
 * vote counter for the clerk. Everything lives in one control-panel card and is saved in the
 * browser, so a refresh in the middle of the trial loses nothing.
 */
import type { PhaseId } from "../shared/types.ts";

/** Minutes suggested for each stage (the 60-minute plan; the teacher can type any number). */
export const STAGE_MINUTES: Record<PhaseId, number> = {
  opening: 5, defence: 8, cross: 10, court: 8, penalty: 6, final: 3, acquittal: 3, free: 10,
};

type Round = "verdict" | "penalty";
const ROUNDS: Record<Round, { label: string; a: string; b: string; stage: [PhaseId, PhaseId] }> = {
  verdict: { label: "Verdict", a: "Guilty", b: "Not guilty", stage: ["penalty", "acquittal"] },
  penalty: { label: "Penalty", a: "Prosecution's penalty", b: "Socrates's proposal", stage: ["final", "final"] },
};

interface State {
  dur: number;                 // seconds set for the stage timer
  remaining: number;           // seconds left while paused
  endsAt: number | null;       // epoch ms while running
  trialMs: number;             // trial time accumulated while paused
  trialStart: number | null;   // epoch ms while the trial clock runs
  autoLoad: boolean;
  sound: boolean;
  round: Round;
  votes: Record<Round, [number, number]>;
  history: Array<[Round, 0 | 1]>;
}
const KEY = "socrates.court.v1";
const fresh = (): State => ({
  dur: 300, remaining: 300, endsAt: null, trialMs: 0, trialStart: null, autoLoad: true, sound: false,
  round: "verdict", votes: { verdict: [0, 0], penalty: [0, 0] }, history: [],
});
function load(): State {
  try { return { ...fresh(), ...(JSON.parse(localStorage.getItem(KEY) || "{}") as Partial<State>) }; } catch { return fresh(); }
}

export interface CourtClockDeps {
  root: HTMLElement;
  getPhase: () => PhaseId;
  setStage: (p: PhaseId) => void;
  record: (text: string) => void;
}

const mmss = (s: number) => {
  const neg = s < 0; s = Math.abs(Math.round(s));
  return (neg ? "-" : "") + String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
};

export class CourtClock {
  private s = load();
  private el: Record<string, HTMLElement> = {};
  private warned = false; private over = false;
  private ctx: AudioContext | null = null;
  constructor(private d: CourtClockDeps) {
    this.build();
    this.render();
    window.setInterval(() => this.tick(), 250);
  }

  private save() { try { localStorage.setItem(KEY, JSON.stringify(this.s)); } catch { /* private mode */ } }
  private left() { return this.s.endsAt === null ? this.s.remaining : (this.s.endsAt - Date.now()) / 1000; }
  private trial() { return (this.s.trialMs + (this.s.trialStart === null ? 0 : Date.now() - this.s.trialStart)) / 1000; }

  /** Called when the stage changes. */
  onStage(p: PhaseId) {
    if (!this.s.autoLoad) return;
    this.setDuration(STAGE_MINUTES[p] * 60);
  }

  private setDuration(sec: number) {
    sec = Math.max(0, Math.round(sec));
    this.s.dur = sec; this.s.remaining = sec; this.s.endsAt = null; this.warned = false; this.over = false;
    this.save(); this.render();
  }

  private start() {
    if (this.s.endsAt === null) this.s.endsAt = Date.now() + this.s.remaining * 1000;
    if (this.s.trialStart === null) this.s.trialStart = Date.now();
    this.save(); this.render();
  }
  private pause() {
    if (this.s.endsAt !== null) { this.s.remaining = (this.s.endsAt - Date.now()) / 1000; this.s.endsAt = null; }
    this.save(); this.render();
  }
  private adjust(sec: number) {
    if (this.s.endsAt !== null) this.s.endsAt += sec * 1000; else this.s.remaining += sec;
    if (sec > 0) { this.warned = false; this.over = false; }
    this.save(); this.render();
  }

  private chime(freq: number, n: number) {
    if (!this.s.sound) return;
    try {
      this.ctx ??= new AudioContext();
      const t0 = this.ctx.currentTime;
      for (let i = 0; i < n; i++) {
        const o = this.ctx.createOscillator(), g = this.ctx.createGain();
        o.frequency.value = freq; o.connect(g); g.connect(this.ctx.destination);
        const t = t0 + i * 0.28;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
        o.start(t); o.stop(t + 0.25);
      }
    } catch { /* no audio */ }
  }

  private tick() {
    const l = this.left();
    if (this.s.endsAt !== null) {
      if (l <= 60 && !this.warned && this.s.dur > 90) { this.warned = true; this.chime(660, 1); }
      if (l <= 0 && !this.over) { this.over = true; this.chime(440, 3); }
    }
    this.paint();
  }

  private vote(i: 0 | 1, delta: 1 | -1) {
    const v = this.s.votes[this.s.round];
    if (delta < 0) {
      if (v[i] <= 0) return;
      v[i]--; const k = this.s.history.map(([r, x], n) => [r, x, n] as const).reverse().find(([r, x]) => r === this.s.round && x === i);
      if (k) this.s.history.splice(k[2], 1);
    } else { v[i]++; this.s.history.push([this.s.round, i]); }
    this.save(); this.render();
  }

  private summary(): { text: string; plain: string } {
    const r = ROUNDS[this.s.round], [a, b] = this.s.votes[this.s.round], total = a + b;
    if (!total) return { text: "No votes counted yet.", plain: "" };
    const margin = Math.abs(a - b);
    let result: string;
    if (a === b) result = this.s.round === "verdict" ? "Tied: in ancient Athens a tied vote acquitted." : "Tied: no majority, vote again.";
    else result = `${a > b ? r.a : r.b} wins by ${margin} vote${margin === 1 ? "" : "s"}.`;
    const plain = `${r.label} vote: ${r.a} ${a}, ${r.b} ${b} (${total} votes). ${result}`;
    return { text: `${total} vote${total === 1 ? "" : "s"}. ${result}`, plain };
  }

  private build() {
    const r = this.d.root;
    r.innerHTML = `
<h2>Court clock and votes</h2>
<div class="cc-time" id="cc-time" aria-live="off">05:00</div>
<div class="cc-sub"><span id="cc-state" class="chip">Stopped</span><span class="muted">Trial time <b id="cc-trial">00:00</b> <button id="cc-trialreset" class="linkbtn" title="Set the trial clock back to zero">reset</button></span></div>
<div class="cc-row">
  <button id="cc-go" class="btn primary">Start</button>
  <button id="cc-m30" class="btn small">−30 s</button><button id="cc-p30" class="btn small">+30 s</button><button id="cc-p60" class="btn small">+1 min</button>
</div>
<div class="cc-row">
  <label for="cc-min" class="muted">Set minutes</label><input id="cc-min" type="number" min="0" max="120" step="1" inputmode="numeric" />
  <button id="cc-set" class="btn small">Set</button>
</div>
<label class="check"><input id="cc-auto" type="checkbox" /> Load the suggested time when the stage changes</label>
<label class="check"><input id="cc-sound" type="checkbox" /> Chime at one minute left and at zero</label>
<hr class="cc-hr" />
<div class="cc-round"><span class="muted">Vote</span><div class="seg" role="group" aria-label="Which vote">
  <button class="seg-btn" id="cc-r-verdict" aria-pressed="true">Verdict</button><button class="seg-btn" id="cc-r-penalty" aria-pressed="false">Penalty</button></div></div>
<div class="cc-votes">
  <div class="cc-col"><div class="cc-lab" id="cc-la">Guilty</div><div class="cc-n" id="cc-na">0</div><div class="cc-btns"><button class="btn" id="cc-a-plus" aria-label="Add a vote">+1</button><button class="btn small" id="cc-a-minus" aria-label="Remove a vote">−1</button></div></div>
  <div class="cc-col"><div class="cc-lab" id="cc-lb">Not guilty</div><div class="cc-n" id="cc-nb">0</div><div class="cc-btns"><button class="btn" id="cc-b-plus" aria-label="Add a vote">+1</button><button class="btn small" id="cc-b-minus" aria-label="Remove a vote">−1</button></div></div>
</div>
<div class="cc-result" id="cc-result">No votes counted yet.</div>
<div class="cc-row"><button id="cc-rec" class="btn small primary">Record in transcript</button><button id="cc-clear" class="btn small">Clear this vote</button></div>
<div id="cc-next" class="cc-next" hidden></div>`;
    for (const id of ["time", "state", "trial", "go", "min", "auto", "sound", "la", "lb", "na", "nb", "result", "next", "r-verdict", "r-penalty"]) this.el[id] = r.querySelector(`#cc-${id}`) as HTMLElement;
    const on = (id: string, f: () => void) => r.querySelector(`#cc-${id}`)!.addEventListener("click", f);
    on("go", () => (this.s.endsAt === null ? this.start() : this.pause()));
    on("m30", () => this.adjust(-30)); on("p30", () => this.adjust(30)); on("p60", () => this.adjust(60));
    on("set", () => this.setDuration((Number((this.el.min as HTMLInputElement).value) || 0) * 60));
    (this.el.min as HTMLInputElement).addEventListener("keydown", (e) => { if (e.key === "Enter") this.setDuration((Number((e.target as HTMLInputElement).value) || 0) * 60); });
    on("trialreset", () => { this.s.trialMs = 0; this.s.trialStart = this.s.endsAt === null ? null : Date.now(); this.save(); this.render(); });
    (this.el.auto as HTMLInputElement).addEventListener("change", () => { this.s.autoLoad = (this.el.auto as HTMLInputElement).checked; this.save(); });
    (this.el.sound as HTMLInputElement).addEventListener("change", () => { this.s.sound = (this.el.sound as HTMLInputElement).checked; this.save(); if (this.s.sound) this.chime(660, 1); });
    on("r-verdict", () => this.setRound("verdict")); on("r-penalty", () => this.setRound("penalty"));
    on("a-plus", () => this.vote(0, 1)); on("a-minus", () => this.vote(0, -1));
    on("b-plus", () => this.vote(1, 1)); on("b-minus", () => this.vote(1, -1));
    on("clear", () => {
      const rd = this.s.round;
      if (this.s.votes[rd][0] + this.s.votes[rd][1] > 3 && !confirm("Clear this vote count?")) return;
      this.s.votes[rd] = [0, 0]; this.s.history = this.s.history.filter(([x]) => x !== rd); this.el.next.hidden = true; this.save(); this.render();
    });
    on("rec", () => {
      const { plain } = this.summary();
      if (!plain) return;
      this.d.record(plain);
      this.suggest();
    });
  }

  private setRound(r: Round) { this.s.round = r; this.el.next.hidden = true; this.save(); this.render(); }

  /** After recording, offer the matching next stage. */
  private suggest() {
    const rd = this.s.round, [a, b] = this.s.votes[rd];
    const next = ROUNDS[rd].stage[a > b ? 0 : 1];
    const labels: Record<string, string> = { penalty: "After guilty verdict: penalty", acquittal: "After acquittal", final: "After sentence: final words" };
    const n = this.el.next;
    n.hidden = false;
    n.innerHTML = `<span>Recorded. Next:</span> <button class="btn small primary" id="cc-goto">Go to “${labels[next]}”</button>`;
    n.querySelector("#cc-goto")!.addEventListener("click", () => { this.d.setStage(next); n.hidden = true; });
  }

  private paint() {
    const l = this.left(), running = this.s.endsAt !== null;
    const t = this.el.time;
    t.textContent = mmss(l);
    t.dataset.s = l <= 0 ? "over" : l <= 60 && this.s.dur > 90 ? "warn" : "ok";
    const st = this.el.state;
    st.textContent = l <= 0 ? "Time is up" : running ? "Running" : "Stopped";
    this.el.trial.textContent = mmss(this.trial());
    this.el.go.textContent = running ? "Pause" : l < this.s.dur - 0.5 && l > 0 ? "Resume" : "Start";
  }

  private render() {
    const rd = ROUNDS[this.s.round], [a, b] = this.s.votes[this.s.round];
    this.el.la.textContent = rd.a; this.el.lb.textContent = rd.b;
    this.el.na.textContent = String(a); this.el.nb.textContent = String(b);
    this.el.result.textContent = this.summary().text;
    this.el["r-verdict"].setAttribute("aria-pressed", String(this.s.round === "verdict"));
    this.el["r-penalty"].setAttribute("aria-pressed", String(this.s.round === "penalty"));
    (this.el.auto as HTMLInputElement).checked = this.s.autoLoad;
    (this.el.sound as HTMLInputElement).checked = this.s.sound;
    const mi = this.el.min as HTMLInputElement;
    if (document.activeElement !== mi) mi.value = String(Math.round(this.s.dur / 6) / 10);
    this.paint();
  }
}
