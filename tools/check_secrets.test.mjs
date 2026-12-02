// Tests for check_secrets.mjs. Fake secrets are assembled at run time so this file never
// contains one itself (otherwise the checker would flag its own tests).
import { test } from "node:test";
import assert from "node:assert/strict";
import { scanText, scanName } from "./check_secrets.mjs";

const j = (...parts) => parts.join("");

test("known token shapes are caught, and the report carries no matched text", () => {
  const text = [
    "const ok = 1;",
    `ANTHROPIC_API_KEY=${j("sk-", "ant-", "api03-", "a".repeat(40))}`,
    `token: ${j("gh", "p_", "B".repeat(36))}`,
    j("-----BEGIN ", "RSA PRIVATE KEY-----"),
  ].join("\n");
  const hits = scanText(text);
  assert.deepEqual(
    hits.map((h) => h.line),
    [2, 2, 3, 3, 4],
  );
  assert.ok(hits.every((h) => Object.keys(h).join() === "line,rule"));
});

test("an exact known value is caught even with no telltale prefix", () => {
  const key = j("Zq", "9".repeat(30));
  const hits = scanText(`fetch(url, { headers: { "X-Kit-Api-Key": "${key}" } })`, [key]);
  assert.ok(hits.some((h) => h.rule === "exact value of the Kit API key"));
});

test("assessor owner fields are caught", () => {
  const hits = scanText(`{"PID": 1, "${j("OWNER", "_1")}": "x", "${j("MAIL", "_STREET")}": "y"}`);
  assert.equal(hits.length, 1);
  assert.match(hits[0].rule, /owner/);
});

test("ordinary code that mentions keys is left alone", () => {
  const text = [
    "const file = process.env.KIT_KEY_FILE ?? 'C:\\\\keys\\\\kit-api-key.txt';",
    "if (process.env.KIT_API_KEY) return process.env.KIT_API_KEY.trim();",
    "// The API key is read from KIT_API_KEY. It is never printed.",
    "const tokenCount = usage.input_tokens + usage.output_tokens;",
  ].join("\n");
  assert.deepEqual(scanText(text), []);
});

test("file names that should never be committed", () => {
  assert.deepEqual(scanName(".env"), [".env file"]);
  assert.deepEqual(scanName("config/.env.local"), [".env file"]);
  assert.deepEqual(scanName("kit-api-key.txt"), ["API key file"]);
  assert.deepEqual(scanName("certs/site.pem"), ["key or certificate file"]);
  assert.deepEqual(scanName("tools/check_secrets.mjs"), []);
});

test("the private folders are refused, even when forced past .gitignore", () => {
  assert.equal(scanName("handoff/README.md").length, 1);
  assert.equal(scanName("research/2026-11-23_issue-11-candidates.md").length, 1);
  assert.deepEqual(scanName("tools/handoff_helper.mjs"), [], "only the top-level folder");
  assert.deepEqual(scanName("tools/copy-review/research_notes.py"), [], "only the top-level folder");
});
