#!/usr/bin/env node
/**
 * seed.mjs: plant known mistakes in published issues and count how many the number check catches.
 *
 *   node evals/numbers/seed.mjs
 *
 * The check has rarely met a real error, so its flag count alone can't say whether it works: an
 * empty "needs James" list could mean clean copy or a blind check. This measures recall directly.
 * One mistake at a time, in a copy of the issue (nothing on disk changes):
 *
 *   traced number changed   a number the check traced to the recording, with one digit altered
 *                           ($837,000 -> $857,000). Caught if the check no longer traces it.
 *   declared total changed  a number the digest calculated, altered in the copy. Caught if the
 *                           math check fails.
 *   input changed           one input to declared math, altered in the copy. Caught if the note
 *                           no longer passes cleanly (its input is no longer visible in the story).
 *   summary number changed  a number in a summary line, altered. Caught if it no longer appears in
 *                           the story's body.
 *
 * Needs the vault. Writes evals/results/seeded.md and appends a line to evals/runs.jsonl.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { copyNumbers, SCORED } from "./lib.mjs";
import { checkNote, formulaInputs } from "./derive.mjs";
import { ROOT, loadTranscripts, loadNotes, checkVersion } from "./core.mjs";

/** Change one digit of a number as written: the second significant digit, or the first if alone. */
export function mutate(raw) {
  const digitIdx = [...raw].map((ch, i) => (/\d/.test(ch) ? i : -1)).filter((i) => i >= 0);
  const sig = digitIdx.filter((i, k) => k > 0 || raw[i] !== "0");
  const at = sig.length >= 2 ? sig[1] : sig[0];
  const d = Number(raw[at]);
  const nd = at === sig[0] ? (d === 9 ? 8 : d + 1) : (d + 2) % 10;
  return raw.slice(0, at) + nd + raw.slice(at + 1);
}

const clone = (x) => JSON.parse(JSON.stringify(x));
const replaceIn = (text, raw, to) => text.replace(raw, to);

const EDITLOG = join(ROOT, "editlog");
const transcripts = loadTranscripts();
const tally = {
  "traced number changed": { planted: 0, caught: 0, misses: [] },
  "declared total changed": { planted: 0, caught: 0, misses: [] },
  "input changed": { planted: 0, caught: 0, misses: [] },
  "summary number changed": { planted: 0, caught: 0, misses: [] },
};
const note = (kind, slug, story, raw, to) => tally[kind].misses.push(`${slug} ${story}: ${raw} -> ${to}`);

for (const slug of readdirSync(EDITLOG).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort()) {
  const f = join(EDITLOG, slug, "published.json");
  if (!existsSync(f)) continue;
  const snap = JSON.parse(readFileSync(f, "utf8"));
  const notes = loadNotes(slug);
  const base = checkVersion(snap, transcripts, notes);
  const declared = new Set(Object.entries(notes).flatMap(([s, ns]) => ns.map((n) => `${s}|${n.number}`)));

  // 1. Traced numbers.
  const recheck = (s2) => checkVersion(s2, transcripts, notes);
  for (const story of snap.stories) {
    story.blocks.forEach((b, i) => {
      if (!b.moments.length) return;
      for (const n of copyNumbers(b.text).filter((x) => SCORED.has(x.kind))) {
        if (declared.has(`${story.id}|${n.raw}`)) continue;
        // only numbers the unaltered check traced
        const before = recheckOne(base, story.id, i, n.raw);
        if (!before || before.status !== "found" || before.how === "unit dropped") continue;
        const to = mutate(n.raw);
        const s2 = clone(snap);
        const blk = s2.stories.find((x) => x.id === story.id).blocks[i];
        blk.text = replaceIn(blk.text, n.raw, to);
        const after = recheckOne(recheck(s2), story.id, i, to);
        const t = tally["traced number changed"];
        t.planted++;
        if (after && after.status !== "found") t.caught++;
        else note("traced number changed", slug, story.id, n.raw, to);
      }
    });
  }

  // 2 and 3. Declared math.
  for (const [storyId, ns] of Object.entries(notes)) {
    const story = snap.stories.find((s) => s.id === storyId);
    if (!story) continue;
    for (const nt of ns) {
      if (!nt.formula) continue;
      {
        const to = mutate(nt.number);
        const s2 = clone(story);
        const bi = s2.blocks.findIndex((b) => b.text.includes(nt.number));
        if (bi >= 0) {
          s2.blocks[bi].text = replaceIn(s2.blocks[bi].text, nt.number, to);
          const r = checkNote({ ...nt, number: to }, s2);
          const t = tally["declared total changed"];
          t.planted++;
          if (r.status === "math wrong") t.caught++; else note("declared total changed", slug, storyId, nt.number, to);
        }
      }
      for (const raw of formulaInputs(nt.formula)) {
        const story2 = snap.stories.find((s) => s.id === storyId);
        const bi = story2.blocks.findIndex((b) => b.text.includes(raw));
        if (bi < 0) continue; // an input the story doesn't show: nothing in the copy to alter
        const to = mutate(raw);
        const s2 = clone(snap);
        const st = s2.stories.find((s) => s.id === storyId);
        st.blocks[bi].text = replaceIn(st.blocks[bi].text, raw, to);
        const before = checkNote(nt, story2);
        const r = checkNote(nt, st);
        const full = checkVersion(s2, transcripts, notes);
        const traceFails = (full.perNumber.find((x) => x.story === storyId && x.paragraph === bi && x.raw === to)?.status ?? "") !== "found";
        const t = tally["input changed"];
        t.planted++;
        if (r.status !== before.status || r.obvious !== before.obvious || traceFails) t.caught++;
        else note("input changed", slug, storyId, raw, to);
      }
    }
  }

  // 4. Summary lines.
  for (const story of snap.stories) {
    if (!story.dek) continue;
    for (const n of copyNumbers(story.dek).filter((x) => SCORED.has(x.kind))) {
      const to = mutate(n.raw);
      const s2 = clone(snap);
      const st = s2.stories.find((x) => x.id === story.id);
      st.dek = replaceIn(st.dek, n.raw, to);
      const r = checkVersion(s2, transcripts, notes);
      const t = tally["summary number changed"];
      t.planted++;
      if (r.triage.needsJames.some((x) => x.story === story.id && x.number === to)) t.caught++;
      else note("summary number changed", slug, story.id, n.raw, to);
    }
  }
}

function recheckOne(result, story, paragraph, raw) {
  return result.perNumber?.find((x) => x.story === story && x.paragraph === paragraph && x.raw === raw) ?? null;
}

let code = "unknown";
try { code = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(); } catch {}
const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(0)}%` : "n/a");
const md = [
  "# Planted errors: how many does the number check catch?",
  "",
  "From `node evals/numbers/seed.mjs`. One mistake at a time, in a copy of each published issue: one digit",
  "of a number changed ($837,000 to $857,000). See the script's header for what counts as caught.",
  "",
  "| Mistake | Planted | Caught | Recall |",
  "|---|---|---|---|",
  ...Object.entries(tally).map(([k, t]) => `| ${k} | ${t.planted} | ${t.caught} | ${pct(t.caught, t.planted)} |`),
  "",
  "## Missed",
  "",
  ...Object.entries(tally).flatMap(([k, t]) => (t.misses.length ? [`**${k}**`, "", ...t.misses.map((m) => `- ${m}`), ""] : [])),
];
writeFileSync(join(ROOT, "evals", "results", "seeded.md"), md.join("\n") + "\n");
appendFileSync(join(ROOT, "evals", "runs.jsonl"), JSON.stringify({ eval: "numbers-seeded", at: new Date().toISOString(), code, recall: Object.fromEntries(Object.entries(tally).map(([k, t]) => [k, { planted: t.planted, caught: t.caught }])) }) + "\n");
for (const [k, t] of Object.entries(tally)) console.log(`${k.padEnd(24)} planted ${String(t.planted).padStart(3)}  caught ${String(t.caught).padStart(3)}  recall ${pct(t.caught, t.planted)}`);
