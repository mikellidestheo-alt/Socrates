import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseHead, parseReply, parseTagBody, stripTags, looksLikeSafeguardConcern } from "../src/shared/tags.ts";
import { SentenceSplitter, splitSentences } from "../src/shared/sentences.ts";
import { applyPronunciations } from "../src/shared/pronounce.ts";
import { correctNames, levenshtein } from "../src/shared/names.ts";
import { parseFallbacks, parseSetPieces, fillPlaceholders } from "../src/shared/parse.ts";
import { buildDirective, buildSystemPrompt, type TurnInfo } from "../src/shared/prompt.ts";
import { parseSpeakerChoice } from "../src/shared/speaker.ts";

const read = (p: string) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("tag: full tag parsed and removed", () => {
  const r = parseReply("[[mood:wry gaze:jury]] Men of Athens, hear me.");
  assert.equal(r.tag.mood, "wry");
  assert.equal(r.tag.gaze, "jury");
  assert.equal(r.text, "Men of Athens, hear me.");
});
test("tag: streaming waits until the tag is complete", () => {
  assert.equal(parseHead("[[mo").resolved, false);
  assert.equal(parseHead("[[mood:stern gaze:prose").resolved, false);
  const h = parseHead("[[mood:stern gaze:prosecutor flag:rude]] You");
  assert.equal(h.resolved, true);
  assert.deepEqual(h.tag.flags, ["rude"]);
  assert.equal(h.rest, "You");
});
test("tag: missing tag falls back, text intact", () => {
  const h = parseHead("Well, Meletus, tell me.");
  assert.equal(h.resolved, true);
  assert.equal(h.hadTag, false);
  assert.equal(h.rest, "Well, Meletus, tell me.");
});
test("tag: safeguard and invalid values", () => {
  assert.equal(parseTagBody("safeguard").safeguard, true);
  assert.equal(parseHead("[[safeguard]]").tag.safeguard, true);
  const t = parseTagBody("mood:angry gaze:ceiling");
  assert.equal(t.mood, "neutral");
});
test("tag: stray tags never reach the voice", () => {
  assert.equal(stripTags("Hello [[mood:wry]] there"), "Hello there");
});
test("safeguard keyword net", () => {
  assert.ok(looksLikeSafeguardConcern("someone at home has been hitting me"));
  assert.ok(looksLikeSafeguardConcern("this isn't part of the trial but I need help"));
  assert.ok(!looksLikeSafeguardConcern("Socrates, you corrupted the young men of Athens."));
});

test("sentences: basic splitting and abbreviations", () => {
  const out = splitSentences("Mr. Meletus, you are wrong. Is that so? It is 3.5 times worse! Yes.");
  assert.deepEqual(out, ["Mr. Meletus, you are wrong.", "Is that so?", "It is 3.5 times worse!", "Yes."]);
});
test("sentences: streaming emits only complete sentences", () => {
  const sp = new SentenceSplitter({ firstChunkMax: 0, minLen: 5 });
  const got: string[] = [];
  for (const ch of ["Tell me, Mele", "tus. Who impro", "ves them? A", "ll of us."]) got.push(...sp.push(ch));
  got.push(...sp.flush());
  assert.deepEqual(got, ["Tell me, Meletus.", "Who improves them?", "All of us."]);
});
test("sentences: long first sentence is cut at a clause", () => {
  const sp = new SentenceSplitter({ firstChunkMax: 80, minLen: 5 });
  const long = "Men of Athens, I am told that you have heard many things about me from my accusers, and that you believe them";
  const out = sp.push(long + " ");
  assert.ok(out.length >= 1 && out[0].endsWith(","), JSON.stringify(out));
});

test("pronunciations apply case-insensitively with possessives", () => {
  const map = { Socrates: "Sock-ra-teez", Meletus: "Mel-it-us" };
  assert.equal(applyPronunciations("Socrates asked Meletus's friend.", map), "Sock-ra-teez asked Mel-it-us's friend.");
  assert.equal(applyPronunciations("socrates", map), "Sock-ra-teez");
});

const nameCfg = JSON.parse(read("content/name-corrections.json"));
test("names: exact variants incl. multi-word", () => {
  assert.equal(correctNames("so Militus says the Demon ion is new", nameCfg), "so Meletus says the daimonion is new");
  assert.equal(correctNames("chair a phone went to Delfy", nameCfg), "Chaerephon went to Delphi");
});
test("names: fuzzy fixes near-misses but protects real words", () => {
  assert.equal(correctNames("Meletis is lying", nameCfg), "Meletus is lying");
  assert.equal(correctNames("The critics say you are guilty", nameCfg), "The critics say you are guilty");
  assert.equal(correctNames("it's just antics and a melody", nameCfg), "it's just antics and a melody");
  assert.equal(correctNames("Alcibiadez betrayed us", nameCfg), "Alcibiades betrayed us");
});
test("levenshtein", () => {
  assert.equal(levenshtein("kitten", "sitting", 5), 3);
});

test("content files parse", () => {
  const sp = parseSetPieces(read("content/setpieces.md"));
  assert.ok(sp.length >= 6);
  assert.ok(sp.every((s) => s.paragraphs.length > 0 && s.label));
  const fb = parseFallbacks(read("content/fallback-lines.md"));
  assert.ok(fb.find((g) => g.id === "holding")!.lines.length >= 8);
  assert.equal(fillPlaceholders("Now, {prosecutor}, {presiding}.", { prosecutor: "Meletus", presiding: "Archon" }), "Now, Meletus, Archon.");
  const pron = JSON.parse(read("content/pronunciations.json"));
  assert.ok(pron.words.Socrates);
});

test("prompt: system prompt is stable and directive reflects the turn", () => {
  const src = { persona: read("content/persona.md"), keyPassages: read("content/sources/key-passages.md"), apologyPlato: "A", apologyXenophon: "B" };
  assert.equal(buildSystemPrompt(src), buildSystemPrompt(src));
  assert.ok(!buildSystemPrompt(src).includes("<!--"));
  const d = buildDirective({
    phase: "cross", speaker: "prosecutor", inputType: "question", length: "short",
    roles: { prosecutors: ["Zeno", "Kyra"], presidingTitle: "Chair", juryAddress: "men of Athens" }, prosecutorName: "Kyra", moodOverride: "stern",
  });
  assert.match(d, /Cross-examination/);
  assert.doesNotMatch(d, /Zeno|Kyra|Chair/);   // names from Settings never reach Claude
  assert.match(d, /never speak a prosecutor/i);
  assert.match(d, /honourable prosecutor/);        // address by role for a prosecutor
  assert.match(d, /not open every reply with an address/i);
  assert.match(d, /one to three sentences/);
  assert.match(d, /mood:stern/);
});

test("directive relaxes name rules for Kokoro voices (D94)", () => {
  const base = { phase: "cross", speaker: "prosecutor", inputType: "question", length: "short", roles: { prosecutors: ["Zeno"], presidingTitle: "Chair", juryAddress: "men of Athens" }, prosecutorName: "Zeno" } as never as TurnInfo;
  const d = buildDirective({ ...base, greekOk: true });
  assert.match(d, /reads Greek names and words well/);
  assert.doesNotMatch(d, /Zeno|Chair/);
  assert.doesNotMatch(buildDirective(base), /reads Greek names/);
});

test("safeguard net does not fire on ordinary trial talk", () => {
  assert.ok(!looksLikeSafeguardConcern("That is not the case, Socrates."));
  assert.ok(!looksLikeSafeguardConcern("You hit the nail on the head."));
  assert.ok(looksLikeSafeguardConcern("This is outside the trial, I need to tell someone."));
});

test("who is speaking: presiding is not a prosecutor (D89)", () => {
  assert.deepEqual(parseSpeakerChoice("presiding"), { speaker: "presiding" });
  assert.deepEqual(parseSpeakerChoice("p0"), { speaker: "prosecutor", prosecutorIndex: 0 });
  assert.deepEqual(parseSpeakerChoice("p2"), { speaker: "prosecutor", prosecutorIndex: 2 });
  assert.deepEqual(parseSpeakerChoice("juror"), { speaker: "juror" });
  assert.deepEqual(parseSpeakerChoice("other"), { speaker: "other" });
});

test("pronunciations: Kokoro keeps only its own short list; the shared list is for the other voices (D92)", () => {
  const pron = JSON.parse(readFileSync("content/pronunciations.json", "utf8")) as { words: Record<string, string>; kokoro?: Record<string, string> };
  assert.equal(applyPronunciations("Socrates asked.", pron.kokoro ?? {}), "Socrates asked.");
  assert.equal(applyPronunciations("Socrates asked.", pron.words), "Sokrahtis asked.");
  assert.equal(applyPronunciations("He denied it.", pron.kokoro ?? {}), "He dinighd it.");
});
