// Tests for the feature mode of digest_email.mjs. The fixture is the published
// /beverly/budget-forecast-2026 page, trimmed to its <head> and "The short version" list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseFeature, featureEmail } from "./digest_email.mjs";

const html = readFileSync(new URL("./fixtures/email/feature-budget-forecast-2026.html", import.meta.url), "utf8");
const URL_ = "https://www.jameslaurenti.com/beverly/budget-forecast-2026";

test("parseFeature reads the title, description, date and link from the page's metadata", () => {
  const f = parseFeature(html);
  assert.equal(f.title, "Beverly closed one budget gap. The forecast says another is coming.");
  assert.match(f.description, /^At today's pace, next year's budget is headed for a \$1\.6 million gap/);
  assert.equal(f.published, "2026-12-21T12:00:00-05:00");
  assert.equal(f.url, URL_);
});

test("parseFeature reads the short version's points, without page citations or React markers", () => {
  const { points } = parseFeature(html);
  assert.deepEqual(
    points.map((p) => p.lead),
    [
      "At today's pace, next year's budget is headed for a $1.6 million gap.",
      "A new gap opens every year.",
      "This year's cuts helped, but didn't end it.",
      "The forecast comes with a menu of options.",
    ],
  );
  for (const p of points) {
    assert.doesNotMatch(p.rest, /\(p\. \d+\)|<!--|<|&#/);
    assert.ok(p.rest.length > 20);
  }
  assert.match(points[0].rest, /expects to take in\. The Mayor's budget, due in June, has to close it\./);
});

test("a page without a short version still parses", () => {
  const f = parseFeature(html.replace(/<section aria-label="The short version"[\s\S]*?<\/section>/, ""));
  assert.equal(f.points.length, 0);
  assert.ok(f.title);
});

test("a page without a title is refused", () => {
  assert.throws(() => parseFeature("<html><head></head><body></body></html>"), /no title/);
});

test("featureEmail builds a draft from the page alone", () => {
  const e = featureEmail(parseFeature(html), { slug: "budget-forecast-2026", url: URL_ });
  assert.equal(e.subject, "Beverly closed one budget gap. The forecast says another is coming.");
  assert.equal(e.preview_text, "At today's pace, next year's budget is headed for a $1.6 million gap.");
  assert.equal(e.description, "Feature budget-forecast-2026, drafted by digest_email.mjs");
  assert.equal(e.storyCount, 4);
  assert.match(e.content, /Beverly Meeting Digest &middot; Feature/);
  assert.match(e.content, /December 21, 2026 &middot; Independent/);
  assert.match(e.content, /The short version/);
  assert.match(e.content, new RegExp(`href="${URL_}"[^>]*>Read the full piece`));
  // The description opens the email when no intro is given; apostrophes come through as text.
  assert.match(e.content, /At today's pace, next year's budget is headed/);
  assert.doesNotMatch(e.content, /—/);
});

test("featureEmail takes a subject, intro, note and preview from the command line", () => {
  const e = featureEmail(parseFeature(html), {
    slug: "budget-forecast-2026",
    url: URL_,
    subject: "No digest this week: Beverly's budget forecast, explained",
    intro: "There's no meeting digest this week. Instead, a longer piece on the city's new forecast.",
    note: "The weekly digest returns in early January.",
    preview: "Custom preview.",
  });
  assert.equal(e.subject, "No digest this week: Beverly's budget forecast, explained");
  assert.equal(e.preview_text, "Custom preview.");
  assert.match(e.content, /There's no meeting digest this week\. Instead/);
  assert.match(e.content, /The weekly digest returns in early January\./);
  // The intro replaces the description as the opening paragraph.
  assert.doesNotMatch(e.content, /because costs grow faster than the tax cap allows\. How last spring/);
});

test("text passed in is escaped", () => {
  const e = featureEmail(parseFeature(html), { slug: "x", url: URL_, intro: "<b>& more</b>" });
  assert.match(e.content, /&lt;b&gt;&amp; more&lt;\/b&gt;/);
});
