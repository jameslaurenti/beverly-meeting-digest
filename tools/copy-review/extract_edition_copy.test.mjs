import { test } from "node:test";
import assert from "node:assert/strict";
import { runsOf, tabsOf } from "./extract_edition_copy.mjs";
import { passages } from "../editlog/edition.mjs";

const e = (type, props = {}, ...children) => ({ type, props: { ...props, children } });
const part = (name, props = {}, ...children) => e({ component: name }, props, ...children);
const V = "https://www.youtube.com/watch?v=Jit2sKWagGI";
const story = (tree, meta = {}) => ({ tree, meta: { slug: "taxes", topic: "Budget and taxes", body: "City Council", when: "Dec 7", headline: "The split holds", short: "It ==passed==.",
  sourcesGist: "An agenda", sources: [{ title: "The packet", detail: "p. 1 · PDF", href: "https://x.gov/a.pdf#page=1" }, { title: "How it works", detail: "Nov 30 edition", href: "/issues/2026-11-30/taxbill" }], ...meta } });
const issue = { teaser: { headline: "Big news", plus: "Plus more." }, comingUp: { dek: "Dates to know.", sourcesGist: "None", sources: [], dates: [
  { date: "2026-12-14", title: "Airport Commission", when: "6pm · Airport" }, { date: "2026-12-21", title: "City Council" }, { date: "2027-01-15", about: "Mid", title: "Budget talks", what: "A first look.", from: { label: "Patch", href: "https://patch.com/x" } }] } };

test("links, bold and recording times keep their place in the sentence", () => {
  const [p] = passages(e("p", {}, "It ", e("strong", {}, "passed"), " (", part("Moment", { src: V, s: [1866, 5927] }), ").  See the ", part("Earlier", { date: "2026-11-16", id: "vote" }), "."));
  assert.deepEqual(runsOf(p.nodes), [
    { text: "It " }, { text: "passed", bold: true }, { text: " (" }, { text: "[▶ 31:06]", url: `${V}&t=1866s` }, { text: "[▶ 1:38:47]", url: `${V}&t=5927s` },
    { text: "). See the " }, { text: "Nov 16 edition", url: "https://insidebeverly.com/issues/2026-11-16/vote" }, { text: "." },
  ]);
});

test("a story's tab follows the page: short version, vote, text, Hear button, sources", () => {
  const tree = [e("h2", {}, "What it means"), e("p", {}, "Bills rise."), part("Points", { items: [["Trash", "Up $200."]] })];
  const tabs = tabsOf({ issue, stories: [story(tree, { vote: { tally: "8-0", outcome: "Passed", names: "To shift the tax" }, hear: { label: "Hear the vote", recording: "City Council", src: V, s: 65 } })] }, { taxes: "01 Tax bills" });
  assert.deepEqual(tabs.map((t) => t.title), ["Front page", "01 Tax bills", "Also and Coming up"]);
  const said = tabs[1].paras.map((p) => [p.style, p.runs.map((r) => r.text).join("")]).filter(([style]) => style !== "NOTE");
  assert.deepEqual(said, [
    ["HEADING_1", "The split holds"], ["HEADING_3", "Short version"], ["NORMAL", "It ==passed==."], ["NORMAL", "Vote: 8-0, Passed. To shift the tax"], ["HEADING_3", "Story"],
    ["HEADING_3", "What it means"], ["NORMAL", "Bills rise."], ["BULLET", "Trash: Up $200."], ["NORMAL", "Hear button: ▶ Hear the vote (City Council, 1:05)"],
    ["HEADING_3", "Sources"], ["NORMAL", "One-line summary: An agenda"], ["BULLET", "The packet (p. 1 · PDF)"], ["BULLET", "How it works (Nov 30 edition)"],
  ]);
  assert.equal(tabs[1].paras.at(-1).runs[0].url, "https://insidebeverly.com/issues/2026-11-30/taxbill");
});

test("coming up rows say the day, the time and what it is, with no loose spaces", () => {
  const rows = tabsOf({ issue, stories: [] })[1].paras.filter((p) => p.style === "BULLET").map((p) => p.runs.map((r) => r.text).join(""));
  assert.deepEqual(rows, ["Mon, Dec 14: Airport Commission. 6pm · Airport.", "Mon, Dec 21: City Council.", "Mid-Jan: Budget talks. A first look. Patch"]);
});
