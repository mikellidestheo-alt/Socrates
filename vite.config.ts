import { defineConfig, type Plugin } from "vite";
import { resolve } from "node:path";
import { Readable } from "node:stream";

/**
 * Development only: serves the real Cloudflare Worker code at /api/* using ANTHROPIC_API_KEY from the
 * environment, so the app can be tried locally without deploying anything (SETUP.md, "Local trial").
 */
function devApi(): Plugin {
  return {
    name: "socrates-dev-api",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/api", async (req, res) => {
        try {
          const mod = await server.ssrLoadModule("/worker/src/index.ts");
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const body = Buffer.concat(chunks);
          const url = `http://${req.headers.host}/api${req.url}`;
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
          const request = new Request(url, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method ?? "GET") ? undefined : body });
          const env = {
            ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
            SESSION_CODE: process.env.SESSION_CODE || "dev",
            ELEVENLABS_API_KEY: process.env.ELEVENLABS_API_KEY,
            AZURE_SPEECH_KEY: process.env.AZURE_SPEECH_KEY,
            AZURE_SPEECH_REGION: process.env.AZURE_SPEECH_REGION,
            ALLOWED_ORIGINS: "",
            RATE_LIMIT_PER_MIN: "120",
          };
          const response: Response = await mod.default.fetch(request, env, { waitUntil() {} });
          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          if (response.body) Readable.fromWeb(response.body as never).pipe(res);
          else res.end();
        } catch (err) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: { code: "dev_proxy", message: String(err) } }));
        }
      });
    },
  };
}

export default defineConfig({
  base: process.env.BASE_PATH || "/",
  plugins: [devApi()],
  build: {
    target: "esnext",
    rollupOptions: {
      input: {
        index: resolve(__dirname, "index.html"),
        control: resolve(__dirname, "control.html"),
        projector: resolve(__dirname, "projector.html"),
        voices: resolve(__dirname, "voices.html"),
      },
    },
  },
  worker: { format: "es" },
  // phonon-webgpu finds its worker and WebAssembly files next to itself: keep it out of pre-bundling
  optimizeDeps: { exclude: ["phonon-webgpu"] },
  // Cross-origin isolation lets the voice engine use several CPU threads (about 3x faster).
  // On GitHub Pages the same headers are added by public/coi-serviceworker.js.
  server: { host: "127.0.0.1", port: 5173, headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "credentialless" } },
  preview: { headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "credentialless" } },
});
