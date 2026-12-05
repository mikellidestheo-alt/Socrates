/**
 * Streaming sentence splitter. Feed text chunks; get complete sentences back as soon as they are
 * unambiguously complete. A long first sentence is cut at a clause boundary so speech can start sooner.
 */
const ABBREV = new Set(["mr", "mrs", "ms", "dr", "st", "vs", "etc", "e.g", "i.e", "no"]);

export interface SplitterOptions {
  /** cut the very first chunk at a clause boundary if no sentence end after this many characters (0 = never) */
  firstChunkMax: number;
  minLen: number;
}

export class SentenceSplitter {
  private buf = "";
  private emitted = 0;
  private opts: SplitterOptions;
  constructor(opts: SplitterOptions = { firstChunkMax: 110, minLen: 12 }) {
    this.opts = opts;
  }

  push(chunk: string): string[] {
    this.buf += chunk;
    return this.drain(false);
  }

  flush(): string[] {
    const out = this.drain(true);
    const rest = this.buf.trim();
    this.buf = "";
    if (rest) {
      out.push(rest);
      this.emitted++;
    }
    return out;
  }

  private drain(final: boolean): string[] {
    const out: string[] = [];
    for (;;) {
      const idx = this.findEnd(final);
      if (idx < 0) break;
      const s = this.buf.slice(0, idx).trim();
      this.buf = this.buf.slice(idx);
      if (s) {
        out.push(s);
        this.emitted++;
      }
    }
    return out;
  }

  /** index just past a sentence end (including closing quotes and following space), or -1 */
  private findEnd(final: boolean): number {
    const b = this.buf;
    for (let i = 0; i < b.length; i++) {
      const c = b[i];
      if (c === "." || c === "!" || c === "?" || c === "…") {
        let j = i + 1;
        while (j < b.length && /[.!?…]/.test(b[j])) j++; // ellipses, ?!
        while (j < b.length && /["'”’)\]]/.test(b[j])) j++;
        if (j >= b.length) {
          if (final) return j;
          return -1; // wait: next char decides (decimal point, abbreviation)
        }
        if (!/\s/.test(b[j])) continue; // e.g. "3.5", "e.g.x"
        if (c === ".") {
          const word = /([A-Za-z.]+)$/.exec(b.slice(0, i))?.[1]?.toLowerCase() ?? "";
          if (ABBREV.has(word) && word.length <= 3) continue;
          if (/^[A-Z]$/.test(word.toUpperCase()) && word.length === 1) continue; // initials
        }
        if (b.slice(0, j).trim().length < this.opts.minLen && !final) continue;
        return j;
      }
    }
    if (this.emitted === 0 && this.opts.firstChunkMax > 0 && b.length > this.opts.firstChunkMax) {
      // clause cut: last comma/semicolon/colon/dash before the limit, after a minimum length
      const window = b.slice(0, Math.min(b.length, this.opts.firstChunkMax + 60));
      let cut = -1;
      for (let i = window.length - 1; i >= 40; i--) {
        if (",;:—–".includes(window[i]) && /\s/.test(window[i + 1] ?? " ")) {
          cut = i + 1;
          break;
        }
      }
      if (cut > 0 && (b.length > cut)) return cut;
    }
    return -1;
  }
}

/** Splits a full text into sentences (for pre-rendering set speeches). */
export function splitSentences(text: string): string[] {
  const sp = new SentenceSplitter({ firstChunkMax: 0, minLen: 6 });
  return [...sp.push(text), ...sp.flush()];
}
