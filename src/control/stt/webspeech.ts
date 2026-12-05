/** Push-to-talk speech recognition with Chrome's Web Speech API (audio goes to Google; see SETUP.md). */
export interface SttHandlers {
  onInterim(text: string): void;
  onError(kind: "denied" | "no-speech" | "unsupported" | "network" | "other", message: string): void;
}

type Rec = SpeechRecognition;

export class WebSpeechStt {
  readonly supported: boolean;
  private rec: Rec | null = null;
  private finals: string[] = [];
  private interim = "";
  private lang: string;
  private h: SttHandlers;
  private resolveEnd: ((text: string) => void) | null = null;
  active = false;

  constructor(lang: string, handlers: SttHandlers) {
    this.lang = lang; this.h = handlers;
    this.supported = typeof window !== "undefined" && !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  }
  setLang(l: string) { this.lang = l; }

  start(): boolean {
    if (!this.supported) { this.h.onError("unsupported", "This browser has no speech recognition. Use Chrome or Edge, or type instead."); return false; }
    if (this.active) return true;
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition!;
    const rec = new Ctor();
    rec.lang = this.lang; rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 1;
    this.finals = []; this.interim = "";
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) this.finals.push(r[0].transcript.trim()); else interim += r[0].transcript;
      }
      this.interim = interim;
      this.h.onInterim((this.finals.join(" ") + " " + interim).trim());
    };
    rec.onerror = (e) => {
      const err = (e as SpeechRecognitionErrorEvent).error;
      if (err === "not-allowed" || err === "service-not-allowed") this.h.onError("denied", "The microphone is blocked. Click the padlock in the address bar and allow the microphone.");
      else if (err === "no-speech") this.h.onError("no-speech", "No speech was heard.");
      else if (err === "network") this.h.onError("network", "Speech recognition needs the internet and could not connect.");
      else if (err !== "aborted") this.h.onError("other", `Speech recognition problem: ${err}`);
    };
    rec.onend = () => {
      this.active = false;
      const text = (this.finals.join(" ") + " " + this.interim).replace(/\s+/g, " ").trim();
      this.resolveEnd?.(text); this.resolveEnd = null;
    };
    try { rec.start(); this.rec = rec; this.active = true; return true; }
    catch { this.h.onError("other", "Could not start the microphone."); return false; }
  }

  /** Stops listening and resolves with everything heard (final results plus the last interim text). */
  stop(): Promise<string> {
    if (!this.rec || !this.active) return Promise.resolve((this.finals.join(" ") + " " + this.interim).trim());
    return new Promise<string>((resolve) => {
      this.resolveEnd = resolve;
      const t = setTimeout(() => { this.resolveEnd?.((this.finals.join(" ") + " " + this.interim).trim()); this.resolveEnd = null; }, 1500);
      const prev = this.resolveEnd;
      this.resolveEnd = (s) => { clearTimeout(t); prev?.(s); };
      try { this.rec!.stop(); } catch { /* already stopped */ }
    });
  }
  abort() { try { this.rec?.abort(); } catch { /* ignore */ } this.active = false; }
}
