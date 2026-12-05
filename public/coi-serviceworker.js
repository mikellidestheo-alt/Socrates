/*! Cross-origin isolation for static hosting (GitHub Pages cannot send these headers itself).
 *  Lets the voice engine use several CPU threads. Based on the credentialless variant of
 *  gzuidhof/coi-serviceworker (MIT). Safe to delete: the app then runs single-threaded and slower. */
if (typeof window === "undefined") {
  self.addEventListener("install", () => self.skipWaiting());
  self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
  self.addEventListener("fetch", (e) => {
    const r = e.request;
    if (r.cache === "only-if-cached" && r.mode !== "same-origin") return;
    e.respondWith(
      fetch(r)
        .then((res) => {
          if (res.status === 0) return res;
          const h = new Headers(res.headers);
          h.set("Cross-Origin-Embedder-Policy", "credentialless");
          h.set("Cross-Origin-Opener-Policy", "same-origin");
          return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
        })
        .catch((err) => { console.error(err); return Response.error(); }),
    );
  });
}
