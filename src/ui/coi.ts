/** Registers the isolation service worker once (static hosts cannot send COOP/COEP headers). */
export async function ensureIsolation(): Promise<void> {
  try {
    if (window.crossOriginIsolated || !window.isSecureContext || !("serviceWorker" in navigator)) return;
    if (new URLSearchParams(location.search).has("nocoi")) return;
    const base = import.meta.env.BASE_URL;
    await navigator.serviceWorker.register(base + "coi-serviceworker.js", { scope: base });
    await navigator.serviceWorker.ready;
    if (!window.crossOriginIsolated && !sessionStorage.getItem("socrates.coi.reloaded")) {
      sessionStorage.setItem("socrates.coi.reloaded", "1");
      location.reload();
    }
  } catch (e) {
    console.warn("[coi] could not enable multi-threading:", e);
  }
}
