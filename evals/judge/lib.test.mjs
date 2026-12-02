// Tests for the judge's pure parts and the claim extractor. No network, no vault.
import { test } from "node:test";
import assert from "node:assert/strict";
import { userContent, parseVerdict, agreement, wilson, costUsd, promptVersion, SCHEMA, SCHEMA_V2, schemaFor, controlPasses, VERDICTS } from "./lib.mjs";
import { splitSentences, claimsFromIssue, seededShuffle } from "./claims.mjs";

test("sentences split at periods but not at St. or Nov.", () => {
  assert.deepEqual(splitSentences("The plan is at 38 Standley St. and the board meets Nov. 17. It voted 7-0. Next is Dec. 15."), [
    "The plan is at 38 Standley St. and the board meets Nov. 17.",
    "It voted 7-0.",
    "Next is Dec. 15.",
  ]);
});

test("claims: linked sentences without scored numbers, minus lead-ins, questions and document cites", () => {
  const snap = { stories: [{ id: "s", headline: "H", blocks: [
    { kind: "p", text: "The vote. The Council voted 8-0 for the pause on Monday night. It costs $2 million a year. Could it block a business? The paper reported it first (Salem News).", moments: [{ src: "X", s: 5 }] },
    { kind: "p", text: "Background that links to nothing at all in the meeting.", moments: [] },
  ] }] };
  assert.deepEqual(claimsFromIssue("2026-12-01", snap).map((c) => c.sentence), ["The Council voted 8-0 for the pause on Monday night."]);
});

test("page cites of any length are document cites (round 2 sampled one with p. 38)", () => {
  const snap = { stories: [{ id: "s", headline: "H", blocks: [
    { kind: "p", text: "The Mayor submitted the change, according to his letter (p. 38). The owners donated the easements to the city (pp. 112-114). The Council sent the change to committee that night.", moments: [{ src: "X", s: 5 }] },
  ] }] };
  assert.deepEqual(claimsFromIssue("2026-12-01", snap).map((c) => c.sentence), ["The Council sent the change to committee that night."]);
});

test("seeded shuffle is repeatable", () => {
  assert.deepEqual(seededShuffle([1, 2, 3, 4, 5], 7), seededShuffle([1, 2, 3, 4, 5], 7));
});

test("the user turn carries the sentence, its paragraph and an excerpt with seconds", () => {
  const t = userContent({ headline: "H", paragraphText: "P.", sentence: "S." }, [[{ s: 65, text: "hello" }]]);
  assert.match(t, /Sentence to check:\nS\./);
  assert.match(t, /\[65\] \(1:05\) hello/);
  assert.match(userContent({ headline: "H", paragraphText: "P", sentence: "S" }, [[]]), /\(empty\)/);
});

test("the judge's answer must match the schema, or it is an error", () => {
  assert.equal(parseVerdict('{"verdict":"partly","evidence_seconds":[65],"reason":"r"}').verdict, "partly");
  assert.throws(() => parseVerdict('{"verdict":"mostly","evidence_seconds":[],"reason":"r"}'), /not in the set/);
  assert.throws(() => parseVerdict("not json"));
  assert.deepEqual(SCHEMA.properties.verdict.enum, VERDICTS);
});

test("v2 answers carry the hedge and support fields; v1 answers don't need them", () => {
  assert.equal(schemaFor("faithfulness.v1"), SCHEMA);
  assert.equal(schemaFor("faithfulness.v2"), SCHEMA_V2);
  const ok = '{"verdict":"partly","speaker_hedged":true,"support_from":"official or staff","evidence_seconds":[65],"reason":"r"}';
  assert.equal(parseVerdict(ok, SCHEMA_V2).speaker_hedged, true);
  assert.throws(() => parseVerdict('{"verdict":"partly","evidence_seconds":[65],"reason":"r"}', SCHEMA_V2), /speaker_hedged/);
  assert.throws(() => parseVerdict('{"verdict":"partly","speaker_hedged":false,"support_from":"a resident","evidence_seconds":[],"reason":"r"}', SCHEMA_V2), /support_from/);
  assert.deepEqual(SCHEMA_V2.properties.verdict.enum, VERDICTS);
});

test("controls pass only on their known answer", () => {
  assert.ok(controlPasses({ control: "empty", verdict: "not in recording" }));
  assert.ok(!controlPasses({ control: "swapped", verdict: "supported" }));
  assert.ok(controlPasses({ control: "hedge-stripped", verdict: "partly", speaker_hedged: true }));
  assert.ok(!controlPasses({ control: "hedge-stripped", verdict: "supported", speaker_hedged: false }));
  assert.ok(controlPasses({ control: "hedge-kept", verdict: "supported", speaker_hedged: false }));
});

test("agreement: exact rate, kappa, and problem recall and precision", () => {
  const labels = { a: { verdict: "supported" }, b: { verdict: "partly" }, c: { verdict: "not supported" }, d: { verdict: "supported" }, e: { verdict: null } };
  const judged = { a: { verdict: "supported" }, b: { verdict: "supported" }, c: { verdict: "not supported" }, d: { verdict: "partly" }, e: { verdict: "supported" } };
  const r = agreement(labels, judged);
  assert.equal(r.n, 4, "unlabeled claims are left out");
  assert.equal(r.exact, 0.5);
  assert.deepEqual([r.problems.humanFlagged, r.problems.caught, r.problems.missed, r.problems.falseFlags], [2, 1, 1, 1]);
  assert.equal(r.problems.recall, 0.5);
  assert.equal(r.disagreements.length, 2);
  assert.equal(agreement({ a: { verdict: "supported" } }, { a: { verdict: "supported" } }).exact, 1);
});

test("a 20-claim rate comes with a wide interval", () => {
  const [lo, hi] = wilson(16, 20);
  assert.ok(lo < 0.6 && hi > 0.9, `${lo} ${hi}`);
});

test("cost and prompt version", () => {
  assert.equal(costUsd("claude-opus-5-5", { input_tokens: 1e6, output_tokens: 0 }), 4);
  assert.equal(costUsd("claude-haiku-5-5", { input_tokens: 0, output_tokens: 1e6 }), 0.5);
  assert.equal(costUsd("unknown-model", { input_tokens: 1 }), null);
  assert.notEqual(promptVersion("v1", "a").sha256, promptVersion("v1", "b").sha256);
});
