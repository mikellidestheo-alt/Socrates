import type { LiveProvider } from "./types.ts";

export interface BrowserVoiceConfig { voiceNameContains: string[]; rate: number; pitch: number }

/** Built-in browser voices. Lowest quality; the fallback of last resort. */
export class BrowserProvider implements LiveProvider {
  kind = "live" as const;
  id = "browser" as const;
  label = "Browser voice (built in)";
  ready = typeof speechSynthesis !== "undefined";
  private cfg: BrowserVoiceConfig;
  constructor(cfg: BrowserVoiceConfig) { this.cfg = cfg; }
  setConfig(cfg: BrowserVoiceConfig) { this.cfg = cfg; }

  static async voices(): Promise<SpeechSynthesisVoice[]> {
    if (typeof speechSynthesis === "undefined") return [];
    let v = speechSynthesis.getVoices();
    if (v.length) return v;
    await new Promise<void>((r) => { speechSynthesis.onvoiceschanged = () => r(); setTimeout(r, 800); });
    return speechSynthesis.getVoices();
  }

  private async pick(): Promise<SpeechSynthesisVoice | null> {
    const all = await BrowserProvider.voices();
    const en = all.filter((v) => /^en[-_]/i.test(v.lang));
    for (const needle of this.cfg.voiceNameContains) {
      const hit = en.find((v) => v.name.toLowerCase().includes(needle.toLowerCase()) && /GB|UK|British/i.test(v.lang + v.name)) ?? en.find((v) => v.name.toLowerCase().includes(needle.toLowerCase()));
      if (hit) return hit;
    }
    return en.find((v) => /GB/i.test(v.lang)) ?? en[0] ?? null;
  }

  speak(text: string, h: { onStart(): void; onBoundary(): void; onEnd(): void; onError(): void }) {
    void this.pick().then((voice) => {
      const u = new SpeechSynthesisUtterance(text);
      if (voice) u.voice = voice;
      u.lang = voice?.lang ?? "en-GB";
      u.rate = this.cfg.rate; u.pitch = this.cfg.pitch;
      u.onstart = h.onStart; u.onboundary = h.onBoundary; u.onend = h.onEnd; u.onerror = (e) => { if (e.error !== "canceled" && e.error !== "interrupted") h.onError(); else h.onEnd(); };
      speechSynthesis.speak(u);
    });
  }
  cancel() { if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel(); }
}
