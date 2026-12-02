#!/usr/bin/env node
/**
 * compare.mjs: how often two judge runs give the same verdict on the same claims, with no labels needed.
 *
 *   node evals/judge/compare.mjs <runA> <runB> [<runA2> <runB2> ...]   pairs of run folders
 *
 * Used to check that a prompt change left the verdict alone (v3 against v1), measured against the
 * judge's own run-to-run noise (v1 against a rerun of v1). Prints the claims whose verdict differs.
 * Controls are left out: they have their own known answers.
 */
import { readFileSync } from "node:fs";
import { join, resolve, basename } from "node:path";

const load = (dir) =>
  Object.fromEntries(
    readFileSync(join(resolve(dir), "results.jsonl"), "utf8").trim().split("\n").filter(Boolean)
      .map((l) => JSON.parse(l)).filter((r) => !r.control).map((r) => [r.id, r.verdict]),
  );

const args = process.argv.slice(2);
if (!args.length || args.length % 2) { console.error("usage: node evals/judge/compare.mjs <runA> <runB> [...more pairs]"); process.exit(2); }
let same = 0, total = 0;
for (let i = 0; i < args.length; i += 2) {
  const a = load(args[i]), b = load(args[i + 1]);
  const ids = Object.keys(a).filter((id) => id in b);
  const diff = ids.filter((id) => a[id] !== b[id]);
  same += ids.length - diff.length; total += ids.length;
  console.log(`${basename(resolve(args[i]))}  vs  ${basename(resolve(args[i + 1]))}: same verdict on ${ids.length - diff.length} of ${ids.length}`);
  for (const id of diff) console.log(`  ${id}: ${a[id]} -> ${b[id]}`);
}
if (args.length > 2) console.log(`all pairs: same verdict on ${same} of ${total}`);
