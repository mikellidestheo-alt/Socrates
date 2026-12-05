import { ChatError, type ChatCall, type ChatProvider, type ChatResult } from "./types.ts";

export interface WorkerLink { url: () => string; code: () => string }

function body(call: ChatCall, warm = false) {
  return JSON.stringify({ model: call.model, system: call.system, messages: call.messages, maxTokens: call.maxTokens, effort: call.effort, thinking: call.thinking, warm });
}

/** Talks to the Cloudflare Worker (or the local dev proxy at /api). */
export class WorkerProvider implements ChatProvider {
  id = "worker" as const;
  private link: WorkerLink;
  constructor(link: WorkerLink) { this.link = link; }

  async stream(call: ChatCall, onText: (t: string) => void, signal: AbortSignal): Promise<ChatResult> {
    let res: Response;
    try {
      res = await fetch(this.link.url() + "/chat", { method: "POST", signal, headers: { "Content-Type": "application/json", "X-Session-Code": this.link.code() }, body: body(call) });
    } catch (e) {
      if ((e as Error).name === "AbortError") throw e;
      throw new ChatError("network", "Could not reach the Worker.", true);
    }
    if (!res.ok || !res.body) {
      let code = `http_${res.status}`, msg = "The Worker refused the request.";
      try { const j = await res.json(); code = j.error?.code ?? code; msg = j.error?.message ?? msg; } catch { /* not json */ }
      throw new ChatError(code, msg, res.status >= 500 || res.status === 429, res.status);
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let result: ChatResult | null = null;
    const handle = (block: string) => {
      let ev = "message", data = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) ev = line.slice(6).trim();
        else if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (!data) return;
      const j = JSON.parse(data);
      if (ev === "text") onText(j.t);
      else if (ev === "done") result = { stop: j.stop ?? null, refusalCategory: j.refusalCategory ?? null, model: j.model, usage: j.usage };
      else if (ev === "error") throw new ChatError(j.code ?? "error", j.message ?? "Claude returned an error.", !!j.retryable);
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n\n")) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 2); }
    }
    if (buf.trim()) handle(buf);
    if (!result) throw new ChatError("truncated", "The reply ended unexpectedly.", true);
    return result;
  }

  async warm(call: ChatCall) {
    try {
      const res = await fetch(this.link.url() + "/chat", { method: "POST", headers: { "Content-Type": "application/json", "X-Session-Code": this.link.code() }, body: body({ ...call, messages: call.messages.length ? call.messages : [{ role: "user", content: "(warm-up)" }] }, true) });
      if (res.ok) return { ok: true, message: "Claude is warmed up." };
      const j = await res.json().catch(() => ({}));
      return { ok: false, message: j.error?.message ?? `Worker answered ${res.status}` };
    } catch { return { ok: false, message: "Could not reach the Worker." }; }
  }

  async health(): Promise<{ ok: boolean; chat: boolean; tts: boolean; sessionCodeValid: boolean } | null> {
    try {
      const res = await fetch(this.link.url() + "/health", { headers: { "X-Session-Code": this.link.code() } });
      return res.ok ? await res.json() : null;
    } catch { return null; }
  }
}
