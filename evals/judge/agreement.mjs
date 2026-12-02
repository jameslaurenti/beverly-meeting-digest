#!/usr/bin/env node
/**
 * agreement.mjs: how often the judge agrees with James, on the claims he labeled.
 *
 *   node evals/judge/agreement.mjs evals/judge/runs/<run> [--round N]   (default: the round in the run's name, else 1)
 *
 * Reads evals/judge/rounds/<N>/labels.json and the run's results.jsonl. Writes <run>/agreement.md (verdicts
 * side by side, no reasons, no transcript text) and appends a line to evals/runs.jsonl. With about
 * 20 labeled claims, the interval on each rate is wide; the report prints it.
 */
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { agreement, wilson, VERDICTS, controlPasses } from "./lib.mjs";
import { ROOT } from "../numbers/core.mjs";

const run = resolve(process.argv[2] ?? "");
const ri = process.argv.indexOf("--round");
const ROUND = ri >= 0 ? Number(process.argv[ri + 1]) : Number((run.match(/_round(\d+)_/) || [])[1] ?? 1);
const labels = JSON.parse(readFileSync(join(ROOT, "evals", "judge", "rounds", String(ROUND), "labels.json"), "utf8")).labels;
const rows = readFileSync(join(run, "results.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
const judged = Object.fromEntries(rows.filter((r) => !r.control).map((r) => [r.id, r]));
const sample = JSON.parse(readFileSync(join(ROOT, "evals", "judge", "rounds", String(ROUND), "sample.json"), "utf8")).claims;
const a = agreement(labels, judged);
const pct = (x) => (x == null ? "n/a" : `${(x * 100).toFixed(0)}%`);
const ci = (k, n) => { const w = wilson(k, n); return w ? ` (95% interval ${pct(w[0])} to ${pct(w[1])})` : ""; };
const exactK = Math.round((a.exact ?? 0) * a.n);
const controls = rows.filter((r) => r.control);
const controlOk = controls.filter(controlPasses);
const hedgeControls = controls.filter((r) => r.control?.startsWith("hedge-"));
// The direction of the errors: a claim James didn't pass that the judge called supported would publish.
const notPassed = Object.entries(labels).filter(([id, l]) => l.verdict && !["supported", "skip"].includes(l.verdict) && judged[id]);
const lenient = notPassed.filter(([id]) => judged[id].verdict === "supported").map(([id]) => id);
// v2 and later: the two fields beside the verdict.
const hasFields = rows.some((r) => "speaker_hedged" in r);
const claimRows = rows.filter((r) => !r.control);
const hedged = claimRows.filter((r) => r.speaker_hedged).map((r) => r.id);
const publicOnly = claimRows.filter((r) => r.support_from === "member of the public").map((r) => r.id);

// Round 2 on: James also says whether each claim is true, from anywhere. True but not shown in the
// excerpt is a citation the digest should carry, not an error in the judge or the copy.
const answered = Object.entries(labels).filter(([, l]) => l.true != null);
const gapIds = answered.filter(([, l]) => l.true === "yes" && ["partly", "not in recording"].includes(l.verdict)).map(([id]) => id);
const gaps = { asked: answered.length > 0, n: gapIds.length, ids: gapIds };

const md = [
  `# Round ${ROUND}: judge agreement with James: ${rows[0]?.model ?? "?"}, prompt ${rows[0]?.prompt?.name ?? "?"} (${rows[0]?.prompt?.sha256 ?? ""})`,
  "",
  `- Claims labeled and judged: ${a.n}`,
  `- Same verdict: ${exactK} of ${a.n}, ${pct(a.exact)}${ci(exactK, a.n)}`,
  `- Cohen's kappa: ${a.kappa == null ? "n/a" : a.kappa.toFixed(2)} (agreement beyond chance; 0 is chance, 1 is perfect)`,
  `- Problems James flagged (partly or not supported): ${a.problems.humanFlagged}; the judge caught ${a.problems.caught}${a.problems.humanFlagged ? ci(a.problems.caught, a.problems.humanFlagged) : ""}, missed ${a.problems.missed}`,
  `- Judge flags James didn't: ${a.problems.falseFlags}`,
  `- Controls with a known answer: ${controlOk.length} of ${controls.length} as expected`,
  `- Claims James didn't pass that the judge called supported: ${lenient.length} of ${notPassed.length}${lenient.length ? ` (${lenient.join(", ")})` : ""}`,
  ...(hedgeControls.length ? [`- Planted hedge controls: ${hedgeControls.filter(controlPasses).length} of ${hedgeControls.length} as expected${hedgeControls.some((r) => !controlPasses(r)) ? ` (missed: ${hedgeControls.filter((r) => !controlPasses(r)).map((r) => r.id).join(", ")})` : ""}`] : []),
  ...(hasFields ? [`- Speaker's qualifier dropped (speaker_hedged): ${hedged.length ? hedged.join(", ") : "none"}`, `- Support only from a member of the public: ${publicOnly.length ? publicOnly.join(", ") : "none"}`] : []),
  ...(gaps.asked ? [`- Citation gaps: ${gaps.n} claim(s) James knows are true but the excerpt doesn't show${gaps.n ? ` (${gaps.ids.join(", ")})` : ""}`] : []),
  "",
  "## Verdicts (rows: James; columns: judge)",
  "",
  `| | ${VERDICTS.join(" | ")} |`,
  `|---|${VERDICTS.map(() => "---").join("|")}|`,
  ...VERDICTS.map((h) => `| **${h}** | ${VERDICTS.map((j) => a.matrix[h][j]).join(" | ")} |`),
  "",
  "## Where they differ",
  "",
  ...(a.disagreements.length
    ? a.disagreements.map((d) => {
        const c = sample.find((x) => x.id === d.id);
        return `- **${d.id}**: James ${d.human}, judge ${d.judge}. "${c?.sentence ?? ""}"${labels[d.id]?.note ? ` James's note: ${labels[d.id].note}` : ""}`;
      })
    : ["- None."]),
  "",
  "Read each disagreement's trace (local, in traces/) before changing the prompt: some will be the judge's error, some James's, and some a claim that is honestly borderline.",
  "",
];
writeFileSync(join(run, "agreement.md"), md.join("\n"));
appendFileSync(join(ROOT, "evals", "runs.jsonl"), JSON.stringify({
  eval: "judge-agreement", at: new Date().toISOString(), run: run.slice(ROOT.length + 1).split("\\").join("/"),
  round: ROUND, model: rows[0]?.model, prompt: rows[0]?.prompt, n: a.n, citationGaps: gaps.asked ? gaps.n : null, exact: a.exact, kappa: a.kappa, problems: a.problems, lenient: lenient.length, controls: `${controlOk.length}/${controls.length}`, ...(hasFields ? { hedged, publicOnly } : {}),
}) + "\n");
console.log(md.slice(0, 8).join("\n"));
