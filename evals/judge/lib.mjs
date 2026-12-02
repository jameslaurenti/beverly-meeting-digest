/**
 * The judge's pure parts: build the request for one claim, read its answer, and score the judge
 * against James's labels. No network here; judge.mjs makes the calls.
 */
import { createHash } from "node:crypto";

export const VERDICTS = ["supported", "partly", "not supported", "not in recording"];

export const SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: VERDICTS },
    evidence_seconds: { type: "array", items: { type: "integer" } },
    reason: { type: "string" },
  },
  required: ["verdict", "evidence_seconds", "reason"],
  additionalProperties: false,
};

// v2 adds two fields beside the verdict, so the verdict keeps its meaning and v1 and v2 stay comparable.
export const SUPPORT_FROM = ["official or staff", "applicant", "member of the public", "mixed", "none", "unclear"];
export const SCHEMA_V2 = {
  ...SCHEMA,
  properties: {
    verdict: SCHEMA.properties.verdict,
    speaker_hedged: { type: "boolean" },
    support_from: { type: "string", enum: SUPPORT_FROM },
    evidence_seconds: SCHEMA.properties.evidence_seconds,
    reason: SCHEMA.properties.reason,
  },
  required: ["verdict", "speaker_hedged", "support_from", "evidence_seconds", "reason"],
};

/** The answer schema for a prompt version: faithfulness.v1 has the verdict only; v2 and later add the two fields. */
export const schemaFor = (promptName) => (/\.v1$/.test(promptName) ? SCHEMA : SCHEMA_V2);

export const promptVersion = (name, text) => ({ name, sha256: createHash("sha256").update(text).digest("hex").slice(0, 12) });

const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** The user turn for one claim: story, paragraph, the sentence, and the excerpt with seconds. */
export function userContent(claim, excerpts) {
  const lines = [
    `Story headline: ${claim.headline}`,
    "",
    "Paragraph (context):",
    claim.paragraphText,
    "",
    "Sentence to check:",
    claim.sentence,
    "",
  ];
  excerpts.forEach((blocks, i) => {
    lines.push(excerpts.length > 1 ? `Excerpt ${i + 1} of ${excerpts.length}:` : "Excerpt:");
    if (!blocks.length) lines.push("(empty)");
    for (const b of blocks) lines.push(`[${b.s}] (${clock(b.s)}) ${b.text}`);
    lines.push("");
  });
  return lines.join("\n");
}

/** Parse and check the judge's JSON. Throws on anything off-schema, so a bad answer is an error, not a grade. */
export function parseVerdict(text, schema = SCHEMA) {
  const o = JSON.parse(text);
  if (!VERDICTS.includes(o.verdict)) throw new Error(`verdict not in the set: ${o.verdict}`);
  if (!Array.isArray(o.evidence_seconds) || !o.evidence_seconds.every(Number.isInteger)) throw new Error("evidence_seconds must be integers");
  if (typeof o.reason !== "string") throw new Error("reason must be a string");
  if (schema.required.includes("speaker_hedged") && typeof o.speaker_hedged !== "boolean") throw new Error("speaker_hedged must be true or false");
  if (schema.required.includes("support_from") && !SUPPORT_FROM.includes(o.support_from)) throw new Error(`support_from not in the set: ${o.support_from}`);
  return o;
}

/**
 * Whether a control came back as its known answer requires.
 *   swapped: another claim's excerpt, so anything but "supported"
 *   empty: no excerpt, so "not in recording"
 *   hedge-stripped: the speaker's qualifier removed from the copy, so speaker_hedged true
 *   hedge-kept: the published copy, which keeps the qualifier, so speaker_hedged false
 */
export function controlPasses(row) {
  if (row.control === "empty") return row.verdict === "not in recording";
  if (row.control === "swapped") return row.verdict !== "supported";
  if (row.control === "hedge-stripped") return row.speaker_hedged === true;
  if (row.control === "hedge-kept") return row.speaker_hedged === false;
  return false;
}

/**
 * Agreement between James's labels and the judge, on the claims both have.
 *   exact: share where the four-way verdicts match.
 *   kappa: Cohen's kappa on the four-way verdicts (agreement beyond chance; 1 is perfect, 0 is chance).
 *   problems: treating "partly" and "not supported" as a problem James would want flagged, the judge's
 *             recall (problems it caught) and precision (its flags that were real).
 */
export function agreement(labels, judged) {
  const pairs = Object.entries(labels)
    .filter(([id, l]) => l.verdict && l.verdict !== "skip" && judged[id])
    .map(([id, l]) => ({ id, human: l.verdict, judge: judged[id].verdict }));
  const n = pairs.length;
  const matrix = Object.fromEntries(VERDICTS.map((h) => [h, Object.fromEntries(VERDICTS.map((j) => [j, 0]))]));
  for (const p of pairs) matrix[p.human][p.judge]++;
  const exact = n ? pairs.filter((p) => p.human === p.judge).length / n : null;
  let pe = 0;
  for (const v of VERDICTS) {
    const h = pairs.filter((p) => p.human === v).length / (n || 1);
    const j = pairs.filter((p) => p.judge === v).length / (n || 1);
    pe += h * j;
  }
  const kappa = n && pe < 1 ? (exact - pe) / (1 - pe) : null;
  const isProblem = (v) => v === "partly" || v === "not supported";
  const tp = pairs.filter((p) => isProblem(p.human) && isProblem(p.judge)).length;
  const fn = pairs.filter((p) => isProblem(p.human) && !isProblem(p.judge)).length;
  const fp = pairs.filter((p) => !isProblem(p.human) && isProblem(p.judge)).length;
  return {
    n,
    exact,
    kappa,
    problems: { humanFlagged: tp + fn, caught: tp, missed: fn, falseFlags: fp, recall: tp + fn ? tp / (tp + fn) : null, precision: tp + fp ? tp / (tp + fp) : null },
    matrix,
    disagreements: pairs.filter((p) => p.human !== p.judge),
  };
}

/** A rough 95% interval for a proportion (Wilson), so a 20-claim number isn't read as precise. */
export function wilson(k, n, z = 1.96) {
  if (!n) return null;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const r = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - r) / d), Math.min(1, (c + r) / d)];
}

/** First-party prices per million tokens, from the Claude API reference (cached Nov 3, 2026). */
export const PRICES = {
  "claude-opus-5-5": { in: 4, out: 20 },
  "claude-sonnet-5-5": { in: 2, out: 10 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5 },
};

export function costUsd(model, usage) {
  const p = PRICES[model];
  if (!p || !usage) return null;
  const inTok = (usage.input_tokens || 0) + 1.25 * (usage.cache_creation_input_tokens || 0) + 0.1 * (usage.cache_read_input_tokens || 0);
  return (inTok * p.in + (usage.output_tokens || 0) * p.out) / 1e6;
}
