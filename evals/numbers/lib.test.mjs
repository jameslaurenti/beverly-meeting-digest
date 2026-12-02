// Tests for the number check. Synthetic text only: no transcript from the vault is used here, so
// these run anywhere, including CI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyNumbers, spokenNumbers, agree, transcriptBlocks, checkParagraph, summaryConsistency, sigDigits } from "./lib.mjs";

const kinds = (t) => copyNumbers(t).map((n) => [n.raw, n.kind]);

test("copy numbers: money, percents and counts are found; dates, years, addresses and codes are not", () => {
  assert.deepEqual(kinds("The gap is $1,628,672, down from $7.1 million, about 22% above budget, for 179 apartments."), [
    ["$1,628,672", "money"], ["$7.1 million", "money"], ["22%", "percent"], ["179", "count"],
  ]);
  assert.deepEqual(kinds("On December 15, 2026, in FY2028, at 37 Enon St, Ward 5, under Chapter 70, OSRD site plan #13-25 (p. 11), at 6:30 pm."), []);
  assert.deepEqual(kinds("A house dating to about 1700, on a 4.38-acre lot."), [["4.38", "count"]]);
});

test("votes and small counts are listed but not scored", () => {
  assert.deepEqual(kinds("The motion passed 5-4, with 10 conditions."), [["5-4", "vote"], ["10", "small count"]]);
  const r = checkParagraph("It passed 7-0 with 3 conditions.", [{ blocks: [{ s: 10, text: "seven to nothing, three conditions" }], s: 10 }]);
  assert.deepEqual(r.map((x) => x.status), ["not scored (vote)", "not scored (small count)"]);
});

test("significant digits as written", () => {
  assert.equal(sigDigits("1.63"), 3);
  assert.equal(sigDigits("1,628,672"), 7);
  assert.equal(sigDigits("500"), 1);
  assert.equal(sigDigits("62,000"), 2);
});

test("spoken numbers: digits with a scale, number words, half a million", () => {
  const v = (t) => spokenNumbers(t).map((n) => n.value);
  assert.deepEqual(v("a 7.1 million dollar deficit"), [7.1e6]);
  assert.deepEqual(v("half a million dollars, 503,000"), [503000, 5e5]);
  assert.deepEqual(v("two members were absent"), [2]);
});

test("agreement: exact, rounded, cut short, and the unit left unsaid", () => {
  const c = (raw) => copyNumbers(raw)[0];
  const t = (text) => spokenNumbers(text)[0];
  assert.equal(agree(c("$837,000"), t("837,000")), "exact");
  assert.equal(agree(c("$1.63 million"), t("1,628,672")), "rounded");
  assert.equal(agree(c("$62,621"), t("the 62,000 back into the budget")), "rounded", "speakers cut digits");
  assert.equal(agree(c("$1.63 million"), t("down to 1.6.")), "unit dropped");
  assert.equal(agree(c("$1.63 million"), t("2.6 million")), null);
  assert.equal(agree(c("179 apartments"), t("178")), null, "a 3-digit count does not round to its neighbour");
});

test("a paragraph is checked against the transcript around its linked moment", () => {
  const md = [
    "**[00:00:10](https://www.youtube.com/watch?v=abc&t=10s)** Good evening.",
    "**[00:20:00](https://www.youtube.com/watch?v=abc&t=1200s)** the gap is now 1,628,672 for next year",
    "**[01:00:00](https://www.youtube.com/watch?v=abc&t=3600s)** state aid came in 1.48 million over",
  ].join("\n");
  const blocks = transcriptBlocks(md);
  assert.equal(blocks.length, 3);
  const r = checkParagraph("The gap is $1,628,672, and state aid beat estimates by $1,480,060. A $9.9 million line is new.", [{ blocks, s: 1190 }], { documents: 1 });
  assert.deepEqual(r.map((x) => [x.raw, x.status]), [
    ["$1,628,672", "found"],
    ["$1,480,060", "elsewhere"],
    ["$9.9 million", "not found, paragraph cites a document"],
  ]);
  assert.equal(r[0].offset, 10);
  assert.deepEqual(checkParagraph("The gap is $1.6 million.", []).map((x) => x.status), ["no transcript"]);
});

test("summary numbers must appear in the story's own body", () => {
  const story = {
    headline: "The gap: $1.63 million",
    dek: "Down from $7.1 million; the vote was 7-0; a $4 million line is new.",
    blocks: [{ text: "The gap is now $1,628,672." }, { text: "Last year's forecast was $7.1 million. The vote was 7-0." }],
  };
  const out = summaryConsistency(story);
  assert.deepEqual(out.filter((x) => x.status === "not in body").map((x) => x.raw), ["$4 million"]);
});
