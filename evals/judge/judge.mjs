#!/usr/bin/env node
/**
 * judge.mjs: ask a model whether each sampled claim is supported by its transcript excerpt.
 *
 *   node evals/judge/judge.mjs                         Claude Code on James's Max plan (default)
 *   node evals/judge/judge.mjs --limit 3               a pilot on the first three claims
 *   node evals/judge/judge.mjs --backend api           the Claude API instead (billed per token)
 *   flags: --round 1  --model claude-opus-5-5  --prompt faithfulness.v3  --effort medium (api only)
 *          --hedge-controls   add the planted hedge controls (controls/hedges.json; v2 prompts and later)
 *          --tag t1           a suffix for the run folder, for a second run of the same prompt and round
 *
 * Two backends, same prompt, same schema, same output:
 *   claude-code  runs `claude -p` (Claude Code's non-interactive mode) once per claim, signed in to
 *                James's Claude plan: no API charges, counts against the plan's usage limits. Tools,
 *                MCP servers, skills and settings are switched off, and it runs from an empty folder
 *                so no CLAUDE.md or memory reaches the judge. The cost it reports is what the same
 *                tokens would cost on the API, recorded as cost_usd_equivalent, not billed.
 *   api          the Anthropic API through the official SDK (npm install @anthropic-ai/sdk); needs
 *                ANTHROPIC_API_KEY or the file named by ANTHROPIC_KEY_FILE (default
 *                anthropic-api-key.txt in the folder above this repo, one line ANTHROPIC_API_KEY=...;
 *                never printed).
 * Either way it needs the vault for the transcripts, so it runs on James's computer, not in CI.
 *
 * Besides the sampled claims it runs controls whose right answer is known: a claim paired with
 * another claim's excerpt (must not come back "supported") and a claim with an empty excerpt (must
 * come back "not in recording").
 *
 * Writes evals/judge/runs/<date>_round<N>_<backend>_<model>_<prompt>/:
 *   results.jsonl   one row per claim: verdict, evidence seconds, served model, usage (committed)
 *   errors.jsonl    attempts that failed before a usable answer (committed)
 *   traces/<id>.json   the full request and response, reasons included (local only: they paraphrase
 *                   the transcript)
 * and appends one line to evals/runs.jsonl. Rows are written as each claim finishes; rerunning the
 * same command skips claims already in results.jsonl.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync, readdirSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawn } from "node:child_process";
import { schemaFor, userContent, parseVerdict, promptVersion, costUsd, controlPasses } from "./lib.mjs";
import { claimsFromIssue } from "./claims.mjs";
import { ROOT, loadTranscripts, windowsFor } from "../numbers/core.mjs";
import { WINDOW, MAX_LINKS } from "./window.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : fallback; };
const BACKEND = arg("backend", "claude-code");
const MODEL = arg("model", "claude-opus-5-5");
const PROMPT = arg("prompt", "faithfulness.v3"); // the default since Nov 25, 2026, provisionally (FINDINGS-v3.md)
const EFFORT = arg("effort", "medium");
const LIMIT = Number(arg("limit", Infinity));
const ROUND = Number(arg("round", 1));
const HEDGE_CONTROLS = process.argv.includes("--hedge-controls");
const TAG = arg("tag", "");
const CONCURRENCY = BACKEND === "api" ? 4 : 2;
const TIMEOUT_MS = 240_000;
if (!["claude-code", "api"].includes(BACKEND)) throw new Error(`--backend must be claude-code or api, not ${BACKEND}`);

const system = readFileSync(join(ROOT, "evals", "judge", "prompts", `${PROMPT}.md`), "utf8");
const version = promptVersion(PROMPT, system);
const SCHEMA = schemaFor(PROMPT);
if (HEDGE_CONTROLS && !SCHEMA.required.includes("speaker_hedged")) throw new Error(`--hedge-controls needs a prompt with speaker_hedged; ${PROMPT} has none`);
const sample = JSON.parse(readFileSync(join(ROOT, "evals", "judge", "rounds", String(ROUND), "sample.json"), "utf8")).claims.slice(0, LIMIT);
const transcripts = loadTranscripts();

const excerptsFor = (claim) => {
  const videos = Object.fromEntries(claim.links.map((l, i) => [`L${i}`, l.video]));
  const ws = windowsFor({ moments: claim.links.map((l, i) => ({ src: `L${i}`, s: l.s })) }, videos, transcripts);
  return ws.map((w) => w.blocks.filter((b) => b.s >= w.s - WINDOW.before && b.s <= w.s + WINDOW.after));
};

// Cases: the sample, then controls with known answers.
const cases = sample.map((c) => ({ id: c.id, claim: c, excerpts: excerptsFor(c), control: null }));
const k = Math.min(5, Math.floor(cases.length / 2));
// A swap partner must come from a different story and a different recording. The first run paired
// two data-center stories (Oct 12 and Nov 2) about the same process, and the judge rightly found the
// borrowed excerpt supported the claim: a flaw in the control, not the judge.
const topic = (c) => c.claim.story.replace(/\d+$/, "");
const videosOf = (c) => new Set(c.claim.links.map((l) => l.video));
for (let i = 0; i < k; i++) {
  const me = cases[i];
  const other = cases.slice(Math.floor(cases.length / 2)).concat(cases).find((o) => o !== me && topic(o) !== topic(me) && ![...videosOf(o)].some((v) => videosOf(me).has(v)));
  if (other) cases.push({ id: `control-swapped:${me.id}`, claim: me.claim, excerpts: other.excerpts, control: "swapped", partner: other.id, expect: "not supported or not in recording" });
}
if (cases.length) cases.push({ id: `control-empty:${cases[0].id}`, claim: cases[0].claim, excerpts: [[]], control: "empty", expect: "not in recording" });

// Planted hedge controls: a published sentence that keeps the speaker's qualifier, as published and
// with the qualifier stripped. The stripped copy must come back speaker_hedged; the published one must not.
if (HEDGE_CONTROLS) {
  const planted = JSON.parse(readFileSync(join(ROOT, "evals", "judge", "controls", "hedges.json"), "utf8")).controls;
  for (const h of planted) {
    const slug = h.id.split(":")[0];
    const snap = JSON.parse(readFileSync(join(ROOT, "editlog", slug, "published.json"), "utf8"));
    const c = claimsFromIssue(slug, snap).find((x) => x.id === h.id);
    if (!c || c.sentence !== h.kept) throw new Error(`hedge control ${h.id} no longer matches the published copy`);
    const claim = { ...c, links: c.moments.slice(0, MAX_LINKS).map((m) => ({ video: snap.videos[m.src], s: m.s })) };
    const excerpts = excerptsFor(claim);
    cases.push({ id: `control-hedge-kept:${h.id}`, claim, excerpts, control: "hedge-kept", expect: "speaker_hedged false" });
    cases.push({ id: `control-hedge-stripped:${h.id}`, claim: { ...claim, sentence: h.stripped, paragraphText: claim.paragraphText.replace(h.kept, h.stripped) }, excerpts, control: "hedge-stripped", expect: "speaker_hedged true" });
  }
}

const day = new Date().toISOString().slice(0, 10);
const dir = join(ROOT, "evals", "judge", "runs", `${day}_round${ROUND}_${BACKEND}_${MODEL}_${PROMPT}${TAG ? `_${TAG}` : ""}`);
mkdirSync(join(dir, "traces"), { recursive: true });
const resultsFile = join(dir, "results.jsonl");
const prior = existsSync(resultsFile) ? readFileSync(resultsFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
// Resuming only makes sense with the same prompt text: an edited prompt needs a new folder (--tag).
const stale = prior.find((r) => r.prompt?.sha256 !== version.sha256);
if (stale) { console.error(`${dir} holds answers from prompt ${stale.prompt?.sha256}, not ${version.sha256}; pass --tag for a new run`); process.exit(1); }
const done = new Set(prior.map((r) => r.id));
const fail = (message, extra = {}) => Object.assign(new Error(message), extra);

// ---- backend: Claude Code on the plan --------------------------------------------------------

// The Claude Code the desktop app keeps up to date (AppData/Roaming/Claude/claude-code/<version>/<hash>/
// claude.exe), newest version first. The npm copy on this machine (2.1.162) is too old for Opus 5.5.
// CLAUDE_CLI overrides.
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
const CLI = BACKEND === "claude-code" ? findClaude() : null;
const EMPTY_CWD = join(tmpdir(), "digest-judge-cwd");
mkdirSync(EMPTY_CWD, { recursive: true });

function claudeCode(userText) {
  const args = [
    "-p",
    "--output-format", "json",
    "--json-schema", JSON.stringify(SCHEMA),
    "--system-prompt", system,
    "--model", MODEL,
    "--tools", "",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--setting-sources", "",
    "--no-session-persistence",
  ];
  return new Promise((resolveP, rejectP) => {
    const child = spawn(CLI, args, { cwd: EMPTY_CWD, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let out = "", err = "";
    const timer = setTimeout(() => { child.kill(); rejectP(fail("timeout", { kind: "timeout" })); }, TIMEOUT_MS);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", () => {
      clearTimeout(timer);
      let o;
      try { o = JSON.parse(out); } catch { return rejectP(fail(`no JSON from claude: ${(err || out).slice(0, 200)}`, { kind: "harness" })); }
      if (o.is_error) return rejectP(fail(o.result ?? "error", { kind: o.api_error_status ? `api ${o.api_error_status}` : "harness", usage: o.usage }));
      const served = Object.keys(o.modelUsage ?? {});
      if (!served.includes(MODEL)) return rejectP(fail(`served ${served.join(", ") || "nothing"}, asked for ${MODEL}`, { kind: "model mismatch", usage: o.usage }));
      const text = o.structured_output ? JSON.stringify(o.structured_output) : o.result;
      resolveP({ text, model: MODEL, servedModels: served, usage: o.usage, stop_reason: o.stop_reason, costEquivalent: o.total_cost_usd, cliVersion: basename(dirname(dirname(CLI))), raw: o });
    });
    child.stdin.end(userText);
  });
}

// ---- backend: the API ------------------------------------------------------------------------

let client = null;
async function api(userText) {
  if (!client) {
    let Anthropic;
    try { ({ default: Anthropic } = await import("@anthropic-ai/sdk")); } catch { throw fail("the api backend needs the SDK: npm install @anthropic-ai/sdk", { kind: "harness" }); }
    const f = process.env.ANTHROPIC_KEY_FILE ?? join(ROOT, "..", "anthropic-api-key.txt");
    const key = process.env.ANTHROPIC_API_KEY?.trim() ?? (existsSync(f) ? (readFileSync(f, "utf8").match(/^\s*ANTHROPIC_API_KEY\s*=\s*(\S+)/m) || [])[1] : null);
    if (!key) throw fail(`no ANTHROPIC_API_KEY in the environment or ${f}`, { kind: "harness" });
    client = new Anthropic({ apiKey: key, maxRetries: 4 });
  }
  // No server-side fallbacks on purpose: in an eval, an answer from a substituted model can't count,
  // so a refusal is recorded as an error rather than rescued by another model.
  const res = await client.messages.create({
    model: MODEL,
    max_tokens: 8000,
    system,
    output_config: { effort: EFFORT, format: { type: "json_schema", schema: SCHEMA } },
    messages: [{ role: "user", content: userText }],
  }, { timeout: TIMEOUT_MS });
  if (res.model !== MODEL) throw fail(`served model ${res.model}, asked for ${MODEL}`, { kind: "model mismatch", usage: res.usage });
  if (res.stop_reason === "refusal") throw fail("refusal", { kind: "refusal", usage: res.usage });
  if (res.stop_reason === "max_tokens") throw fail("hit max_tokens", { kind: "truncated", usage: res.usage });
  return { text: res.content.filter((b) => b.type === "text").map((b) => b.text).join(""), model: res.model, usage: res.usage, stop_reason: res.stop_reason, raw: res };
}

// ---- run -------------------------------------------------------------------------------------

async function runCase(c) {
  const t0 = Date.now();
  const userText = userContent(c.claim, c.excerpts);
  try {
    const r = BACKEND === "api" ? await api(userText) : await claudeCode(userText);
    writeFileSync(join(dir, "traces", `${c.id.replace(/[:]/g, "_")}.json`), JSON.stringify({ id: c.id, backend: BACKEND, system: version, user: userText, response: r.raw }, null, 2));
    const v = parseVerdict(r.text, SCHEMA);
    const row = {
      id: c.id, control: c.control, expect: c.expect ?? null,
      verdict: v.verdict, ...("speaker_hedged" in v ? { speaker_hedged: v.speaker_hedged, support_from: v.support_from } : {}), evidence_seconds: v.evidence_seconds,
      backend: BACKEND, cli_version: r.cliVersion ?? null, model: r.model, served_models: r.servedModels ?? [r.model], prompt: version,
      effort: BACKEND === "api" ? EFFORT : "claude code default", stop_reason: r.stop_reason,
      usage: r.usage,
      cost_usd: BACKEND === "api" ? costUsd(r.model, r.usage) : 0,
      cost_usd_equivalent: BACKEND === "api" ? costUsd(r.model, r.usage) : r.costEquivalent ?? null,
      latency_s: (Date.now() - t0) / 1000,
    };
    appendFileSync(resultsFile, JSON.stringify(row) + "\n");
    return row;
  } catch (e) {
    const kind = e.kind ?? (e instanceof SyntaxError ? "bad json" : e.status ? `api ${e.status}` : "error");
    appendFileSync(join(dir, "errors.jsonl"), JSON.stringify({ id: c.id, kind, message: String(e.message).slice(0, 300), usage: e.usage ?? null, at: new Date().toISOString() }) + "\n");
    if (kind === "api 401" || kind === "harness") { console.error(`\nstopping: ${e.message}`); process.exit(1); }
    return null;
  }
}

const todo = cases.filter((c) => !done.has(c.id));
for (let i = 0; i < todo.length; i += CONCURRENCY) {
  await Promise.all(todo.slice(i, i + CONCURRENCY).map(runCase));
  process.stdout.write(`\r${Math.min(i + CONCURRENCY, todo.length)} of ${todo.length}`);
}
console.log("");

const all = existsSync(resultsFile) ? readFileSync(resultsFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const controls = all.filter((r) => r.control);
const controlOk = controls.filter(controlPasses);
const errors = existsSync(join(dir, "errors.jsonl")) ? readFileSync(join(dir, "errors.jsonl"), "utf8").trim().split("\n").filter(Boolean).length : 0;
const sum = (f) => all.reduce((a, r) => a + (f(r) || 0), 0);
const tokens = { in: sum((r) => r.usage?.input_tokens) + sum((r) => r.usage?.cache_read_input_tokens) + sum((r) => r.usage?.cache_creation_input_tokens), out: sum((r) => r.usage?.output_tokens) };
let code = "unknown";
try { code = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(); } catch {}
appendFileSync(join(ROOT, "evals", "runs.jsonl"), JSON.stringify({
  eval: "judge", at: new Date().toISOString(), code, round: ROUND, backend: BACKEND, model: MODEL, prompt: version, window: WINDOW,
  run: dir.slice(ROOT.length + 1).split("\\").join("/"), claims: all.filter((r) => !r.control).length, controls: `${controlOk.length}/${controls.length}`,
  errors, tokens, cost_usd: Number(sum((r) => r.cost_usd).toFixed(4)), cost_usd_equivalent: Number(sum((r) => r.cost_usd_equivalent).toFixed(4)),
}) + "\n");
console.log(`${all.filter((r) => !r.control).length} claims judged, controls ${controlOk.length}/${controls.length} as expected, ${errors} errors; ${tokens.in} in / ${tokens.out} out tokens; billed $${sum((r) => r.cost_usd).toFixed(3)} (API-equivalent $${sum((r) => r.cost_usd_equivalent).toFixed(3)})`);
