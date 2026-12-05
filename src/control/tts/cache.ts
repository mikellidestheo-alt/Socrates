/** IndexedDB cache of synthesised sentences: pre-rendered speeches and repeated lines play instantly. */
const DB = "socrates-tts-v1";
const STORE = "audio";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function hashKey(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d)).slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface CachedAudio { pcm: Float32Array; sampleRate: number; charTimes?: { start: number[]; end: number[] } }

export class AudioCache {
  private db: Promise<IDBDatabase> | null = null;
  private mem = new Map<string, CachedAudio>();
  private get() { return (this.db ??= open()); }

  async get_(key: string): Promise<CachedAudio | null> {
    const m = this.mem.get(key);
    if (m) return m;
    try {
      const db = await this.get();
      const v = await new Promise<CachedAudio | undefined>((res, rej) => { const r = db.transaction(STORE).objectStore(STORE).get(key); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      if (v) this.mem.set(key, v);
      return v ?? null;
    } catch { return null; }
  }
  async put(key: string, v: CachedAudio) {
    this.mem.set(key, v);
    try {
      const db = await this.get();
      await new Promise<void>((res, rej) => { const r = db.transaction(STORE, "readwrite").objectStore(STORE).put(v, key); r.onsuccess = () => res(); r.onerror = () => rej(r.error); });
    } catch { /* private mode: memory only */ }
  }
  async has(key: string) { return (await this.get_(key)) !== null; }
  async clear() {
    this.mem.clear();
    try { const db = await this.get(); await new Promise<void>((res) => { const r = db.transaction(STORE, "readwrite").objectStore(STORE).clear(); r.onsuccess = () => res(); r.onerror = () => res(); }); } catch { /* ignore */ }
  }
  async count(): Promise<number> {
    try { const db = await this.get(); return await new Promise<number>((res) => { const r = db.transaction(STORE).objectStore(STORE).count(); r.onsuccess = () => res(r.result); r.onerror = () => res(0); }); } catch { return 0; }
  }
}
