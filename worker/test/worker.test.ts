import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { azureSsml, type Env } from "../src/index.ts";
import { accentWithShortWordsInEnglish, addDeliberatePauses, buildSocratesSsml, stripForSpeech } from "../src/ssml.ts";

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

const azureReq = (body: unknown) =>
  new Request("https://w.example/tts-azure", {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Session-Code": "agora", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

test("azure tts is disabled until key and region are set", async () => {
  const res = await worker.fetch(azureReq({ text: "Hello", voice: "el-GR-NestorasNeural" }), env());
  assert.equal(res.status, 404);
});

test("azure tts validates the voice and builds safe SSML", async () => {
  const e = env({ AZURE_SPEECH_KEY: "k", AZURE_SPEECH_REGION: "northeurope" });
  const bad = await worker.fetch(azureReq({ text: "Hello", voice: "x\"><evil" }), e);
  assert.equal(bad.status, 400);
  const ssml = azureSsml("A < B & \"C\" isn't", "el-GR-NestorasNeural", undefined, 0.9);
  assert.ok(ssml.includes("A &lt; B &amp; &quot;C&quot; isn&apos;t"));
  assert.ok(ssml.includes('rate="-10%"'));
  assert.ok(ssml.includes('<voice name="el-GR-NestorasNeural">'));
  assert.ok(azureSsml("Hello", "en-US-AndrewMultilingualNeural", "el-GR", 1).includes('<lang xml:lang="el-GR">Hello</lang>'));
});

test("azure tts sends the key to Azure and returns the audio", async () => {
  const e = env({ AZURE_SPEECH_KEY: "secretkey", AZURE_SPEECH_REGION: "northeurope" });
  const real = globalThis.fetch;
  let seen: { url: string; key: string | null; fmt: string | null } | null = null;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const h = new Headers(init.headers);
    seen = { url: String(url), key: h.get("Ocp-Apim-Subscription-Key"), fmt: h.get("X-Microsoft-OutputFormat") };
    return new Response(new Uint8Array([1, 0, 2, 0]), { status: 200 });
  }) as typeof fetch;
  try {
    const res = await worker.fetch(azureReq({ text: "Hello", voice: "el-GR-NestorasNeural", rate: 0.9 }), e);
    assert.equal(res.status, 200);
    assert.equal((await res.arrayBuffer()).byteLength, 4);
    assert.equal(seen!.url, "https://northeurope.tts.speech.microsoft.com/cognitiveservices/v1");
    assert.equal(seen!.key, "secretkey");
    assert.equal(seen!.fmt, "raw-24khz-16bit-mono-pcm");
  } finally {
    globalThis.fetch = real;
  }
});

test("Socrates SSML: Andrew multilingual, Greek accent, slower, natural pitch", () => {
  const x = buildSocratesSsml("Know thyself.");
  assert.ok(x.includes('<voice name="en-US-AndrewMultilingualNeural">'));
  assert.ok(x.includes('<prosody rate="-10%"><lang xml:lang="el-GR">Know thyself.</lang></prosody>'));
  const y = buildSocratesSsml("Judged by men as wise.");
  assert.ok(y.includes('<lang xml:lang="el-GR">Judged </lang><lang xml:lang="en-US">by</lang><lang xml:lang="el-GR"> men </lang><lang xml:lang="en-US">as</lang><lang xml:lang="el-GR"> wise.</lang>'), y);
  assert.ok(x.startsWith("<speak ") && x.endsWith("</speak>"));
});

test("Socrates SSML: live text is cleaned, escaped and paced", () => {
  const live = "*strokes beard* Tell me, **Meletus**... who improves the young — the many <or> the one? [pauses] It's [[mood:wry]] simple & clear.";
  assert.equal(stripForSpeech(live), "Tell me, Meletus... who improves the young — the many <or> the one? It's simple & clear.");
  const x = buildSocratesSsml(live);
  const plain = x.replace(/<lang xml:lang="[^"]+">|<\/lang>/g, "");
  assert.ok(plain.includes('Tell me, <break time="150ms"/> Meletus <break time="350ms"/> who improves the young <break time="350ms"/> the many &lt;or&gt; the one? It&apos;s simple &amp; clear.'), plain);
  assert.ok(!x.includes("strokes") && !x.includes("*") && !x.includes("[pauses]"));
  assert.ok(buildSocratesSsml("Wait… what?").includes('Wait <break time="350ms"/> what?'));
  assert.equal(stripForSpeech("*nods slowly*"), "");
});

test("azure tts falls back to Ryan when Andrew is refused", async () => {
  const e = env({ AZURE_SPEECH_KEY: "k", AZURE_SPEECH_REGION: "northeurope" });
  const real = globalThis.fetch;
  const voices: string[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const v = /voice name="([^"]+)"/.exec(String(init.body))![1];
    voices.push(v);
    return v === "en-US-AndrewMultilingualNeural" ? new Response("no", { status: 400 }) : new Response(new Uint8Array([0, 0]), { status: 200 });
  }) as typeof fetch;
  try {
    const res = await worker.fetch(azureReq({ text: "Hello there." }), e);
    assert.equal(res.status, 200);
    // Andrew with the full SSML, Andrew plain (in case Azure refused the silence controls), then Ryan
    assert.deepEqual(voices, ["en-US-AndrewMultilingualNeural", "en-US-AndrewMultilingualNeural", "en-GB-RyanMultilingualNeural"]);
  } finally {
    globalThis.fetch = real;
  }
});

test("short words: only the spelled-out ones are cut out, so there are few language switches", () => {
  const out = accentWithShortWordsInEnglish("It&apos;s up to me by and as I am", "el-GR", "en-GB");
  assert.ok(out.includes('<lang xml:lang="en-GB">by</lang>') && out.includes('<lang xml:lang="en-GB">as</lang>'), out);
  assert.ok(out.includes("It&apos;s up to me") && !out.includes(">up<") && !out.includes(">I<"), out);
  assert.equal(accentWithShortWordsInEnglish("by as", "el-GR", "en-GB"), '<lang xml:lang="en-GB">by as</lang>');
  assert.equal(accentWithShortWordsInEnglish("As wise as Socrates.", "el-GR", "en-GB"), '<lang xml:lang="en-GB">As</lang><lang xml:lang="el-GR"> wise </lang><lang xml:lang="en-GB">as</lang><lang xml:lang="el-GR"> Socrates.</lang>');
  // the line the teacher reported: no short word on the list, so one single accent segment
  const line = "So I propose free meals at the town hall, the honour you give to the victors of the games.";
  assert.equal(accentWithShortWordsInEnglish(line, "el-GR", "en-GB"), `<lang xml:lang="el-GR">${line}</lang>`);
  assert.equal(accentWithShortWordsInEnglish("Wisdom.", "el-GR", "en-GB"), '<lang xml:lang="el-GR">Wisdom.</lang>');
  assert.equal(accentWithShortWordsInEnglish("A bypass, also assess.", "el-GR", "en-GB"), '<lang xml:lang="el-GR">A bypass, also assess.</lang>');
});

test("intonation: Azure silence controls and deliberate beats", () => {
  const x = buildSocratesSsml("Tell me, Meletus: who improves the young?");
  assert.ok(x.includes('<voice name="en-US-AndrewMultilingualNeural"><mstts:silence type="Leading-exact" value="40ms"/>'), x);
  assert.ok(x.includes('<mstts:silence type="Comma-exact" value="170ms"/>') && x.includes('<mstts:silence type="Tailing-exact" value="280ms"/>'));
  assert.equal(addDeliberatePauses("Tell me, Meletus: who?"), 'Tell me, <break time="150ms"/> Meletus: <break time="200ms"/> who?');
  assert.equal(addDeliberatePauses("But tell me, friend."), 'But tell me, <break time="150ms"/> friend.');
  assert.equal(addDeliberatePauses("Athens, my city."), "Athens, my city.");
  assert.equal(addDeliberatePauses("At 3:30 we met."), "At 3:30 we met.");
});

test("azure tts retries without silence controls if Azure refuses them", async () => {
  const e = env({ AZURE_SPEECH_KEY: "k", AZURE_SPEECH_REGION: "northeurope" });
  const real = globalThis.fetch;
  const bodies: string[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const b = String(init.body); bodies.push(b);
    return b.includes("mstts:silence") ? new Response("bad", { status: 400 }) : new Response(new Uint8Array([0, 0]), { status: 200 });
  }) as typeof fetch;
  try {
    const res = await worker.fetch(azureReq({ text: "Tell me, friend." }), e);
    assert.equal(res.status, 200);
    assert.equal(bodies.length, 2);
    assert.ok(bodies[1].includes("AndrewMultilingual") && !bodies[1].includes("mstts:silence") && !bodies[1].includes('break time="150ms"'));
  } finally {
    globalThis.fetch = real;
  }
});

test("speed 0.92 is a rate of -8%", () => {
  assert.ok(buildSocratesSsml("Hello there.", { speed: 0.92 }).includes('<prosody rate="-8%">'));
  assert.ok(buildSocratesSsml("Hello there.", { speed: 0.95 }).includes('<prosody rate="-5%">'));
});

test("speed 0.94 is a rate of -6%", () => {
  assert.ok(buildSocratesSsml("Hello there.", { speed: 0.94 }).includes('<prosody rate="-6%">'));
});

test("speed 1 is normal speed (+0%)", () => {
  assert.ok(buildSocratesSsml("Hello there.", { speed: 1 }).includes('<prosody rate="+0%">'));
});

test("plain British voices get no accent language", () => {
  const s = azureSsml("Hello there.", "en-GB-ThomasNeural", undefined, 1);
  assert.ok(s.includes('<voice name="en-GB-ThomasNeural">'));
  assert.ok(s.includes('xml:lang="en-GB"'));
  assert.ok(!s.includes("el-GR"));
});

const kokoroReq = (body: unknown) =>
  new Request("https://w.example/tts-kokoro", {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Session-Code": "agora", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

test("hosted Kokoro is disabled until the DeepInfra key is set", async () => {
  const res = await worker.fetch(kokoroReq({ text: "Hello", voice: "bm_george" }), env());
  assert.equal(res.status, 404);
});

test("hosted Kokoro validates input and sends the key and model to DeepInfra", async () => {
  const e = env({ DEEPINFRA_API_KEY: "dikey" });
  assert.equal((await worker.fetch(kokoroReq({ text: "Hello", voice: "x\"; drop" }), e)).status, 400);
  assert.equal((await worker.fetch(kokoroReq({ text: "*nods*", voice: "bm_george" }), e)).status, 400);
  const real = globalThis.fetch;
  let seen: { url: string; auth: string | null; body: { model: string; input: string; voice: string; speed: number; response_format: string } } | null = null;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen = { url: String(url), auth: new Headers(init.headers).get("Authorization"), body: JSON.parse(String(init.body)) };
    return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "Content-Type": "audio/wav" } });
  }) as typeof fetch;
  try {
    const res = await worker.fetch(kokoroReq({ text: "*nods* Know thyself.", voice: "bm_george", speed: 0.9 }), e);
    assert.equal(res.status, 200);
    assert.equal((await res.arrayBuffer()).byteLength, 4);
    assert.equal(seen!.url, "https://api.deepinfra.com/v1/openai/audio/speech");
    assert.equal(seen!.auth, "Bearer dikey");
    assert.equal(seen!.body.model, "hexgrad/Kokoro-82M");
    assert.equal(seen!.body.input, "Know thyself.");
    assert.equal(seen!.body.voice, "bm_george");
    assert.equal(seen!.body.speed, 0.9);
  } finally {
    globalThis.fetch = real;
  }
});
