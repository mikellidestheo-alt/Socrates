import type { ChatTurn, InputType, PhaseId, ReplyTag, SpeakerKind } from "../shared/types.ts";
import { PHASES } from "../shared/types.ts";

export type TurnKind = "user" | "socrates" | "setpiece" | "quickline" | "event";

export interface Turn {
  id: number;
  ts: number;
  kind: TurnKind;
  phase: PhaseId;
  text: string;
  speaker?: SpeakerKind;
  speakerName?: string;
  heard?: string; // raw recognition before name correction
  inputType?: InputType;
  tag?: ReplyTag;
  flags?: string[];
  interrupted?: boolean;
  discarded?: boolean;
  model?: string;
  latencyMs?: number;
  usage?: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

const KEY = "socrates.session.v1";

/** The conversation: what the class sees (turns) and what Claude sees (history). Autosaved. */
export class Session {
  turns: Turn[] = [];
  history: ChatTurn[] = [];
  startedAt = Date.now();
  private nextId = 1;
  private onChange: () => void;

  constructor(onChange: () => void) { this.onChange = onChange; this.load(); }

  add(t: Omit<Turn, "id" | "ts">): Turn {
    const turn: Turn = { id: this.nextId++, ts: Date.now(), ...t };
    this.turns.push(turn);
    this.changed();
    return turn;
  }
  update(id: number, patch: Partial<Turn>) {
    const t = this.turns.find((x) => x.id === id);
    if (t) Object.assign(t, patch);
    this.changed();
  }
  find(id: number) { return this.turns.find((x) => x.id === id); }

  changed() { this.save(); this.onChange(); }

  save() {
    try { localStorage.setItem(KEY, JSON.stringify({ turns: this.turns, history: this.history, startedAt: this.startedAt, nextId: this.nextId })); } catch { /* quota: keep running */ }
  }
  private load() {
    try {
      const j = JSON.parse(localStorage.getItem(KEY) ?? "null");
      if (j && Array.isArray(j.turns)) { this.turns = j.turns; this.history = j.history ?? []; this.startedAt = j.startedAt ?? Date.now(); this.nextId = j.nextId ?? this.turns.length + 1; }
    } catch { /* ignore corrupt data */ }
  }
  clear() {
    this.turns = []; this.history = []; this.startedAt = Date.now(); this.nextId = 1;
    this.changed();
  }

  toMarkdown(meta: { model: string; mode: string; voice: string }): string {
    const fmt = (ts: number) => new Date(ts).toLocaleTimeString("en-GB", { hour12: false });
    const lines: string[] = [];
    lines.push(`# Socrates on Trial: transcript`, ``, `- Date: ${new Date(this.startedAt).toLocaleDateString("en-GB", { dateStyle: "full" })}`,
      `- Model: ${meta.model} · Mode: ${meta.mode} · Voice: ${meta.voice}`, ``);
    let phase: PhaseId | "" = "";
    for (const t of this.turns) {
      if (t.discarded) continue;
      if (t.phase !== phase) { phase = t.phase; lines.push(`## ${PHASES.find((p) => p.id === phase)?.label ?? phase}`, ``); }
      const time = `[${fmt(t.ts)}]`;
      if (t.kind === "user") {
        lines.push(`**${time} ${who(t)}:** ${t.text}`, ``);
        if (t.heard && t.heard !== t.text) lines.push(`> _heard as:_ ${t.heard}`, ``);
      } else if (t.kind === "socrates" || t.kind === "setpiece" || t.kind === "quickline") {
        const bits = [t.tag ? `${t.tag.mood}, looking at ${t.tag.gaze}` : "", t.latencyMs ? `${(t.latencyMs / 1000).toFixed(1)} s` : "", t.kind === "setpiece" ? "set speech" : t.kind === "quickline" ? "quick line" : "", t.interrupted ? "interrupted" : "", ...(t.flags ?? []).map((f) => `⚑ ${f}`)].filter(Boolean);
        lines.push(`**${time} Socrates**${bits.length ? ` _(${bits.join("; ")})_` : ""}: ${t.text}`, ``);
      } else lines.push(`_${time} ${t.text}_`, ``);
    }
    return lines.join("\n");
  }
}

function who(t: Turn): string {
  switch (t.speaker) {
    case "prosecutor": return `Prosecutor${t.speakerName ? ` (${t.speakerName})` : ""}`;
    case "juror": return "Jury";
    case "presiding": return `Presiding official${t.speakerName ? ` (${t.speakerName})` : ""}`;
    default: return "Court";
  }
}
