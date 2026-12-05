import { PHASES, type InputType, type Mood, type PhaseId, type ReplyLength, type Roles, type SpeakerKind } from "./types.ts";
import { stripComments } from "./parse.ts";

export interface PromptSources {
  persona: string;
  keyPassages: string;
  apologyPlato: string;
  apologyXenophon: string;
}

/**
 * The static system prompt. It must be byte-identical for the whole session so the prompt cache keeps
 * hitting (DECISIONS.md D14). Everything that changes per turn goes in the turn directive instead.
 */
export function buildSystemPrompt(src: PromptSources): string {
  return [
    stripComments(src.persona),
    "\n\n# Source material you may draw on\n\nThe passages below are from texts about the real Socrates. Use them for facts and arguments. Paraphrase in your own voice; do not quote them at length, and never present a line as a quotation unless it appears here word for word.\n",
    "\n## Key passages (with references)\n\n",
    stripComments(src.keyPassages),
    "\n\n## Plato, Apology (Jowett translation), full text\n\n",
    src.apologyPlato.trim(),
    "\n\n## Xenophon, Apology (Dakyns translation), full text\n\n",
    src.apologyXenophon.trim(),
    "\n",
  ].join("");
}

const LENGTH_TEXT: Record<ReplyLength, string> = {
  short: "short: one to three sentences",
  normal: "normal: two to five sentences",
  long: "long: five to nine sentences",
};

export interface TurnInfo {
  phase: PhaseId;
  speaker: SpeakerKind;
  inputType: InputType;
  length: ReplyLength;
  roles: Roles;
  prosecutorName?: string;
  /** Just answer: do not name prosecutors, officials or the jury. */
  plain?: boolean;
  moodOverride?: Mood | "";
  /** free text the teacher can attach, e.g. "The class voted twelve to eight to convict." */
  note?: string;
}

function speakerText(t: TurnInfo): string {
  switch (t.speaker) {
    case "prosecutor":
      if (t.plain) return "a prosecutor";
      return `a prosecutor (${t.prosecutorName || t.roles.prosecutors[0] || "the prosecutor"})`;
    case "juror":
      return "a member of the jury";
    case "presiding":
      return t.plain ? "the presiding official" : `the presiding official (the ${t.roles.presidingTitle})`;
    default:
      return "a member of the court";
  }
}

/** Per-turn instructions, sent as a mid-conversation system message after the user turn. */
export function buildDirective(t: TurnInfo): string {
  const phase = PHASES.find((p) => p.id === t.phase) ?? PHASES[PHASES.length - 1];
  const lines = [
    "[Turn instructions]",
    `Phase: ${phase.instruction}`,
    `Speaker: ${speakerText(t)}.`,
    t.plain
      ? "Style: plain answer. Simply answer what was said, in character. Do not name any prosecutor, the presiding official or the jury, and do not address the court; speak directly to the person who spoke."
      : `Court officials today: prosecutors ${t.roles.prosecutors.join(", ")}; presiding official: the ${t.roles.presidingTitle}. Address the jury as "${t.roles.juryAddress}".`,
    `Reply length: ${LENGTH_TEXT[t.length]}.`,
  ];
  if (t.inputType === "commentary") lines.push("Turn type: respond to what was said (it was testimony or a speech, not a question).");
  else if (t.inputType === "cross-examine") lines.push("Turn type: question the prosecutor. Ask one sharp question building on what has been said, then stop.");
  else if (t.inputType === "statement") lines.push("Turn type: the speaker made a statement; respond to its strongest point.");
  if (t.moodOverride) lines.push(`Mood override: use mood:${t.moodOverride} in your tag.`);
  if (t.note && t.note.trim()) lines.push(`Note from the court: ${t.note.trim()}`);
  lines.push("Begin your reply with the reply tag.");
  return lines.join("\n");
}

/** What the user turn says; the speaker identity lives in the directive. */
export function userTurnText(input: string, inputType: InputType): string {
  if (inputType === "cross-examine") return "(Socrates questions the prosecutor.)";
  return input.trim();
}
