/**
 * Socrates on Trial — Cloudflare Worker.
 *
 * Keeps the Anthropic (and later ElevenLabs) keys off the public site.
 *
 *   POST /chat    stream a Socrates reply (compact SSE: text / done / error)
 *   POST /tts     ElevenLabs speech with timestamps (disabled until a key is set)
 *   POST /tts-azure  Azure Speech (free tier) as raw 24 kHz PCM (disabled until key and region are set)
 *   POST /tts-kokoro Kokoro-82M hosted on DeepInfra, WAV audio (disabled until DEEPINFRA_API_KEY is set)
 *   GET  /health  which features are configured; whether the session code is valid
 *
 * Secrets (Cloudflare dashboard → Worker → Settings → Variables and Secrets):
 *   ANTHROPIC_API_KEY   required for /chat
 *   SESSION_CODE        required; the shared code typed into the control panel
 *   ELEVENLABS_API_KEY  optional; turns on /tts
 *   AZURE_SPEECH_KEY, AZURE_SPEECH_REGION  optional; turn on /tts-azure
 *   DEEPINFRA_API_KEY  optional; turns on /tts-kokoro
 * Plain variables (wrangler.toml [vars]):
 *   ALLOWED_ORIGINS     comma-separated origins allowed to call the Worker
 *   MAX_TOKENS_CAP      hard ceiling on reply length (default 1200)
 *   RATE_LIMIT_PER_MIN  requests per minute per client (default 30)
 *
 * Privacy: request bodies and replies are never logged. Only error codes are.
 */
import Anthropic from "@anthropic-ai/sdk";
import {
  ALLOWED_MODELS,
  DEFAULT_LIMITS,
  ValidationError,
  buildParams,
  validateChatRequest,
  type ChatRequest,
} from "./claude.ts";
import { buildSocratesSsml, DEFAULT_VOICE, FALLBACK_VOICE, stripForSpeech } from "./ssml.ts";

export interface Env {
  ANTHROPIC_API_KEY?: string;
  SESSION_CODE?: string;
  ELEVENLABS_API_KEY?: string;
  AZURE_SPEECH_KEY?: string;
  /** DeepInfra key (inference scope) for the hosted Kokoro voice, /tts-kokoro */
  DEEPINFRA_API_KEY?: string;
  /** e.g. northeurope */
  AZURE_SPEECH_REGION?: string;
  ALLOWED_ORIGINS?: string;
  MAX_TOKENS_CAP?: string;
  RATE_LIMIT_PER_MIN?: string;
  /** Optional Cloudflare rate-limiting binding (see wrangler.toml). */
  RATE_LIMITER?: { limit(opts: { key: string }): Promise<{ success: boolean }> };
  /** Test hook: lets tests inject a fake Anthropic client. */
  __anthropicFactory?: (apiKey: string) => Anthropic;
}

const MAX_BODY_BYTES = 1_500_000;
const LOCAL_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

// ───────────────────────────── helpers ─────────────────────────────

function allowedOrigin(req: Request, env: Env): string | null {
  const origin = req.headers.get("Origin");
  if (!origin) return null;
  if (LOCAL_ORIGIN_RE.test(origin)) return origin;
  const list = (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim().replace(/\/$/, ""))
    .filter(Boolean);
  return list.includes(origin) ? origin : null;
}

function corsHeaders(origin: string | null): Record<string, string> {
  if (!origin) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Session-Code",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(status: number, data: unknown, origin: string | null): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders(origin) },
  });
}

/** Constant-time comparison of two strings (via SHA-256 digests). */
async function safeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const x = new Uint8Array(da);
  const y = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function sessionOk(req: Request, env: Env): Promise<boolean> {
  const expected = env.SESSION_CODE;
  const given = req.headers.get("X-Session-Code") ?? "";
  if (!expected || !given) return false;
  return safeEqual(given.trim(), expected.trim());
}

// Best-effort in-memory limiter (per Worker isolate). The optional
// RATE_LIMITER binding is the stronger, global one.
const hits = new Map<string, number[]>();
async function rateLimited(req: Request, env: Env, bucket = "", mult = 1): Promise<boolean> {
  const key = (req.headers.get("CF-Connecting-IP") ?? "unknown") + bucket;
  if (env.RATE_LIMITER && !bucket) {
    try {
      const { success } = await env.RATE_LIMITER.limit({ key });
      if (!success) return true;
    } catch {
      /* binding misconfigured: fall through to the in-memory limiter */
    }
  }
  const perMin = (Number(env.RATE_LIMIT_PER_MIN ?? "30") || 30) * mult;
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) hits.clear(); // keep memory bounded
  return recent.length > perMin;
}

async function readJson(req: Request): Promise<unknown> {
  const len = Number(req.headers.get("Content-Length") ?? "0");
  if (len > MAX_BODY_BYTES) throw new ValidationError("body_too_large", "Request is too large.");
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) throw new ValidationError("body_too_large", "Request is too large.");
  try {
    return JSON.parse(text);
  } catch {
    throw new ValidationError("bad_json", "Body is not valid JSON.");
  }
}

/** Maps SDK errors to a short code the browser understands. Most specific first. */
function classifyError(err: unknown): { code: string; message: string; retryable: boolean } {
  if (err instanceof Anthropic.AuthenticationError) {
    return { code: "auth", message: "The Anthropic API key was rejected.", retryable: false };
  }
  if (err instanceof Anthropic.PermissionDeniedError) {
    return { code: "permission", message: "The API key lacks permission for this model.", retryable: false };
  }
  if (err instanceof Anthropic.NotFoundError) {
    return { code: "not_found", message: "Model not found.", retryable: false };
  }
  if (err instanceof Anthropic.RateLimitError) {
    return { code: "rate_limited", message: "Anthropic rate limit reached.", retryable: true };
  }
  if (err instanceof Anthropic.BadRequestError) {
    const msg = err.message ?? "";
    if (/credit balance/i.test(msg)) return { code: "no_credit", message: "The Anthropic account has no credit.", retryable: false };
    return { code: "bad_request", message: "Anthropic rejected the request.", retryable: false };
  }
  if (err instanceof Anthropic.InternalServerError) {
    return { code: "upstream", message: "Anthropic had a server error.", retryable: true };
  }
  if (err instanceof Anthropic.APIConnectionTimeoutError) {
    return { code: "timeout", message: "Anthropic timed out.", retryable: true };
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return { code: "network", message: "Could not reach Anthropic.", retryable: true };
  }
  if (err instanceof Anthropic.APIError) {
    return { code: `http_${err.status ?? "error"}`, message: "Anthropic returned an error.", retryable: true };
  }
  return { code: "internal", message: "Unexpected Worker error.", retryable: true };
}

function makeClient(env: Env): Anthropic {
  const key = env.ANTHROPIC_API_KEY ?? "";
  if (env.__anthropicFactory) return env.__anthropicFactory(key);
  return new Anthropic({ apiKey: key, maxRetries: 1, timeout: 60_000 });
}

// ───────────────────────────── /chat ─────────────────────────────

function sse(event: string, data: unknown): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function handleWarm(chat: ChatRequest, env: Env, origin: string | null): Promise<Response> {
  const client = makeClient(env);
  const { stream: _s, cache_control: _c, betas: _b, fallbacks: _f, ...rest } = buildParams(chat);
  try {
    const msg = await client.beta.messages.create({ ...rest, max_tokens: 0, stream: false });
    return json(200, { ok: true, usage: msg.usage }, origin);
  } catch (err) {
    const e = classifyError(err);
    console.log(`warm error: ${e.code}`);
    return json(502, { ok: false, error: e }, origin);
  }
}

function handleChatStream(
  chat: ChatRequest,
  env: Env,
  origin: string | null,
): { response: Response; done: Promise<void> } {
  const client = makeClient(env);
  const params = buildParams(chat);
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();

  const run = async () => {
    try {
      await writer.write(sse("open", { model: chat.model }));
      const stream = client.beta.messages.stream(params);
      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          await writer.write(sse("text", { t: event.delta.text }));
        }
      }
      const final = await stream.finalMessage();
      await writer.write(
        sse("done", {
          stop: final.stop_reason,
          refusalCategory: final.stop_details?.category ?? null,
          model: final.model,
          usage: {
            input: final.usage.input_tokens,
            output: final.usage.output_tokens,
            cacheRead: final.usage.cache_read_input_tokens ?? 0,
            cacheWrite: final.usage.cache_creation_input_tokens ?? 0,
          },
        }),
      );
    } catch (err) {
      const e = classifyError(err);
      console.log(`chat error: ${e.code}`);
      try {
        await writer.write(sse("error", e));
      } catch {
        /* client went away */
      }
    } finally {
      try {
        await writer.close();
      } catch {
        /* already closed */
      }
    }
  };

  const done = run();
  const response = new Response(readable, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
      ...corsHeaders(origin),
    },
  });
  return { response, done };
}

async function handleChat(req: Request, env: Env, origin: string | null, ctx?: ExecutionContext): Promise<Response> {
  if (!env.ANTHROPIC_API_KEY) return json(503, { error: { code: "not_configured", message: "ANTHROPIC_API_KEY is not set on the Worker." } }, origin);
  let chat: ChatRequest;
  try {
    const cap = Number(env.MAX_TOKENS_CAP ?? "") || DEFAULT_LIMITS.maxTokensCap;
    chat = validateChatRequest(await readJson(req), { ...DEFAULT_LIMITS, maxTokensCap: cap });
  } catch (err) {
    if (err instanceof ValidationError) return json(400, { error: { code: err.code, message: err.message } }, origin);
    throw err;
  }
  if (chat.warm) return handleWarm(chat, env, origin);
  const { response, done } = handleChatStream(chat, env, origin);
  ctx?.waitUntil(done); // keep the Worker alive until the stream finishes
  return response;
}

// ───────────────────────────── /tts ─────────────────────────────

interface TtsRequest {
  text: string;
  voiceId: string;
  modelId?: string;
  voiceSettings?: { stability?: number; similarity_boost?: number; speed?: number; style?: number };
  previousText?: string;
  nextText?: string;
}

async function handleTts(req: Request, env: Env, origin: string | null): Promise<Response> {
  if (!env.ELEVENLABS_API_KEY) {
    return json(404, { error: { code: "tts_disabled", message: "ElevenLabs is not configured on this Worker." } }, origin);
  }
  let body: TtsRequest;
  try {
    body = (await readJson(req)) as TtsRequest;
  } catch (err) {
    if (err instanceof ValidationError) return json(400, { error: { code: err.code, message: err.message } }, origin);
    throw err;
  }
  if (!body || typeof body.text !== "string" || !body.text.trim() || body.text.length > 1500) {
    return json(400, { error: { code: "bad_text", message: "text must be 1–1500 characters." } }, origin);
  }
  if (typeof body.voiceId !== "string" || !/^[A-Za-z0-9]{8,40}$/.test(body.voiceId)) {
    return json(400, { error: { code: "bad_voice", message: "voiceId is invalid." } }, origin);
  }
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${body.voiceId}/stream/with-timestamps?output_format=pcm_24000`;
  const upstream = await fetch(url, {
    method: "POST",
    headers: { "xi-api-key": env.ELEVENLABS_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      text: body.text,
      model_id: body.modelId || "eleven_multilingual_v2",
      voice_settings: body.voiceSettings,
      previous_text: body.previousText?.slice(0, 1000),
      next_text: body.nextText?.slice(0, 1000),
    }),
  });
  if (!upstream.ok || !upstream.body) {
    console.log(`tts error: http_${upstream.status}`);
    return json(502, { error: { code: `tts_http_${upstream.status}`, message: "ElevenLabs returned an error." } }, origin);
  }
  // Stream through unchanged: newline-delimited JSON chunks with audio_base64 + alignment.
  return new Response(upstream.body, {
    status: 200,
    headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store", ...corsHeaders(origin) },
  });
}

// ───────────────────────────── /tts-azure ─────────────────────────────

interface AzureRequest { text: string; voice?: string; lang?: string; rate?: number }

/** Kept for older callers and tests: the SSML for one line. */
export function azureSsml(text: string, voice: string, lang: string | undefined, rate: number): string {
  return buildSocratesSsml(text, { voice, lang: lang ?? "", speed: rate });
}

async function handleTtsAzure(req: Request, env: Env, origin: string | null): Promise<Response> {
  if (!env.AZURE_SPEECH_KEY || !env.AZURE_SPEECH_REGION || !/^[a-z0-9]{3,30}$/.test(env.AZURE_SPEECH_REGION)) {
    return json(404, { error: { code: "tts_disabled", message: "Azure Speech is not configured on this Worker." } }, origin);
  }
  let body: AzureRequest;
  try {
    body = (await readJson(req)) as AzureRequest;
  } catch (err) {
    if (err instanceof ValidationError) return json(400, { error: { code: err.code, message: err.message } }, origin);
    throw err;
  }
  if (!body || typeof body.text !== "string" || !body.text.trim() || body.text.length > 1500) {
    return json(400, { error: { code: "bad_text", message: "text must be 1–1500 characters." } }, origin);
  }
  const voice = body.voice ?? DEFAULT_VOICE;
  if (typeof voice !== "string" || !/^[a-z]{2,3}-[A-Z]{2}-[A-Za-z0-9]{3,40}Neural$/.test(voice)) {
    return json(400, { error: { code: "bad_voice", message: "voice is invalid." } }, origin);
  }
  if (body.lang !== undefined && body.lang !== "" && !/^[a-z]{2,3}-[A-Z]{2}$/.test(String(body.lang))) {
    return json(400, { error: { code: "bad_lang", message: "lang is invalid." } }, origin);
  }
  if (!stripForSpeech(body.text)) {
    return json(400, { error: { code: "bad_text", message: "Nothing left to say after removing stage directions." } }, origin);
  }
  const lang = typeof body.lang === "string" && body.lang ? body.lang : undefined;   // undefined: el-GR for multilingual voices
  const call = (v: string, plain = false) =>
    fetch(`https://${env.AZURE_SPEECH_REGION}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": env.AZURE_SPEECH_KEY!,
        "Content-Type": "application/ssml+xml",
        // raw PCM: the projector plays it and the lip-sync analyses it directly
        "X-Microsoft-OutputFormat": "raw-24khz-16bit-mono-pcm",
        "User-Agent": "socrates-trial",
      },
      body: buildSocratesSsml(body.text, { voice: v, lang, speed: Number(body.rate) || 0.9, plain }),
    });
  const refused = (r: Response) => !r.ok && r.status >= 400 && r.status < 500 && ![401, 403, 429].includes(r.status);
  let upstream = await call(voice);
  // the intonation extras are Azure-specific; if this voice refuses them, say the line without them
  if (refused(upstream)) {
    console.log(`azure refused the full SSML (http_${upstream.status}); trying it plain`);
    upstream = await call(voice, true);
  }
  // Andrew's multilingual voice is not offered everywhere: fall back to Ryan's
  if (refused(upstream) && voice === DEFAULT_VOICE) {
    console.log(`azure voice ${voice} refused (http_${upstream.status}); trying ${FALLBACK_VOICE}`);
    upstream = await call(FALLBACK_VOICE, true);
  }
  if (!upstream.ok || !upstream.body) {
    console.log(`azure tts error: http_${upstream.status}`);
    if (upstream.status === 429) return json(429, { error: { code: "rate_limited", message: "Azure Speech is busy; try again shortly." } }, origin);
    return json(502, { error: { code: `tts_http_${upstream.status}`, message: "Azure Speech returned an error." } }, origin);
  }
  return new Response(upstream.body, {
    status: 200,
    headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store", ...corsHeaders(origin) },
  });
}

// ───────────────────────────── /tts-kokoro (hosted Kokoro on DeepInfra) ─────────────────────────────

interface KokoroRequest { text: string; voice?: string; speed?: number }

async function handleTtsKokoro(req: Request, env: Env, origin: string | null): Promise<Response> {
  if (!env.DEEPINFRA_API_KEY) {
    return json(404, { error: { code: "tts_disabled", message: "Hosted Kokoro is not configured on this Worker (DEEPINFRA_API_KEY)." } }, origin);
  }
  let body: KokoroRequest;
  try {
    body = (await readJson(req)) as KokoroRequest;
  } catch (err) {
    if (err instanceof ValidationError) return json(400, { error: { code: err.code, message: err.message } }, origin);
    throw err;
  }
  if (!body || typeof body.text !== "string" || !body.text.trim() || body.text.length > 1500) {
    return json(400, { error: { code: "bad_text", message: "text must be 1–1500 characters." } }, origin);
  }
  const voice = body.voice ?? "bm_george";
  if (typeof voice !== "string" || !/^[a-z]{2}_[a-z]{2,20}$/.test(voice)) {
    return json(400, { error: { code: "bad_voice", message: "voice is invalid." } }, origin);
  }
  const speed = Math.min(1.5, Math.max(0.6, Number(body.speed) || 1));
  const text = stripForSpeech(body.text);
  if (!text) return json(400, { error: { code: "bad_text", message: "Nothing left to say after removing stage directions." } }, origin);
  const upstream = await fetch("https://api.deepinfra.com/v1/openai/audio/speech", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.DEEPINFRA_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "hexgrad/Kokoro-82M", input: text, voice, speed, response_format: "wav" }),
  });
  if (!upstream.ok || !upstream.body) {
    console.log(`kokoro tts error: http_${upstream.status}`);
    if (upstream.status === 429) return json(429, { error: { code: "rate_limited", message: "Hosted Kokoro is busy; try again shortly." } }, origin);
    return json(502, { error: { code: `tts_http_${upstream.status}`, message: "Hosted Kokoro returned an error." } }, origin);
  }
  return new Response(upstream.body, {
    status: 200,
    headers: { "Content-Type": upstream.headers.get("Content-Type") ?? "audio/wav", "Cache-Control": "no-store", ...corsHeaders(origin) },
  });
}

// ───────────────────────────── router ─────────────────────────────

export default {
  async fetch(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/api/, "").replace(/\/$/, "") || "/";
    const origin = allowedOrigin(req, env);

    if (req.method === "OPTIONS") {
      return new Response(null, { status: origin ? 204 : 403, headers: corsHeaders(origin) });
    }
    // Browsers always send Origin on cross-origin POSTs; block unknown sites.
    if (req.headers.get("Origin") && !origin) {
      return json(403, { error: { code: "origin", message: "This site is not allowed to use the Worker." } }, null);
    }

    if (path === "/health" && req.method === "GET") {
      return json(
        200,
        {
          ok: true,
          chat: Boolean(env.ANTHROPIC_API_KEY && env.SESSION_CODE),
          tts: Boolean(env.ELEVENLABS_API_KEY),
          ttsAzure: Boolean(env.AZURE_SPEECH_KEY && env.AZURE_SPEECH_REGION),
          ttsKokoro: Boolean(env.DEEPINFRA_API_KEY),
          sessionCodeValid: await sessionOk(req, env),
          models: ALLOWED_MODELS,
        },
        origin,
      );
    }

    if (req.method !== "POST" || (path !== "/chat" && path !== "/tts" && path !== "/tts-azure" && path !== "/tts-kokoro")) {
      return json(404, { error: { code: "not_found", message: "Unknown route." } }, origin);
    }
    if (!env.SESSION_CODE) {
      return json(503, { error: { code: "not_configured", message: "SESSION_CODE is not set on the Worker." } }, origin);
    }
    if (!(await sessionOk(req, env))) {
      return json(401, { error: { code: "session_code", message: "Wrong or missing session code." } }, origin);
    }
    // the hosted voice speaks many short sentences (and "Prepare Socrates" voices dozens at once): its own, wider allowance
    const isKokoro = path === "/tts-kokoro";
    if (await rateLimited(req, env, isKokoro ? ":kokoro" : "", isKokoro ? 10 : 1)) {
      return json(429, { error: { code: "rate_limited", message: "Too many requests; slow down." } }, origin);
    }

    try {
      if (path === "/chat") return await handleChat(req, env, origin, ctx);
      if (path === "/tts-azure") return await handleTtsAzure(req, env, origin);
      if (path === "/tts-kokoro") return await handleTtsKokoro(req, env, origin);
      return await handleTts(req, env, origin);
    } catch (err) {
      const e = classifyError(err);
      console.log(`worker error: ${e.code}`);
      return json(500, { error: e }, origin);
    }
  },
};
