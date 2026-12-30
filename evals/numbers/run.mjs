#!/usr/bin/env node
/**
 * run.mjs: check the numbers in each issue, and sort what needs attention by who has to act.
 *
 *   node evals/numbers/run.mjs                    every issue in editlog/ (draft and published)
 *   node evals/numbers/run.mjs 2026-11-23         one issue (logs the run, leaves the report alone)
 *   node evals/numbers/run.mjs --page <draft> --slug 2027-02-01
 *                                                 an unpublished draft, straight from the site repo,
 *                                                 for the Monday pre-publish read (advisory): an
 *                                                 edition's folder, app/experiments/<slug>, or a
 *                                                 page.tsx on jameslaurenti.com
 *
 * Two checks per number (see evals/README.md):
 *   - traced: was it said in the recording near the moment its paragraph links to?
 *   - derived: if the digest calculated it, a note in derivations/<slug>.json gives the formula,
 *     and the math, the inputs and the disclosure rule are checked.
 * Then triage.mjs sorts the results: needs James (capped at a weekly budget), Claude to fix, FYI.
 *
 * Needs the vault (BEVERLY_VAULT), so it runs on James's computer. Writes evals/results/numbers.json
 * and numbers.md (full runs only) and appends a line to evals/runs.jsonl. Nothing from a transcript
 * is written out, only seconds and statuses.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { WINDOW } from "./lib.mjs";
import { WEEKLY_BUDGET } from "./triage.mjs";
import { ROOT, loadTranscripts, loadNotes, checkVersion } from "./core.mjs";

const EDITLOG = join(ROOT, "editlog");
const OUT = join(ROOT, "evals", "results");

function reportIssue(md, label, r) {
  const t = r.triage;
  md.push(`### ${label}`, "");
  md.push(`**Needs James: ${t.needsJames.length}** (weekly budget ${WEEKLY_BUDGET}${t.overBudget ? "; over budget, so tune the check before asking for more" : ""})`, "");
  for (const x of t.needsJames) md.push(`- **${x.number}** (${x.story}${x.paragraph != null ? `, paragraph ${x.paragraph + 1}` : ""}): ${x.why}.`);
  if (!t.needsJames.length) md.push("- Nothing.");
  md.push("", `**Claude to fix: ${t.claudeToFix.length}**`, "");
  for (const x of t.claudeToFix) md.push(`- ${x.number} (${x.story}${x.paragraph != null ? `, paragraph ${x.paragraph + 1}` : ""}): ${x.why}.`);
  if (!t.claudeToFix.length) md.push("- Nothing.");
  if (t.derived.length) {
    md.push("", `**Declared math: ${t.derived.length}**`, "");
    for (const d of t.derived) md.push(`- ${d.number} (${d.story}): ${d.status}${d.obvious === false ? ", not obvious" : d.obvious ? ", obvious" : ""}${d.disclosed ? ", disclosed" : ""}.`);
  }
  md.push("", `FYI: ${t.fyi.length} (heard elsewhere in the recording, unit unsaid, or from a cited document; see numbers.json).`, "");
}

const argv = process.argv.slice(2);
const pageArg = argv.indexOf("--page") >= 0 ? argv[argv.indexOf("--page") + 1] : null;
const transcripts = loadTranscripts();
let code = "unknown";
try { code = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(); } catch {}
const meta = { eval: "numbers", at: new Date().toISOString(), code, window: WINDOW, budget: WEEKLY_BUDGET, transcripts: transcripts.size };
const pct = (x) => (x == null ? "" : `${(x * 100).toFixed(0)}%`);

if (pageArg) {
  // Advisory pre-publish read of an unpublished page.
  const slug = argv.indexOf("--slug") >= 0 ? argv[argv.indexOf("--slug") + 1] : "draft";
  const { readIssue } = await import(pathToFileURL(join(ROOT, "tools", "editlog", "edition.mjs")).href);
  const r = checkVersion(await readIssue(pageArg), transcripts, loadNotes(slug));
  const md = [`# Number check, pre-publish: ${slug}`, "", `Traced ${pct(r.traced)} of ${r.counts.checked} checked numbers. Advisory: nothing here blocks publishing.`, ""];
  reportIssue(md, slug, r);
  console.log(md.join("\n"));
  appendFileSync(join(ROOT, "evals", "runs.jsonl"), JSON.stringify({ ...meta, mode: "pre-publish", issues: [slug], traced: r.traced, checked: r.counts.checked, needsJames: r.triage.needsJames.length }) + "\n");
  process.exit(0);
}

const args = argv.filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
const slugs = (args.length ? args : readdirSync(EDITLOG).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x))).sort();
const results = {};
for (const slug of slugs) {
  results[slug] = {};
  const notes = loadNotes(slug);
  for (const v of ["draft", "published"]) {
    const f = join(EDITLOG, slug, `${v}.json`);
    if (existsSync(f)) results[slug][v] = checkVersion(JSON.parse(readFileSync(f, "utf8")), transcripts, notes);
  }
}

if (!args.length) {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "numbers.json"), JSON.stringify({ ...meta, results }, null, 2) + "\n");
  const md = [
    "# Number check: are the published numbers in the recording, or is the math declared?",
    "",
    "From `node evals/numbers/run.mjs` (see evals/README.md). **Traced**: share of checked numbers found in",
    `the transcript from ${WINDOW.before} seconds before to ${WINDOW.after} seconds after the paragraph's linked moment (exact, rounded or cut`,
    "short, or with \"million\" unsaid). **Strict** leaves out the last kind. **Declared** numbers are the digest's own",
    "math, checked by their notes instead. Unlinked numbers, and recordings with no transcript, are counted but",
    "not checked. Draft is the first committed draft (see editlog/PROCESS.md for how each issue was made).",
    "",
    "| Issue | Version | Numbers scored | Declared | Checked | Traced | Strict | Needs James | Claude to fix | FYI |",
    "|---|---|---|---|---|---|---|---|---|---|",
  ];
  for (const slug of slugs) for (const [v, r] of Object.entries(results[slug])) {
    if (!r.counts.numbers) continue;
    const c = r.counts, t = r.triage;
    md.push(`| ${slug} | ${v} | ${c.numbers} | ${c.derived} | ${c.checked} | ${pct(r.traced)} | ${pct(r.tracedStrict)} | ${v === "published" ? t.needsJames.length : ""} | ${v === "published" ? t.claudeToFix.length : ""} | ${v === "published" ? t.fyi.length : ""} |`);
  }
  md.push("", "Needs James and Claude to fix are counted for published issues only: that's what the pre-publish read is for.", "", "## Published issues", "");
  for (const slug of slugs) if (results[slug].published?.counts.numbers) reportIssue(md, slug, results[slug].published);
  writeFileSync(join(OUT, "numbers.md"), md.join("\n"));
}

const totals = (v) => {
  const rs = slugs.map((s) => results[s][v]).filter((r) => r && r.counts.checked);
  const c = rs.reduce((a, r) => { for (const k in r.counts) a[k] = (a[k] || 0) + r.counts[k]; return a; }, {});
  const found = (c.exact || 0) + (c.rounded || 0) + (c.unitDropped || 0);
  return { issues: rs.length, checked: c.checked || 0, traced: c.checked ? Number((found / c.checked).toFixed(3)) : null };
};
const needs = slugs.reduce((a, s) => a + (results[s].published?.triage.needsJames.length ?? 0), 0);
appendFileSync(join(ROOT, "evals", "runs.jsonl"), JSON.stringify({ ...meta, issues: slugs, draft: totals("draft"), published: totals("published"), needsJames: needs }) + "\n");
for (const slug of slugs) {
  const r = results[slug].published;
  if (r?.counts.numbers) console.log(`${slug}  traced ${pct(r.traced).padStart(4)} of ${String(r.counts.checked).padStart(2)}  declared ${r.counts.derived}  needs James ${r.triage.needsJames.length}  Claude to fix ${r.triage.claudeToFix.length}  FYI ${r.triage.fyi.length}`);
}
console.log(`wrote ${args.length ? "runs.jsonl only (single issue)" : "evals/results/numbers.{json,md} and runs.jsonl"}`);
