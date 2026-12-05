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
test("directive never contains prosecutor or official names", () => {
  const roles = { prosecutors: ["Zeno", "Kyra"], presidingTitle: "Chair", juryAddress: "men of Athens" } as never;
  for (const speaker of ["prosecutor", "presiding", "juror", "other"]) {
    const d = buildDirective({ phase: "free", speaker, inputType: "question", length: "short", roles, prosecutorName: "Kyra" } as never);
    assert.doesNotMatch(d, /Zeno|Kyra|Chair/);
    assert.match(d, /never speak a prosecutor/i);
  }
});
