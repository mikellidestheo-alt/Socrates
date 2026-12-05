import type { Settings } from "../../shared/types.ts";
import { MockProvider } from "./mock.ts";
import type { ChatProvider } from "./types.ts";
import { WorkerProvider } from "./worker.ts";

const CODE_KEY = "socrates.code";
export const getSessionCode = () => localStorage.getItem(CODE_KEY) ?? "";
export const setSessionCode = (c: string) => localStorage.setItem(CODE_KEY, c.trim());

/** Picks real Claude (via the Worker) or the built-in practice replies, depending on settings. */
export class LlmSelector {
  private mock = new MockProvider();
  private worker: WorkerProvider;
  private getSettings: () => Settings;
  /** true when running under `npm run dev` with a working local /api */
  devProxy = false;

  constructor(getSettings: () => Settings) {
    this.getSettings = getSettings;
    this.worker = new WorkerProvider({ url: () => this.url(), code: () => getSessionCode() || "dev" });
  }

  url(): string {
    const u = this.getSettings().workerUrl.trim().replace(/\/+$/, "");
    if (u) return u;
    return this.devProxy ? import.meta.env.BASE_URL.replace(/\/$/, "") + "/api" : "";
  }
  get practice() { return !this.url(); }
  provider(): ChatProvider { return this.practice ? this.mock : this.worker; }
  get workerProvider() { return this.worker; }

  /** Looks for the local dev proxy (only exists under `npm run dev` with ANTHROPIC_API_KEY set). */
  async detectDevProxy() {
    if (!import.meta.env.DEV || this.getSettings().workerUrl.trim()) return;
    try {
      const r = await fetch("/api/health");
      const j = r.ok ? await r.json() : null;
      this.devProxy = !!j?.chat;
    } catch { this.devProxy = false; }
  }
}
