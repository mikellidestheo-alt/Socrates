import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { type Env } from "../src/index.ts";

const ORIGIN = "https://mikellidestheo-alt.github.io";

function fakeClient(opts: { fail?: Error } = {}) {
  const calls: unknown[] = [];
  const client = {
    beta: {
      messages: {
        create: async (p: unknown) => {
          calls.push(p);
          return { usage: { input_tokens: 10, output_tokens: 0 } };
        },
        stream: (p: unknown) => {
          calls.push(p);
          const events = [
            { type: "content_block_delta", delta: { type: "text_delta", text: "[[mood:wry gaze:jury]] " } },
            { type: "content_block_delta", delta: { type: "text_delta", text: "Tell me, Meletus." } },
          ];
          return {
            async *[Symbol.asyncIterator]() {
              if (opts.fail) throw opts.fail;
              for (const e of events) yield e;
            },
            finalMessage: async () => ({
              stop_reason: "end_turn",
              stop_details: null,
              model: "claude-sonnet-5-5",
              usage: { input_tokens: 100, output_tokens: 12, cache_read_input_tokens: 90, cache_creation_input_tokens: 0 },
            }),
          };
        },
      },
    },
  };
  return { client, calls };
}

function env(extra: Partial<Env> = {}): Env {
  return {
    ANTHROPIC_API_KEY: "test-key",
    SESSION_CODE: "agora",
    ALLOWED_ORIGINS: ORIGIN,
    ...extra,
  };
}

function chatReq(headers: Record<string, string> = {}, body: unknown = undefined) {
  return new Request("https://w.example/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, "X-Session-Code": "agora", ...headers },
    body: JSON.stringify(
      body ?? { model: "claude-sonnet-5-5", system: "S", messages: [{ role: "user", content: "Hi" }], maxTokens: 300 },
    ),
  });
}

test("health reports configuration without secrets", async () => {
  const res = await worker.fetch(new Request("https://w.example/health", { headers: { Origin: ORIGIN } }), env());
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(res.status, 200);
  assert.equal(body.chat, true);
  assert.equal(body.tts, false);
  assert.equal(body.sessionCodeValid, false);
  assert.ok(!JSON.stringify(body).includes("test-key"));
});

test("unknown origins are refused", async () => {
  const res = await worker.fetch(chatReq({ Origin: "https://evil.example" }), env());
  assert.equal(res.status, 403);
});

test("localhost is allowed for development", async () => {
  const { client } = fakeClient();
  const res = await worker.fetch(chatReq({ Origin: "http://localhost:5173" }), env({ __anthropicFactory: () => client as never }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "http://localhost:5173");
});

test("wrong session code is refused", async () => {
  const res = await worker.fetch(chatReq({ "X-Session-Code": "nope" }), env());
  assert.equal(res.status, 401);
});

test("disallowed model is a 400", async () => {
  const res = await worker.fetch(
    chatReq({}, { model: "gpt-4", system: "S", messages: [{ role: "user", content: "Hi" }] }),
    env(),
  );
  assert.equal(res.status, 400);
});

test("chat streams text then done", async () => {
  const { client, calls } = fakeClient();
  const res = await worker.fetch(chatReq(), env({ __anthropicFactory: () => client as never }));
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.match(text, /event: open/);
  assert.match(text, /Tell me, Meletus\./);
  assert.match(text, /event: done/);
  assert.match(text, /"cacheRead":90/);
  const p = calls[0] as { max_tokens: number };
  assert.equal(p.max_tokens, 300);
});

test("upstream failure becomes an error event, not a crash", async () => {
  const { client } = fakeClient({ fail: new Error("boom") });
  const res = await worker.fetch(chatReq(), env({ __anthropicFactory: () => client as never }));
  const text = await res.text();
  assert.match(text, /event: error/);
  assert.match(text, /"retryable":true/);
});

test("warm request uses max_tokens 0 without streaming", async () => {
  const { client, calls } = fakeClient();
  const res = await worker.fetch(
    chatReq({}, { model: "claude-sonnet-5-5", system: "S", messages: [{ role: "user", content: "Hi" }], warm: true }),
    env({ __anthropicFactory: () => client as never }),
  );
  assert.equal(res.status, 200);
  const p = calls[0] as Record<string, unknown>;
  assert.equal(p.max_tokens, 0);
  assert.equal(p.stream, false);
  assert.equal(p.fallbacks, undefined);
});

test("tts is disabled until ElevenLabs is configured", async () => {
  const req = new Request("https://w.example/tts", {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Session-Code": "agora", "Content-Type": "application/json" },
    body: JSON.stringify({ text: "Hello", voiceId: "abcdefgh12" }),
  });
  const res = await worker.fetch(req, env());
  assert.equal(res.status, 404);
});

test("rate limit kicks in", async () => {
  const { client } = fakeClient();
  const e = env({ RATE_LIMIT_PER_MIN: "2", __anthropicFactory: () => client as never });
  const statuses: number[] = [];
  for (let i = 0; i < 3; i++) {
    const r = await worker.fetch(chatReq({ "CF-Connecting-IP": "10.0.0.9" }), e);
    statuses.push(r.status);
    await r.text();
  }
  assert.deepEqual(statuses, [200, 200, 429]);
});
