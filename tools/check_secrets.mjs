#!/usr/bin/env node
/**
 * check_secrets.mjs: refuse to let keys, tokens or assessor owner data into git.
 *
 *   node tools/check_secrets.mjs            scan every tracked file as it is on disk
 *   node tools/check_secrets.mjs --staged   scan what is staged for the next commit (pre-commit hook)
 *
 * It reports file, line and which rule matched, never the matched text, so its own output is
 * safe to paste anywhere. Exit 1 on any finding.
 *
 * Three kinds of rule:
 *   - known token shapes (Anthropic, GitHub, AWS, Slack, private key blocks) and long literal
 *     values assigned to names like API_KEY or SECRET;
 *   - the exact value of the Kit key, read from KIT_API_KEY or the key file digest_email.mjs uses,
 *     so a key with no telltale prefix is still caught;
 *   - file names that should never be committed (.env, *-api-key.txt, *.pem), anything under the
 *     private folders research/ and handoff/, and the assessor owner and mailing-address fields
 *     (CLAUDE.md: never commit owner names).
 *
 * Dependency-free on purpose (git + Node stdlib), so it runs on any machine that runs the digest.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

export const RULES = [
  { name: "Anthropic API key", re: /sk-ant-[A-Za-z0-9_-]{20,}/ },
  { name: "GitHub token", re: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|github_pat_[A-Za-z0-9_]{30,}/ },
  { name: "AWS access key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { name: "private key block", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  {
    name: "long literal assigned to a secret-looking name",
    re: /\b[A-Za-z_]*(api[_-]?key|secret|token|passw(or)?d)[A-Za-z_]*\b["']?\s*[:=]\s*["']?[A-Za-z0-9_\-+/]{24,}["']?/i,
  },
  // Field names are assembled so this line does not match its own rule.
  {
    name: "assessor owner or mailing-address field",
    re: new RegExp(`\\b(${["OWNER", "_[123]"].join("")}|${["MAIL", "_STREET"].join("")}(_2)?|${["PREV", "_GRANTOR"].join("")})\\b`),
  },
];

export const BAD_NAMES = [
  { name: ".env file", re: /(^|\/)\.env(\.[^/]*)?$/ },
  { name: "API key file", re: /-api-key\.txt$/i },
  { name: "key or certificate file", re: /\.(pem|p12|pfx|key)$/i },
  { name: "SSH private key", re: /(^|\/)id_(rsa|ed25519|ecdsa)$/ },
  // Private folders that live only on the editor's computer. Both are in .gitignore too; this
  // catches `git add -f`. research/ is its own private repo, checked out here.
  { name: "private folder (research/ or handoff/), never committed here", re: /^(research|handoff)\// },
];

/** Known secret values to look for literally. Never printed, never returned to callers. */
export function knownSecrets(env = process.env) {
  const out = [];
  if (env.KIT_API_KEY && env.KIT_API_KEY.trim().length >= 16) out.push(env.KIT_API_KEY.trim());
  const file = env.KIT_KEY_FILE ?? fileURLToPath(new URL("../../kit-api-key.txt", import.meta.url));
  if (existsSync(file)) {
    const m = readFileSync(file, "utf8").match(/^\s*KIT_API_KEY\s*=\s*(\S+)/m);
    const v = (m ? m[1] : readFileSync(file, "utf8")).trim();
    if (v.length >= 16) out.push(v);
  }
  return out;
}

/** Scan one file's text. Returns [{line, rule}] with no matched text. */
export function scanText(text, secrets = []) {
  const hits = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const r of RULES) if (r.re.test(line)) hits.push({ line: i + 1, rule: r.name });
    for (const s of secrets) if (line.includes(s)) hits.push({ line: i + 1, rule: "exact value of the Kit API key" });
  });
  return hits;
}

export function scanName(path) {
  return BAD_NAMES.filter((r) => r.re.test(path)).map((r) => r.name);
}

const git = (args, opts = {}) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28, ...opts });

function isBinary(buf) {
  return buf.subarray(0, 8000).includes(0);
}

export function run({ staged = false, cwd = process.cwd(), env = process.env } = {}) {
  const files = staged
    ? git(["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"], { cwd }).split("\0").filter(Boolean)
    : git(["ls-files", "-z"], { cwd }).split("\0").filter(Boolean);
  const secrets = knownSecrets(env);
  const findings = [];
  for (const f of files) {
    for (const why of scanName(f)) findings.push({ file: f, line: 0, rule: why });
    let buf;
    try {
      buf = staged ? execFileSync("git", ["show", `:${f}`], { cwd, maxBuffer: 1 << 28 }) : readFileSync(`${cwd}/${f}`);
    } catch {
      continue; // deleted in the working tree but still tracked
    }
    if (isBinary(buf)) continue;
    for (const h of scanText(buf.toString("utf8"), secrets)) findings.push({ file: f, ...h });
  }
  return { scanned: files.length, findings };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const staged = process.argv.includes("--staged");
  const { scanned, findings } = run({ staged });
  if (findings.length) {
    console.error(`check_secrets: ${findings.length} finding(s) in ${scanned} ${staged ? "staged " : ""}files:`);
    for (const f of findings) console.error(`  ${f.file}${f.line ? `:${f.line}` : ""}  ${f.rule}`);
    console.error("Nothing was printed from the files themselves. Remove the value, or add the file to .gitignore.");
    process.exit(1);
  }
  console.log(`check_secrets: ${scanned} ${staged ? "staged " : ""}files, nothing found.`);
}
