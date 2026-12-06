export const MOODS = ["neutral", "wry", "stern", "amused", "earnest", "surprised"] as const;
export type Mood = (typeof MOODS)[number];

export const GAZES = ["prosecutor", "jury", "presiding", "down"] as const;
export type Gaze = (typeof GAZES)[number];

export type Flag = "rude" | "offtopic";

export interface ReplyTag {
  mood: Mood;
  gaze: Gaze;
  flags: Flag[];
  safeguard: boolean;
}

export const PHASES = [
  { id: "opening", label: "Opening", instruction: "Opening. The court is assembling; the charges have been read or are about to be." },
  { id: "defence", label: "Defence speech", instruction: "Defence speech. Socrates is making his defence to the jury." },
  { id: "cross", label: "Cross-examination by prosecution", instruction: "Cross-examination by the prosecution." },
  { id: "court", label: "Questions from court / jury", instruction: "Questions from the court or jury." },
  { id: "penalty", label: "After guilty verdict: penalty", instruction: "After a guilty verdict: penalty. The class has found Socrates guilty and he must propose a counter-penalty." },
  { id: "final", label: "After sentence: final words", instruction: "After sentence: final words. The class has passed sentence." },
  { id: "acquittal", label: "After acquittal", instruction: "After an acquittal. The class has acquitted Socrates." },
  { id: "free", label: "Free", instruction: "Free. Open conversation within the trial setting." },
] as const;
export type PhaseId = (typeof PHASES)[number]["id"];

export type SpeakerKind = "prosecutor" | "juror" | "presiding" | "other";
export type InputType = "question" | "statement" | "commentary" | "cross-examine";
export type ReplyLength = "short" | "normal" | "long";

export interface Roles {
  prosecutors: string[];
  presidingTitle: string;
  juryAddress: string;
}

export interface SetPiece {
  id: string;
  label: string;
  paragraphs: string[]; // each may begin with a [[mood gaze]] tag
}

export interface FallbackLine {
  group: string;
  tag?: string;
  text: string;
}

export interface FallbackGroup {
  id: string;
  label: string;
  lines: FallbackLine[];
}

export interface Settings {
  workerUrl: string;
  /** false = practice mode (canned replies) even when a Worker address is set. The header switch changes it. */
  useClaude: boolean;
  model: string;
  modelOptions: string[];
  effort: "low" | "medium" | "high";
  thinking: "off" | "adaptive";
  replyLength: ReplyLength;
  maxTokens: Record<ReplyLength, number>;
  firstTokenTimeoutMs: number;
  roles: Roles;
  defaultPhase: PhaseId;
  defaultMode: "approve" | "auto";
  speech: { provider: "webspeech" | "whisper"; lang: string };
  voice: {
    provider: "phonon" | "kokoro" | "kokorohosted" | "piper" | "browser" | "elevenlabs" | "azure";
    /** "Deeper, older voice": 0 off, 0.35 light, 0.65 medium, 1 strong (applied after synthesis; D53) */
    older: number;
    /** faint unsteadiness of pitch, 0 or 0.5 */
    tremor: number;
    phonon: { voice: string; speed: number; backend?: "auto" | "webgpu" | "cpu" };
    piper: { voiceId: string };
    kokoro: { voice: string; speed: number; dtype: "auto" | "q8" | "q4" | "fp32"; /** "webgpu": the graphics chip, experimental (D64) */ device?: "wasm" | "webgpu" };
    browser: { voiceNameContains: string[]; rate: number; pitch: number };
    azure: { voice: string; lang: string; speed: number };
    elevenlabs: { voiceId: string; modelId: string; stability: number; similarityBoost: number; speed: number };
  };
  /** "fast": a recent computer. "budget": an older laptop; shorter answers, a spoken holding line, a lighter voice setting. */
  performance: "fast" | "budget";
  subtitles: boolean;
  stage: { quality: string; dust: boolean; parallax: boolean; lampFlicker: number; vignette: number; backdropBlur: number };
}

export interface ChatTurn {
  role: "user" | "assistant" | "system";
  content: string;
}
