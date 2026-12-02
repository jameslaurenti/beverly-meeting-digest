import { test } from "node:test";
import assert from "node:assert/strict";
import { jsxText, moments, extractIssue, wordDistance, wordsInCommon, alignBlocks, diffIssues, passCommit, passLines } from "./lib.mjs";

// A page in the house pattern, cut down to what the extractor reads.
const page = (body) => `
export default function DigestIssue12() {
  return (
    <div>
      <header className="border-b">
        <p className="text-debt">Issue No. 12 &middot; Week of November 30</p>
        <h1>Beverly Meeting Digest</h1>
        <p className="mt-5 text-xl">The Council voted on the budget, and the Planning Board met.</p>
      </header>
      ${body}
    </div>
  );
}`;

const story = (id, headline, paras, dek = "A summary line.") => `
        <section
          id="${id}"
          data-dek={"${dek}"}
          className={SECTION}
        >
          <Eyebrow>01 &middot; Council</Eyebrow>
          <H2>${headline}</H2>
          <From>City Council &middot; Monday, November 30</From>
          ${paras.map((p) => `<p className={BODY}>${p}</p>`).join("\n          ")}
        </section>`;

test("JSX text keeps words, string literals and link text; drops markup and pills", () => {
  const frag = `<b>The vote.</b>{" "}
            The Council voted <Fig>9-0</Fig> to approve the
            &ldquo;ten-footer&rdquo; plan <Src href={SN}>(Salem News)</Src>. <Moment src={CC1130} s={4521} />
            {/* a note to self */}`;
  assert.equal(jsxText(frag), "The vote. The Council voted 9-0 to approve the “ten-footer” plan (Salem News).");
  assert.deepEqual(moments(frag), [{ src: "CC1130", s: 4521 }]);
});

test("an issue page becomes its lede and stories, with the second each paragraph links to", () => {
  const src = page(
    story("budget", "The Council passes the budget", [
      `The vote was 9-0. <Moment src={CC} s={100} />`,
      `Two councilors spoke against the fee. <Moment src={CC} s={200} />`,
    ]) +
      `<section id="ahead" className={SECTION}><h2>Coming up</h2><ul>{ahead.map((e) => (<li key={e.what}>{e.what}</li>))}</ul></section>`,
  );
  const issue = extractIssue(src);
  assert.equal(issue.number, 12);
  assert.equal(issue.lede, "The Council voted on the budget, and the Planning Board met.");
  assert.equal(issue.stories.length, 2);
  const [b, ahead] = issue.stories;
  assert.equal(b.id, "budget");
  assert.equal(b.headline, "The Council passes the budget");
  assert.equal(b.dek, "A summary line.");
  assert.equal(b.from, "City Council · Monday, November 30");
  assert.deepEqual(b.blocks.map((x) => [x.text, x.moments[0].s]), [
    ["The vote was 9-0.", 100],
    ["Two councilors spoke against the fee.", 200],
  ]);
  assert.equal(ahead.headline, "Coming up");
  assert.deepEqual(ahead.blocks, [], "data-driven lists are not copy");
});

test("list items inside a paragraph-free list are blocks; nested markup is flattened", () => {
  const src = page(`<section id="also"><h2>Also</h2><ul><li><b>Golf.</b>{" "}A fairway closes. <Moment src={X} s={5} /></li><li>Parks.</li></ul></section>`);
  const [also] = extractIssue(src).stories;
  assert.deepEqual(also.blocks.map((b) => [b.kind, b.text]), [["li", "Golf. A fairway closes."], ["li", "Parks."]]);
});

test("word distance counts word insertions, deletions and substitutions", () => {
  assert.equal(wordDistance("the vote was 9-0", "the vote was 9-0"), 0);
  assert.equal(wordDistance("the vote was 9-0", "the final vote was 8-1"), 2);
  assert.equal(wordDistance("", "three new words"), 3);
});

test("draft kept and published new separate cuts from additions", () => {
  assert.equal(wordsInCommon("the vote was 9-0", "the final vote was 9-0 on monday"), 4);
  const before = extractIssue(page(story("budget", "Budget", ["The vote was 9-0."])));
  const after = extractIssue(page(story("budget", "Budget", ["The vote was 9-0.", "Four new words here."])));
  const d = diffIssues(before, after);
  assert.equal(d.draftKept, 1, "an addition keeps all of the draft");
  assert.equal(d.publishedNew, Number((4 / d.wordsAfter).toFixed(3)), "exactly the four added words are new");
});

test("blocks are aligned as kept, rewritten, cut, added and moved", () => {
  const b = (text) => ({ text });
  const before = [
    b("The Council voted 9-0 to approve the budget on Monday night."),
    b("Councilor Smith asked about the trash fee and the stabilization fund."),
    b("The analyst is changing, too, and starts in January."),
    b("The meeting ran three hours."),
  ];
  const after = [
    b("The meeting ran three hours."),
    b("The Council voted 9-0 to approve the budget on Monday."),
    b("Councilor Smith asked about the trash fee and the stabilization fund."),
    b("The next meeting is December 14."),
  ];
  const ops = alignBlocks(before, after);
  const by = (op) => ops.filter((o) => o.op === op);
  assert.equal(by("kept").length, 2);
  assert.equal(by("rewritten").length, 1);
  assert.equal(by("rewritten")[0].wordsChanged, 1);
  assert.deepEqual(by("cut").map((o) => o.before), [2]);
  assert.deepEqual(by("added").map((o) => o.after), [3]);
  assert.deepEqual(ops.filter((o) => o.moved).map((o) => o.before), [3], "only the paragraph that jumped to the top moved");
});

test("issue diff reports cut, added and reordered stories and an overall change rate", () => {
  const before = extractIssue(page(
    story("budget", "Budget", ["The vote was 9-0."]) + story("golf", "Golf", ["A fairway closes."]) + story("enon", "Enon", ["The hearing closed."]),
  ));
  const after = extractIssue(page(
    story("enon", "Enon", ["The hearing closed."]) + story("budget", "Budget passes", ["The vote was 9-0."]) + story("schools", "Schools", ["On target."]),
  ));
  const d = diffIssues(before, after);
  assert.deepEqual(d.storiesCut, ["golf"]);
  assert.deepEqual(d.storiesAdded, ["schools"]);
  assert.deepEqual(d.storiesMoved, ["budget"]);
  const budget = d.stories.find((s) => s.id === "budget");
  assert.equal(budget.headlineChanged, true);
  assert.equal(budget.wordsChanged, 1);
  assert.ok(d.changeRate > 0 && d.changeRate < 1);
  assert.equal(diffIssues(before, before).wordsChanged, 0);
});

test("the Gemini pass commit is the first one titled 'Issue N Gemini pass', and only that", () => {
  const log = [
    "aaa1111 2026-12-03T21:00:00-05:00 Issue 13 draft: hidden review copy under /experiments",
    "bbb2222 2026-12-04T09:00:00-05:00 Issue 13 Gemini pass: plain-language rewrite, checked",
    "ccc3333 2026-12-04T10:00:00-05:00 Issue 13 Gemini pass: plain-language rewrite, checked",
    "ddd4444 2026-12-05T20:00:00-05:00 Issue 13 round 1: James's notes",
  ];
  assert.deepEqual(passCommit(log), {
    sha: "bbb2222",
    date: "2026-12-04T09:00:00-05:00",
    subject: "Issue 13 Gemini pass: plain-language rewrite, checked",
  });
  // Issue 12's round 7 was Gemini's too, but it came after James's rounds: not a P4 pass.
  assert.equal(passCommit(["eee5555 2026-11-29T20:00:00-05:00 Issue 12 round 7: Gemini's plain-language pass, checked"]), null);
  assert.equal(passCommit([]), null);
});

test("the pass section reports the pass and James's editing after it", () => {
  const draft = extractIssue(page(story("budget", "Budget", ["The Council voted 9-0 to approve the budget."])));
  const gemini = extractIssue(page(story("budget", "Budget", ["Councilors approved the budget, 9-0."])));
  const published = extractIssue(page(story("budget", "Budget", ["Councilors approved the budget, 9-0, on Monday."])));
  const lines = passLines({ commit: "bbb2222aaaa", date: "2026-12-04T09:00:00-05:00" }, diffIssues(draft, gemini), diffIssues(gemini, published));
  assert.equal(lines[0], "## The Gemini pass (P4): bbb2222 (2026-12-04)");
  assert.match(lines[2], /^- The pass, draft to Gemini commit: [\d.]+% of the draft's words kept/);
  assert.match(lines[3], /^- James, Gemini commit to published: [\d.]+% of the pass's words kept/);
  assert.ok(!lines.join(" ").includes("—"), "no em dashes");
});
