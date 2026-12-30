#!/usr/bin/env node
/**
 * run.mjs: the quote-context check on a draft or published issue page.
 *
 *   node evals/quotes/run.mjs --page <site repo>/app/experiments/<slug> --slug <slug>
 *                                                      (or a page.tsx on jameslaurenti.com)
 *   node evals/quotes/run.mjs --controls-only          just the known cases (controls/known.json)
 *   flags: --model claude-opus-5-5  --limit 3  --no-controls  --list (print the statements, no calls)
 *
 * For each paragraph that says what someone said or thinks and links a recording (lib.mjs), two
 * calls to Claude Code's non-interactive mode on James's plan, the same way the faithfulness judge
 * runs (evals/judge/judge.mjs): tools, MCP servers, skills and settings off, from an empty folder,
 * so no project instructions or memory reach the model.
 *   1. blind read (prompts/blind-read.v1.md): the captions only, so the read isn't anchored on the
 *      digest's framing;
 *   2. compare (prompts/compare.v1.md): the paragraph, the blind read and the captions.
 * The known controls run too unless --no-controls: one framing James corrected (must not come back
 * fair) and its corrected version (must come back fair).
 *
 * Output:
 *   stdout, and .quotes/<slug>/<stamp>/report.md: three lists (Needs James, Claude to fix, fair),
 *     each with the blind read's main point and the suggested wording, plus the statements that
 *     quote a document or article, to check by hand. Local only: the blind reads paraphrase the
 *     recording, and a speaker can turn out to be a resident.
 *   .quotes/<slug>/<stamp>/traces.jsonl: both answers per statement (local only).
 *   evals/quotes/runs/<slug>.jsonl: one row per statement per run, labels only (verdict, stance fit,
 *     flags, seconds, model, prompt hashes): committed, so the weekly run report can count fixes.
 *   evals/runs.jsonl: one line per run.
 * Needs the vault for the transcripts, so it runs on James's computer, not in CI.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { ROOT, loadTranscripts } from "../numbers/core.mjs";
import {
  statementsFromIssue, excerpt, blindContent, compareContent, parseAnswer, triage, promptVersion,
  BLIND_SCHEMA, COMPARE_SCHEMA, WINDOW,
} from "./lib.mjs";

const argv = process.argv.slice(2);
const arg = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : fallback; };
const MODEL = arg("model", "claude-opus-5-5");
const LIMIT = Number(arg("limit", Infinity));
const PAGE = arg("page", null);
const CONTROLS_ONLY = argv.includes("--controls-only");
const CONTROLS = !argv.includes("--no-controls");
const LIST = argv.includes("--list");
const SLUG = arg("slug", CONTROLS_ONLY ? "controls" : "draft");
const CONCURRENCY = 2;
const TIMEOUT_MS = 300_000;
if (!PAGE && !CONTROLS_ONLY) { console.error("give --page <draft> --slug <slug>, or --controls-only"); process.exit(2); }

const prompts = {
  blind: readFileSync(join(ROOT, "evals", "quotes", "prompts", "blind-read.v1.md"), "utf8"),
  compare: readFileSync(join(ROOT, "evals", "quotes", "prompts", "compare.v1.md"), "utf8"),
};
const versions = { blind: promptVersion("blind-read.v1", prompts.blind), compare: promptVersion("compare.v1", prompts.compare) };

// ---- statements --------------------------------------------------------------------------------

let checks = [];
let byHand = [];
if (PAGE) {
  const { readIssue } = await import(pathToFileURL(join(ROOT, "tools", "editlog", "edition.mjs")).href);
  ({ checks, byHand } = statementsFromIssue(SLUG, await readIssue(PAGE)));
  checks = checks.slice(0, LIMIT);
}
const known = JSON.parse(readFileSync(join(ROOT, "evals", "quotes", "controls", "known.json"), "utf8")).controls;
const controls = CONTROLS || CONTROLS_ONLY ? known.map((k) => ({ ...k, slug: "control", story: "control", control: true })) : [];

if (LIST) {
  for (const c of checks) console.log(`${c.id}  ${c.links.map((l) => `${l.video}@${l.s}`).join(" ")}\n  ${c.text}\n`);
  console.log(`${checks.length} statements to check, ${byHand.length} to check by hand, ${controls.length} controls`);
  process.exit(0);
}

const transcripts = loadTranscripts();
const ALIASES = JSON.parse(readFileSync(join(ROOT, "evals", "video_aliases.json"), "utf8"));

/** Each link's caption window, with the meeting's file name so the blind reader knows which body it is. */
function excerptsFor(st) {
  const out = [];
  for (const l of st.links) {
    let video = l.video;
    let s = l.s;
    if (ALIASES[video]) { s += ALIASES[video].offset; video = ALIASES[video].transcript_video; }
    const t = transcripts.get(video);
    l.meeting = t ? t.file.replace(/\.md$/, "") : "transcript not in the vault";
    out.push(t ? excerpt(t.blocks, s) : []);
  }
  return out;
}

// ---- Claude Code on the plan (as in evals/judge/judge.mjs) -------------------------------------

function findClaude() {
  if (process.env.CLAUDE_CLI) return process.env.CLAUDE_CLI;
  const base = join(process.env.APPDATA ?? "", "Claude", "claude-code");
  const num = (v) => v.split(".").map(Number);
  const newer = (a, b) => { const x = num(a), y = num(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; };
  for (const v of (existsSync(base) ? readdirSync(base) : []).filter((d) => /^\d+\.\d+\.\d+$/.test(d)).sort(newer)) {
    for (const h of readdirSync(join(base, v))) {
      const exe = join(base, v, h, "claude.exe");
      if (existsSync(exe)) return exe;
    }
  }
  throw new Error("no Claude Code found; set CLAUDE_CLI to the claude executable");
}
const CLI = findClaude();
const EMPTY_CWD = join(tmpdir(), "digest-quotes-cwd");
mkdirSync(EMPTY_CWD, { recursive: true });

function ask(system, schema, userText) {
  const args = [
    "-p", "--output-format", "json", "--json-schema", JSON.stringify(schema), "--system-prompt", system,
    "--model", MODEL, "--tools", "", "--strict-mcp-config", "--disable-slash-commands", "--setting-sources", "",
    "--no-session-persistence",
  ];
  return new Promise((resolveP, rejectP) => {
    const child = spawn(CLI, args, { cwd: EMPTY_CWD, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let out = "", err = "";
    const timer = setTimeout(() => { child.kill(); rejectP(new Error("timeout")); }, TIMEOUT_MS);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", () => {
      clearTimeout(timer);
      let o;
      try { o = JSON.parse(out); } catch { return rejectP(new Error(`no JSON from claude: ${(err || out).slice(0, 200)}`)); }
      if (o.is_error) return rejectP(new Error(o.result ?? "error"));
      const served = Object.keys(o.modelUsage ?? {});
      if (!served.includes(MODEL)) return rejectP(new Error(`served ${served.join(", ") || "nothing"}, asked for ${MODEL}`));
      resolveP({ answer: parseAnswer(o.structured_output ?? o.result, schema), usage: o.usage, costEquivalent: o.total_cost_usd ?? 0 });
    });
    child.stdin.end(userText);
  });
}

// ---- run ---------------------------------------------------------------------------------------

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const localDir = join(ROOT, ".quotes", SLUG, stamp);
mkdirSync(localDir, { recursive: true });
const rows = [];
const errors = [];
let cost = 0;

async function check(st) {
  const excerpts = excerptsFor(st);
  try {
    const b = await ask(prompts.blind, BLIND_SCHEMA, blindContent(st, excerpts));
    const c = await ask(prompts.compare, COMPARE_SCHEMA, compareContent(st, b.answer, excerpts));
    cost += b.costEquivalent + c.costEquivalent;
    const row = { st, blind: b.answer, compare: c.answer, list: triage(c.answer) };
    appendFileSync(join(localDir, "traces.jsonl"), JSON.stringify({ id: st.id, text: st.text, links: st.links, blind: b.answer, compare: c.answer }) + "\n");
    rows.push(row);
  } catch (e) {
    errors.push({ id: st.id, message: String(e.message).slice(0, 300) });
  }
}

const todo = [...checks, ...controls];
for (let i = 0; i < todo.length; i += CONCURRENCY) {
  await Promise.all(todo.slice(i, i + CONCURRENCY).map(check));
  process.stderr.write(`\r${Math.min(i + CONCURRENCY, todo.length)} of ${todo.length}`);
}
process.stderr.write("\n");

// ---- report ------------------------------------------------------------------------------------

const order = (a, b) => todo.indexOf(a.st) - todo.indexOf(b.st);
const real = rows.filter((r) => !r.st.control).sort(order);
const ctl = rows.filter((r) => r.st.control && r.st.expect).sort(order); // expect null: on record, not scored
const ctlPass = (r) => (r.st.expect === "fair" ? r.list === "fair" : r.list !== "fair");
const ctlOpen = rows.filter((r) => r.st.control && !r.st.expect);

const md = [`# Quote-context check: ${SLUG}`, "", `${real.length} statements checked, ${byHand.length} to check by hand. Advisory: nothing here blocks publishing.`, ""];
const item = (r) => {
  const c = r.compare;
  const flags = [
    c.carries_main_point !== "yes" ? `main point: ${c.carries_main_point}` : null,
    c.stance_fit !== "fits" ? `stance ${c.stance_fit}` : null,
    c.dropped_caveat ? "caveat dropped" : null,
    c.aside_as_position ? "aside as position" : null,
    !["exact", "close", "no quote"].includes(c.quote_accurate) ? `quote ${c.quote_accurate}` : null,
    c.framing_words.length ? `framing: ${c.framing_words.join(", ")}` : null,
  ].filter(Boolean).join("; ");
  return [
    `- **${r.st.id}** (${r.st.links.map((l) => `${l.s} s`).join(", ")}): ${c.verdict}${flags ? `; ${flags}` : ""}`,
    `  - Copy: ${r.st.text}`,
    `  - Blind read: ${r.blind.main_point} (${r.blind.stance})${r.blind.caveats.length ? ` Caveats: ${r.blind.caveats.join("; ")}.` : ""}${r.blind.asides.length ? ` Asides: ${r.blind.asides.join("; ")}.` : ""}`,
    `  - Why: ${c.reason}`,
    ...(c.suggestion ? [`  - Suggested: ${c.suggestion}`] : []),
  ];
};
for (const [label, key] of [["Needs James", "James"], ["Claude to fix", "Claude"]]) {
  const xs = real.filter((r) => r.list === key);
  md.push(`**${label}: ${xs.length}**`, "");
  for (const r of xs) md.push(...item(r));
  if (!xs.length) md.push("- Nothing.");
  md.push("");
}
const fair = real.filter((r) => r.list === "fair");
md.push(`**Fair: ${fair.length}**`, "", ...fair.map((r) => `- ${r.st.id}: ${r.blind.main_point}`), "");
md.push(`**Check by hand (quotes from a document or article): ${byHand.length}**`, "", ...byHand.map((b) => `- ${b.id}: ${b.text}`), "");
if (ctl.length) {
  md.push(`**Controls: ${ctl.filter(ctlPass).length} of ${ctl.length} as expected**`, "");
  for (const r of ctl) md.push(`- ${r.st.id}: expected ${r.st.expect}, got ${r.compare.verdict} (${r.list})${ctlPass(r) ? "" : ". NOT AS EXPECTED: read the trace before trusting this run."}`);
  md.push("");
}
if (ctlOpen.length) md.push("**Open cases (no agreed answer yet, not scored)**", "", ...ctlOpen.map((r) => `- ${r.st.id}: ${r.compare.verdict}; ${r.compare.reason}`), "");
if (errors.length) md.push(`**Errors: ${errors.length}**`, "", ...errors.map((e) => `- ${e.id}: ${e.message}`), "");
const report = md.join("\n");
writeFileSync(join(localDir, "report.md"), report);
console.log(report);
console.log(`Report and traces (local only): ${localDir}`);

// ---- committed labels and the run log ----------------------------------------------------------

let code = "unknown";
try { code = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(); } catch {}
const at = new Date().toISOString();
mkdirSync(join(ROOT, "evals", "quotes", "runs"), { recursive: true });
for (const r of rows) {
  const c = r.compare;
  appendFileSync(join(ROOT, "evals", "quotes", "runs", `${SLUG}.jsonl`), JSON.stringify({
    at, id: r.st.id, control: !!r.st.control, expect: r.st.expect ?? null, list: r.list, verdict: c.verdict,
    carries_main_point: c.carries_main_point, stance_fit: c.stance_fit, dropped_caveat: c.dropped_caveat,
    aside_as_position: c.aside_as_position, quote_accurate: c.quote_accurate, blind_stance: r.blind.stance,
    seconds: r.st.links.map((l) => l.s), evidence_seconds: r.blind.evidence_seconds, model: MODEL, prompts: versions,
  }) + "\n");
}
appendFileSync(join(ROOT, "evals", "runs.jsonl"), JSON.stringify({
  eval: "quotes", at, code, issue: SLUG, model: MODEL, prompts: versions, window: WINDOW,
  statements: real.length, needsJames: real.filter((r) => r.list === "James").length,
  claudeToFix: real.filter((r) => r.list === "Claude").length, byHand: byHand.length,
  controls: `${ctl.filter(ctlPass).length}/${ctl.length}`, errors: errors.length, cost_usd_equivalent: Number(cost.toFixed(4)),
}) + "\n");
