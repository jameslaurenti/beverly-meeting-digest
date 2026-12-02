import { test } from "node:test";
import assert from "node:assert/strict";
import { sentenceWith, drawItems, score, excerptFor } from "./spotcheck.mjs";

test("sentenceWith finds the sentence, across a decimal point", () => {
  const p = "The new estimate. That gap is now $1.6 million, the analyst said. It is up from before.";
  assert.equal(sentenceWith(p, "$1.6 million"), "That gap is now $1.6 million, the analyst said.");
  assert.equal(sentenceWith("One line only, $5", "$5"), "One line only, $5");
  assert.equal(sentenceWith("Beverly budgeted $3,822,975 (p. 38). Next one.", "$3,822,975"), "Beverly budgeted $3,822,975 (p. 38).");
});

const snap = {
  videos: { A: "vidA" },
  stories: [{ id: "s", headline: "H", blocks: [
    { text: "Cost is $10. Then $20 more.", moments: [{ src: "A", s: 100 }] },
    { text: "Unlinked $30.", moments: [] },
  ] }],
};
const results = { "2026-01-01": { published: { perNumber: [
  { story: "s", paragraph: 0, raw: "$10", status: "found" },
  { story: "s", paragraph: 0, raw: "$20", status: "not found" },
  { story: "s", paragraph: 0, raw: "$20", status: "not found" },
  { story: "s", paragraph: 1, raw: "$30", status: "not found" },
] } } };

test("drawItems keeps linked numbers, one per paragraph, and links a minute early", () => {
  const items = drawItems(results, { "2026-01-01": snap }, {}, 1, { "not found": 5, elsewhere: 5, found: 5 });
  assert.equal(items.length, 1); // $10 shares the paragraph; $30 has no link
  assert.equal(items[0].id, "c01");
  assert.equal(items[0].number, "$20");
  assert.equal(items[0].sentence, "Then $20 more.");
  assert.equal(items[0].links[0].url, "https://www.youtube.com/watch?v=vidA&t=40s");
});

test("drawItems leaves out the digest's declared math", () => {
  const notes = { "2026-01-01": { s: [{ number: "$20" }] } };
  const items = drawItems(results, { "2026-01-01": snap }, notes, 1, { "not found": 5, elsewhere: 5, found: 5 });
  assert.deepEqual(items.map((x) => x.number), ["$10"]);
});

test("excerptFor takes the check's window, in the public video's seconds, through an alias", () => {
  const transcripts = new Map([["priv", { blocks: [{ s: 0, text: "early" }, { s: 131, text: "about 2.5 million" }, { s: 450, text: "late" }] }]]);
  const aliases = { pub: { transcript_video: "priv", offset: 31 } };
  const [g] = excerptFor({ moments: [{ src: "A", s: 100 }] }, { A: "pub" }, transcripts, aliases);
  assert.equal(g.video, "pub");
  assert.deepEqual(g.lines, [{ s: 100, t: "about 2.5 million", n: true }]);
});

test("score separates real errors, missed traces and wrong passes", () => {
  const items = [
    { id: "c01", call: "not found" }, { id: "c02", call: "not found" },
    { id: "c03", call: "found" }, { id: "c04", call: "found" }, { id: "c05", call: "elsewhere" },
    { id: "c06", call: "not found" },
  ];
  const s = score(items, {
    c01: { said: "different" }, c02: { said: "matches" }, c06: { said: "on screen", right: "yes" },
    c03: { said: "matches" }, c04: { said: "not here", right: "no" },
  });
  assert.equal(s.answered, 5);
  assert.deepEqual(s.flagsOnScreen, ["c06"]);
  assert.deepEqual(s.flagsRealErrors, ["c01"]);
  assert.deepEqual(s.flagsSaidAndMatch, ["c02"]);
  assert.deepEqual(s.foundButWrong, ["c04"]);
  assert.equal(s.foundAndMatch, 1);
  assert.equal(s.table["not found"].different, 1);
});
