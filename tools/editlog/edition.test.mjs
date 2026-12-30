import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { blocksOf, storyOf, tidy, editionOf } from "./edition.mjs";
import { diffIssues, passCommit } from "./lib.mjs";

// Stories as the MDX parser hands them over, so these run without it.
const e = (type, props = {}, ...children) => ({ type, props: { ...props, children } });
const part = (name, props = {}, ...children) => e({ component: name }, props, ...children);
const texts = (tree) => blocksOf(tree).map((b) => [b.kind, b.text]);

test("a recording link leaves its second, not its words or empty brackets", () => {
  const [b] = blocksOf(e("p", {}, "It passed 7-0 (", part("Moment", { src: "CC", s: [100, 200] }), "; ", part("Earlier", { date: "2026-11-16" }, "the estimate"), ")."));
  assert.equal(b.text, "It passed 7-0 (the estimate, Nov 16 edition).");
  assert.deepEqual(b.moments, [{ src: "CC", s: 100 }, { src: "CC", s: 200 }]);
  assert.equal(tidy("Golden said ()."), "Golden said.");
});

test("a page in a document and an outside page count as documents; a link inside the site doesn't", () => {
  const [b] = blocksOf(e("p", {}, part("Doc", { href: "https://x.gov/a.pdf", p: 65 }, "the packet"), " and ", part("Out", { href: "https://x.org" }, "the law"), " and ", e("a", { href: "/issues/2026-11-23/schools" }, "schools"), ", not the ", part("Earlier", { date: "2026-11-23" })));
  assert.equal(b.text, "the packet, p. 65 and the law and schools, not the Nov 23 edition");
  assert.equal(b.documents, 2);
});

test("a subhead opens the paragraph under it", () => {
  assert.deepEqual(texts([e("h2", {}, "The FEMA appeal"), "\n", e("p", {}, "FEMA said no."), e("p", {}, "The city appealed.")]), [
    ["p", "The FEMA appeal. FEMA said no."], ["p", "The city appealed."],
  ]);
});

test("a chart is one block, and naming a source counts as having one", () => {
  const chart = (source) => part("Chart", { title: "Homes pay less", source }, part("Share", { label: "Business share", percent: 20.07 }));
  const [named] = blocksOf(chart("Source: the chief assessor, Dec 7"));
  assert.deepEqual([named.kind, named.text, named.documents], ["caption", "Homes pay less. Business share: 20.07%. Source: the chief assessor, Dec 7", 1]);
  assert.equal(blocksOf(chart())[0].documents, 0);
  const table = part("Chart", { title: "Two plans", source: "Source: the estimate" }, e("p", {}, "Blue is kept."), part("Table", { head: ["Part", "Feet"], rows: [["Study", "133"]] }));
  assert.deepEqual(blocksOf(table).map((b) => [b.text, b.documents]), [["Two plans.", 1], ["Blue is kept.", 1], ["Part, Feet.", 1], ["Study, 133.", 1], ["Source: the estimate", 1]]);
});

test("lists, tables and steps are read; a list item with a paragraph in it stays a list item", () => {
  assert.deepEqual(texts([
    part("Points", { items: [["Trash fee", e(Symbol(), {}, "Up ", e("strong", {}, "$200"), ".")]] }),
    part("Table", { head: ["Plan", "Cost"], rows: [["A", "$5"], ["B", "$7"]] }),
    part("Timeline", {}, part("Step", { when: "June" }, "The Council votes.")),
    e("ul", {}, e("li", {}, "\n", e("p", {}, "One."), "\n")),
  ]), [
    ["li", "Trash fee: Up $200."], ["cell", "Plan, Cost."], ["cell", "A, $5."], ["cell", "B, $7."], ["li", "June: The Council votes."], ["li", "One."],
  ]);
});

test("a component this file doesn't know stops the check, so no copy goes missing", () => {
  assert.throws(() => blocksOf(part("Quiz", {}, "Guess the bill")), /<Quiz> is new/);
});

test("the short version is the first block, with the Hear button's second; a moved story's is its summary line", () => {
  const meta = { slug: "taxes", topic: "Budget and taxes", body: "City Council", when: "Dec 7", headline: "The split holds", short: "It passed. ==The bill is $9,195==.",
    hear: { src: "CC", s: 1784 }, vote: { tally: "8-0", outcome: "Passed", names: "To shift the tax" }, sources: [{ detail: "City Council recording, Dec 7" }, { detail: "p. 1 · PDF" }] };
  const s = storyOf(meta, e("p", {}, "Text."));
  assert.deepEqual([s.id, s.from, s.dek, s.vote], ["taxes", "City Council · Dec 7", null, "8-0, Passed. To shift the tax"]);
  assert.deepEqual(s.blocks[0], { kind: "short", text: "It passed. The bill is $9,195.", moments: [{ src: "CC", s: 1784 }], documents: 1 });
  const moved = storyOf({ ...meta, opensItself: true }, e("p", {}, "Text."));
  assert.deepEqual([moved.dek, moved.blocks.length], ["It passed. The bill is $9,195.", 1]);
});

test("a changed vote line counts as an edit", () => {
  const issue = (vote) => ({ lede: "", stories: [{ id: "a", headline: "H", dek: null, vote, blocks: [] }] });
  const [s] = diffIssues(issue("8-0, Passed."), issue("7-0, Passed.")).stories;
  assert.deepEqual([s.op, s.voteChanged, s.wordsChanged], ["edited", true, 1]);
});

test("the Gemini pass is found under an edition's title too", () => {
  assert.equal(passCommit(["a 2027-01-29 Feb 1 edition draft", "b 2027-01-30 Feb 1 edition Gemini pass: checked"]).sha, "b");
});

// The rest needs the parser, which lives with the site, so it runs on James's computer and not in CI.
const site = process.env.NEW_SITE_REPO || join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "insidebeverly");
const skip = !existsSync(join(site, "node_modules", "@mdx-js", "mdx")) && "Inside Beverly isn't installed next to this repo";

test("an edition's files become its stories, in order, with each recording's id", { skip }, async () => {
  const mdx = await import(pathToFileURL(createRequire(join(site, "package.json")).resolve("@mdx-js/mdx")).href);
  const edition = await editionOf({
    "records.ts": 'const V = "https://www.youtube.com/watch?v=";\nexport const COUNCIL = `${V}Jit2sKWagGI`;\nexport const PACKET: string = "https://x.gov/p.pdf";\n',
    "index.ts": 'import type { Issue } from "@/content/types";\nimport * as b from "./b.mdx";\nimport * as a from "./a.mdx";\nimport Also from "./also.mdx";\nexport const issue: Issue = { date: "2027-02-01", teaser: { headline: "Big news", plus: "Plus more." }, stories: [b, a], also: Also, comingUp: { dates: [] } };\n',
    "a.mdx": 'import map from "./map.png";\n\nexport const meta = { slug: "a", headline: "A", short: "", sources: [] };\n\n<Pictures><Picture src={map} alt="A map">Where it is.</Picture></Pictures>\n',
    "b.mdx": 'import { COUNCIL, PACKET } from "./records";\nimport { at } from "@/content/format";\n\nexport const meta = { slug: "b", headline: "B", short: "Short.", sources: [{ detail: "PDF", href: `${PACKET}#page=1` }, { detail: "recording", href: at(COUNCIL, 5) }] };\n\nThe vote was 9-0 (<Moment src={COUNCIL} s={5} />).\n',
    "also.mdx": "- A fairway closes.\n- Parks open.\n",
  }, mdx);
  assert.equal(edition.lede, "Big news. Plus more.");
  assert.deepEqual(edition.videos, { COUNCIL: "Jit2sKWagGI" });
  assert.deepEqual(edition.stories.map((s) => [s.id, s.blocks.map((b) => b.text)]), [
    ["b", ["Short.", "The vote was 9-0."]], ["a", ["Where it is."]], ["also", ["A fairway closes.", "Parks open."]],
  ]);
  assert.deepEqual(edition.stories[0].blocks[1].moments, [{ src: "COUNCIL", s: 5 }]);
});
