#!/usr/bin/env node
/**
 * sample.mjs: draw a labeling round, the claims James labels by hand, and write his labeling sheet.
 *
 *   node evals/judge/sample.mjs --round 2           20 fresh claims (none from earlier rounds)
 *   node evals/judge/sample.mjs --round 2 --n 25
 *
 * Rounds are frozen once drawn: it refuses to redraw a round whose sample.json exists. Round 1 (seed
 * 20261125) is the dev set, used to learn from and tune the judge; later rounds are test sets, scored
 * but never tuned on (see PLAN.md).
 *
 * Writes:
 *   evals/judge/rounds/<N>/sample.json      the claims (ids, text, linked moments, window), no
 *                                           transcript text; committed
 *   evals/judge/rounds/<N>/labels.json      one entry per claim for James's answers; committed
 *   evals/judge/labeling/round-<N>_label-these.md   the sheet: each claim with the transcript James
 *                                           reads. Local only (.gitignore): transcripts include
 *                                           residents at public comment.
 *
 * Only claims whose linked recording has a transcript are eligible, so James and the judge always
 * read the same evidence.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { claimsFromIssue, seededShuffle } from "./claims.mjs";
import { ROOT, loadTranscripts, windowsFor } from "../numbers/core.mjs";
import { WINDOW, MAX_LINKS } from "./window.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : fallback; };
const ROUND = Number(arg("round", NaN));
const N = Number(arg("n", 20));
if (!Number.isInteger(ROUND) || ROUND < 1) { console.error("usage: node evals/judge/sample.mjs --round <N> [--n 20]"); process.exit(2); }
const SEED = 20261125 + (ROUND - 1);
const ROUNDS = join(ROOT, "evals", "judge", "rounds");
const OUT = join(ROUNDS, String(ROUND));
if (existsSync(join(OUT, "sample.json"))) { console.error(`round ${ROUND} is already drawn (${join(OUT, "sample.json")}); rounds are frozen`); process.exit(1); }

export function windowText(windows, w = WINDOW) {
  return windows.map((x) => x.blocks.filter((b) => b.s >= x.s - w.before && b.s <= x.s + w.after));
}

const clock = (s) => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

// Claims already used in an earlier round are out.
const usedBefore = new Set();
for (const r of existsSync(ROUNDS) ? readdirSync(ROUNDS) : []) {
  const f = join(ROUNDS, r, "sample.json");
  if (existsSync(f)) for (const c of JSON.parse(readFileSync(f, "utf8")).claims) usedBefore.add(c.id);
}

const transcripts = loadTranscripts();
const EDITLOG = join(ROOT, "editlog");
const byIssue = {};
for (const slug of readdirSync(EDITLOG).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort()) {
  const snap = JSON.parse(readFileSync(join(EDITLOG, slug, "published.json"), "utf8"));
  const claims = claimsFromIssue(slug, snap)
    .filter((c) => !usedBefore.has(c.id))
    .map((c) => ({ ...c, moments: c.moments.slice(0, MAX_LINKS) }))
    .map((c) => ({ ...c, windows: windowsFor({ moments: c.moments }, snap.videos || {}, transcripts), videos: snap.videos || {} }))
    .filter((c) => c.windows.length && c.sentence !== "The net is the digest's arithmetic from Perry's totals.");
  if (claims.length) byIssue[slug] = seededShuffle(claims, SEED + slug.length);
}

// Round-robin across issues, at most one claim per story per pass, so no issue or story dominates.
const picked = [];
const used = new Set();
for (let pass = 0; picked.length < N && pass < 50; pass++) {
  for (const slug of Object.keys(byIssue)) {
    if (picked.length >= N) break;
    const c = byIssue[slug].find((x) => !used.has(x.id) && picked.filter((p) => p.slug === slug && p.story === x.story).length <= pass);
    if (c) { picked.push(c); used.add(c.id); }
  }
}

const sample = picked.map((c) => ({
  id: c.id,
  slug: c.slug,
  story: c.story,
  headline: c.headline,
  sentence: c.sentence,
  paragraphText: c.paragraphText,
  links: c.moments.map((m) => ({ video: c.videos[m.src], s: m.s, url: `https://www.youtube.com/watch?v=${c.videos[m.src]}&t=${m.s}s` })),
  window: WINDOW,
}));
mkdirSync(OUT, { recursive: true });
mkdirSync(join(ROOT, "evals", "judge", "labeling"), { recursive: true });
writeFileSync(join(OUT, "sample.json"), JSON.stringify({ round: ROUND, role: ROUND === 1 ? "dev" : "test", seed: SEED, n: sample.length, claims: sample }, null, 2) + "\n");
writeFileSync(join(OUT, "labels.json"), JSON.stringify({
  _about: "James's answers, one per claim in sample.json. verdict (what the excerpt shows; this is what the judge is scored on): supported | partly | not supported | not in recording | skip. true (what James knows from anywhere): yes | no | unsure. source: where he knows it from, if not the excerpt. note: optional.",
  labels: Object.fromEntries(sample.map((c) => [c.id, { verdict: null, true: null, source: "", note: "" }])),
}, null, 2) + "\n");

const md = [
  `# Round ${ROUND}: label these ${sample.length} claims`,
  "",
  "Two questions for each claim. Keep them separate: the judge is scored only on the first.",
  "",
  "**1. In the excerpt?** Judge only from the transcript shown, as if you weren't at the meeting.",
  "",
  "- **supported**: the excerpt says this. Paraphrase is fine.",
  "- **partly**: some of it is there, but something is wrong, overstated, or missing a qualifier the speaker gave (\"I believe\", \"probably\", \"I think\").",
  "- **not supported** (contradicted): the excerpt says otherwise, or shows someone else saying or doing it. Not for \"I can't find it\": that is not in recording.",
  "- **not in recording**: the excerpt shows none of the claim, either way. If it shows one part and not another, that is partly.",
  "- **skip**: not a fair test (a fragment, a heading, or not really a claim).",
  "",
  "**2. True?** Now use everything you know. **yes**, **no** or **unsure**, and if yes or no, where you know it",
  "from (\"the memo\", \"the agenda\", \"I was there\"). A claim that is true but not in the excerpt is a",
  "citation the digest should carry.",
  "",
  "Captions garble names; don't count that against a claim. Use the video link if the captions are unreadable.",
  "Fill in the two lines under each claim and save. This file stays on your computer: it holds transcript text.",
  "",
];
picked.forEach((c, i) => {
  md.push(`## ${i + 1}. ${c.id}`, "", `**Story:** ${c.headline}`, "", `**Claim:** ${c.sentence}`, "");
  md.push(`Video: ${sample[i].links.map((l) => `[${clock(l.s)}](${l.url})`).join(", ")}`, "");
  windowText(c.windows).forEach((blocks, k) => {
    md.push(`Transcript ${c.windows.length > 1 ? `(link ${k + 1}) ` : ""}from ${clock(Math.max(0, c.windows[k].s - WINDOW.before))}:`, "");
    md.push("> " + blocks.map((b) => `[${clock(b.s)}] ${b.text}`).join("\n>\n> "), "");
  });
  md.push("In the excerpt: supported / partly / not supported / not in recording / skip", "True: yes / no / unsure (source: )", "");
});
const sheet = join(ROOT, "evals", "judge", "labeling", `round-${ROUND}_label-these.md`);
writeFileSync(sheet, md.join("\n"));
const words = picked.reduce((a, c) => a + windowText(c.windows).flat().reduce((x, b) => x + b.text.split(/\s+/).length, 0), 0);
console.log(`round ${ROUND}: ${sample.length} claims from ${new Set(sample.map((c) => c.slug)).size} issues and ${new Set(sample.map((c) => c.slug + c.story)).size} stories; ${words} words of transcript to read`);
console.log(`sheet: ${sheet}`);
