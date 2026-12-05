import type { ChatTurn } from "../../shared/types.ts";

export interface ChatCall {
  system: string;
  messages: ChatTurn[];
  model: string;
  maxTokens: number;
  effort: "low" | "medium" | "high";
  thinking: "off" | "adaptive";
}

export interface ChatUsage { input: number; output: number; cacheRead: number; cacheWrite: number }
export interface ChatResult { stop: string | null; refusalCategory: string | null; model: string; usage?: ChatUsage }

export class ChatError extends Error {
  code: string;
  retryable: boolean;
  status: number;
  constructor(code: string, message: string, retryable: boolean, status = 0) {
    super(message);
    this.code = code; this.retryable = retryable; this.status = status;
  }
}

export interface ChatProvider {
  id: "worker" | "mock";
  stream(call: ChatCall, onText: (t: string) => void, signal: AbortSignal): Promise<ChatResult>;
  /** Pre-warms the prompt cache (max_tokens 0). Best effort. */
  warm(call: ChatCall): Promise<{ ok: boolean; message: string }>;
}
