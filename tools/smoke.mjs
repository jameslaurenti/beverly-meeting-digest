#!/usr/bin/env node
/**
 * smoke.mjs: the "did anything break?" check to run before and after every change.
 *
 *   node tools/smoke.mjs              offline checks: secret scan + every unit test file
 *   node tools/smoke.mjs --network    also the two dry runs that read live sources:
 *                                     the email builder (reads the site's published feeds)
 *                                     and the ingest (reads BevCam's feed; note it still adds
 *                                     newly found videos to .ingest/queue.json)
 *
 * The four watchers (agendas, land use, legislature, archive) are left out on purpose: each
 * pass makes dozens of polite, spaced requests to city and state sites, and their fixture
 * tests already cover the parsing. Run them on their normal weekly schedule, not here.
 *
 * Prints one line per check, compares with the previous run (.smoke/last.json, not committed),
 * and exits 1 if anything failed.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const NETWORK = process.argv.includes("--network");
const LAST = join(ROOT, ".smoke", "last.json");

function sh(args, timeoutMs) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8", timeout: timeoutMs });
  return { code: r.status ?? 1, out: `${r.stdout ?? ""}${r.stderr ?? ""}`, ms: Date.now() - t0, timedOut: !!r.error };
}

const checks = [];

// 1. Secret scan of every tracked file.
{
  const r = sh(["tools/check_secrets.mjs"], 60_000);
  checks.push({ name: "secret scan", ok: r.code === 0, detail: r.out.trim().split("\n")[0], ms: r.ms });
}

// 2. Every unit test file, one at a time, so a failure names its file.
const testFiles = [
  ...readdirSync(ROOT).filter((f) => f.endsWith(".test.mjs")),
  ...["tools", "evals"].flatMap((dir) =>
    readdirSync(join(ROOT, dir), { recursive: true })
      .map((f) => String(f).split("\\").join("/"))
      .filter((f) => f.endsWith(".test.mjs"))
      .map((f) => `${dir}/${f}`),
  ),
].sort();
for (const f of testFiles) {
  const r = sh(["--test", f], 300_000);
  // The spec reporter prints "ℹ pass N" in a terminal; piped output gets TAP, "# pass N".
  const num = (k) => Number((r.out.match(new RegExp(`^(?:ℹ|#) ${k} (\\d+)`, "m")) || [])[1] ?? NaN);
  const pass = num("pass"), fail = num("fail");
  const failed = [...r.out.matchAll(/^✖ (.+?) \(\d/gm)].map((m) => m[1]).filter((n, i, a) => a.indexOf(n) === i && n !== "failing tests:");
  checks.push({
    name: `tests: ${f}`,
    ok: r.code === 0,
    detail: r.timedOut ? "timed out" : `${pass} passed, ${fail} failed`,
    pass, fail, failed, ms: r.ms,
  });
}

// 3. Optional live dry runs.
if (NETWORK) {
  const e = sh(["digest_email.mjs", "--dry-run"], 120_000);
  checks.push({ name: "email builder dry run", ok: e.code === 0, detail: e.code === 0 ? "preview built" : e.out.trim().split("\n").slice(-1)[0], ms: e.ms });
  const g = sh(["beverly_ingest.mjs", "--dry-run"], 300_000);
  checks.push({ name: "ingest dry run", ok: g.code === 0, detail: g.code === 0 ? "feed read" : g.out.trim().split("\n").slice(-1)[0], ms: g.ms });
}

// Report, with what changed since the last run.
const prev = existsSync(LAST) ? JSON.parse(readFileSync(LAST, "utf8")) : null;
const prevByName = new Map((prev?.checks ?? []).map((c) => [c.name, c]));
let failures = 0;
for (const c of checks) {
  if (!c.ok) failures++;
  const p = prevByName.get(c.name);
  const change = !p ? "" : p.ok === c.ok && p.detail === c.detail ? "" : `  (last run: ${p.detail})`;
  console.log(`${c.ok ? "ok  " : "FAIL"}  ${c.name}: ${c.detail}  [${(c.ms / 1000).toFixed(1)}s]${change}`);
  for (const n of c.failed ?? []) console.log(`        failing: ${n}`);
}
const totals = checks.reduce((a, c) => ({ pass: a.pass + (c.pass || 0), fail: a.fail + (c.fail || 0) }), { pass: 0, fail: 0 });
console.log(`\n${totals.pass} tests passed, ${totals.fail} failed, ${failures} check(s) failed${NETWORK ? "" : " (offline; add --network for the dry runs)"}.`);

mkdirSync(dirname(LAST), { recursive: true });
writeFileSync(LAST, JSON.stringify({ at: new Date().toISOString(), network: NETWORK, checks }, null, 2));
process.exit(failures ? 1 : 0);
