import { test } from "node:test";
import assert from "node:assert/strict";
import { wordsToCharTimes } from "../src/control/tts/phonon.ts";

test("word times spread over the characters of each word", () => {
  const t = wordsToCharTimes("Tell me, Meletus.", [
    { text: "Tell", start: 0.1, end: 0.3 }, { text: "me,", start: 0.3, end: 0.4 }, { text: "Meletus.", start: 0.5, end: 1.0 },
  ]);
  assert.equal(t.start.length, 17);
  assert.equal(t.start[0], 0.1);
  assert.ok(Math.abs(t.end[3] - 0.3) < 1e-9);
  assert.equal(t.start[9], 0.5);           // "M" of Meletus
  assert.ok(t.start[12] > 0.5 && t.start[12] < 1.0);
  assert.ok(t.start.every((x) => Number.isFinite(x)));   // gaps filled
});

import { buildDirective } from "../src/shared/prompt.ts";
test("plain answers: the directive leaves out court officials", () => {
  const roles = { prosecutors: ["Meletus"], presidingTitle: "Archon", juryAddress: "men of Athens" } as never;
  const base = { phase: "free", speaker: "other", inputType: "question", length: "short", roles } as never;
  const normal = buildDirective(base);
  const plain = buildDirective({ ...(base as object), plain: true } as never);
  assert.match(normal, /Court officials today/);
  assert.doesNotMatch(plain, /Court officials today|Meletus/);
  assert.match(plain, /plain answer/);
});

test("plain answers: no prosecutor or official names in the speaker line", () => {
  const roles = { prosecutors: ["Meletus"], presidingTitle: "Archon", juryAddress: "men of Athens" } as never;
  const d = buildDirective({ phase: "free", speaker: "prosecutor", inputType: "question", length: "short", roles, prosecutorName: "Meletus", plain: true } as never);
  assert.doesNotMatch(d, /Meletus|Archon/);
});
