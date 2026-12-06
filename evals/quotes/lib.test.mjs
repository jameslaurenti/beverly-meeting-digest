import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isStatement, statementsFromIssue, excerpt, blindContent, compareContent, parseAnswer, triage,
  BLIND_SCHEMA, COMPARE_SCHEMA, WINDOW,
} from "./lib.mjs";

const snap = {
  videos: { SC: "5xJgA-6_Sgo", CC: "tu6PPEf7HsE" },
  stories: [
    {
      id: "phones",
      headline: "A phone ban",
      blocks: [
        { kind: "p", text: "The bill would ban phones all day.", moments: [], documents: 1 },
        { kind: "p", text: "Cushing opposes the bill as written.", moments: [{ src: "SC", s: 1116 }, { src: "SC", s: 1130 }], documents: 0 },
        { kind: "p", text: "A group called the age check “invasive and discriminatory” (Boston.com).", moments: [], documents: 1 },
        { kind: "caption", text: "Photo: the superintendent said nothing here.", moments: [{ src: "SC", s: 5 }], documents: 0 },
        { kind: "li", text: "The Council voted 8-0 to approve the forecast.", moments: [{ src: "CC", s: 5220 }], documents: 0 },
      ],
    },
  ],
};

test("isStatement: a speech or stance verb, or a quotation", () => {
  assert.ok(isStatement("He said the money isn't there."));
  assert.ok(isStatement("She would rather wait."));
  assert.ok(isStatement("Members called it “a half measure.”"));
  assert.ok(!isStatement("The Council voted 8-0 to approve the forecast."));
  assert.ok(!isStatement("The expected shortfall is $1.63 million."));
});

test("statementsFromIssue: linked statements to check, quotes without a link to check by hand", () => {
  const { checks, byHand } = statementsFromIssue("2026-12-07", snap);
  assert.deepEqual(checks.map((c) => c.id), ["2026-12-07:phones:2"]);
  // Two pills 14 s apart in one recording are one link, so the window isn't read twice.
  assert.deepEqual(checks[0].links, [{ video: "5xJgA-6_Sgo", s: 1116 }]);
  assert.equal(checks[0].headline, "A phone ban");
  assert.deepEqual(byHand.map((b) => b.id), ["2026-12-07:phones:3"]);
});

test("excerpt: the caption lines inside the window", () => {
  const blocks = [{ s: 1000, text: "a" }, { s: 1026, text: "b" }, { s: 1356, text: "c" }, { s: 1357, text: "d" }];
  assert.deepEqual(excerpt(blocks, 1116).map((b) => b.text), ["b", "c"]);
  assert.equal(WINDOW.before, 90);
});

test("blindContent: captions only, never the digest's paragraph or headline", () => {
  const st = { headline: "A phone ban", text: "Cushing opposes the bill as written.", links: [{ video: "x", s: 1116, meeting: "2026-12-02_school-committee" }] };
  const out = blindContent(st, [[{ s: 1116, text: ">> we're now going to ask them to be the cell phone police" }]]);
  assert.match(out, /2026-12-02_school-committee; linked moment at 1116 s \(18:36\)/);
  assert.match(out, /\[1116\] \(18:36\) >> we're now/);
  assert.doesNotMatch(out, /opposes|phone ban/);
  const cmp = compareContent(st, { main_point: "No money for enforcement." }, [[]]);
  assert.match(cmp, /Paragraph under review:\nCushing opposes/);
  assert.match(cmp, /No money for enforcement/);
  assert.match(cmp, /\(empty\)/);
});

const good = {
  carries_main_point: "yes", stance_fit: "fits", framing_words: [], dropped_caveat: false,
  aside_as_position: false, quote_accurate: "close", verdict: "fair", suggestion: "", reason: "ok",
};

test("parseAnswer: required fields and enums", () => {
  assert.deepEqual(parseAnswer(JSON.stringify(good), COMPARE_SCHEMA), good);
  assert.throws(() => parseAnswer({ ...good, verdict: "fine" }, COMPARE_SCHEMA), /verdict not in the set/);
  assert.throws(() => parseAnswer({ ...good, dropped_caveat: "no" }, COMPARE_SCHEMA), /true or false/);
  const { reason, ...noReason } = good;
  assert.throws(() => parseAnswer(noReason, COMPARE_SCHEMA), /missing reason/);
  assert.throws(() => parseAnswer({ speaker: "x", main_point: "y", stance: "neutral", reasons: [], caveats: [], asides: [], evidence_seconds: [] }, BLIND_SCHEMA), /stance not in the set/);
});

test("triage: James for judgment calls and bad quotes, Claude for rewords and mixed signals", () => {
  assert.equal(triage(good), "fair");
  assert.equal(triage({ ...good, verdict: "ask James" }), "James");
  assert.equal(triage({ ...good, quote_accurate: "altered" }), "James");
  assert.equal(triage({ ...good, quote_accurate: "not found" }), "James");
  assert.equal(triage({ ...good, verdict: "reword" }), "Claude");
  assert.equal(triage({ ...good, aside_as_position: true }), "Claude");
  assert.equal(triage({ ...good, stance_fit: "overstates" }), "Claude");
  assert.equal(triage({ ...good, carries_main_point: "partly" }), "Claude");
});
