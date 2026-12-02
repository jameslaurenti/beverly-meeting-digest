#!/usr/bin/env node
/**
 * spotcheck.mjs: James checks a blind sample of the number check's calls by ear, from his phone.
 *
 *   node evals/numbers/spotcheck.mjs --draw 1      draw round 1 (frozen once drawn)
 *   node evals/numbers/spotcheck.mjs --score 1     score round 1 from its answers.json
 *
 * The number check says, for each number in a published paragraph with a recording link, whether the
 * transcript has it near the link (found), only elsewhere in the recording, or not at all. Until James
 * checks some of those calls against the recording, its rate says how traceable the numbers are, not
 * how often they are wrong. This draws a mix of flagged and traced numbers, hides which is which, and
 * gives him each one as a published sentence plus a link into the video. He listens and answers.
 *
 * Nothing from a transcript goes into the sample: the sentence is published copy and the link is a
 * public recording, so the cards can sit on a private page he opens on his phone.
 *
 * Writes evals/numbers/spotcheck/<N>/:
 *   sample.json    the items with the check's call (committed; the page never sees this file)
 *   cards.json     the same items without the call, for the page
 *   answers.json   James's answers, saved from the page (committed)
 *   report.md      the score (from --score), and a line in evals/runs.jsonl
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { seededShuffle } from "../judge/claims.mjs";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const DIR = (n) => join(ROOT, "evals", "numbers", "spotcheck", String(n));

/** How many of each call go in a round. Flags are the point; found numbers check the other direction. */
export const MIX = { "not found": 10, elsewhere: 5, found: 10 };

export const ANSWERS = {
  // "on screen": shown on a slide or spreadsheet in the video but not said (added Nov 26 from James's
  // note on card 1 of round 1). The check reads captions, so it can't see these.
  said: ["matches", "different", "on screen", "not here", "cant tell"],
  right: ["yes", "no", "unsure"],
};

/** The sentence in a paragraph that holds a number, so the card shows one sentence, not the paragraph. */
export function sentenceWith(text, raw) {
  // A sentence ends at . ! or ? followed by a space and a capital, digit, quote or $, so the point in
  // "$1.6 million" never splits one, and neither does a page cite, "(p. 38)", or a title, "Dr. Smith".
  const parts = text.split(/(?<!\b(?:p|pp|No|St|Mr|Ms|Mrs|Dr)\.)(?<=[.!?]["”’)]*)\s+(?=[A-Z0-9“"$(])/);
  return (parts.find((p) => p.includes(raw)) ?? text).trim();
}

/** Pick a round's items from the number check's per-number results. Pure, for the tests. */
export function drawItems(results, snapshots, notes, seed, mix = MIX) {
  const pools = Object.fromEntries(Object.keys(mix).map((k) => [k, []]));
  for (const [slug, r] of Object.entries(results)) {
    const snap = snapshots[slug];
    if (!snap || !r.published?.perNumber) continue;
    const seen = new Set();
    for (const n of r.published.perNumber) {
      if (!(n.status in pools)) continue;
      if ((notes[slug]?.[n.story] ?? []).some((d) => d.number === n.raw)) continue; // declared math: checked by its note
      const key = `${slug}:${n.story}:${n.paragraph}:${n.raw}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const story = snap.stories.find((s) => s.id === n.story);
      const block = story?.blocks[n.paragraph];
      if (!block?.moments?.length) continue;
      const links = block.moments.slice(0, 3).map((m) => {
        const vid = snap.videos?.[m.src];
        const from = Math.max(0, m.s - 60);
        return vid ? { s: m.s, from, url: `https://www.youtube.com/watch?v=${vid}&t=${from}s` } : null;
      }).filter(Boolean);
      if (!links.length) continue;
      pools[n.status].push({
        key,
        slug,
        story: n.story,
        paragraph: n.paragraph,
        number: n.raw,
        call: n.status,
        headline: story.headline,
        sentence: sentenceWith(block.text, n.raw),
        paragraphText: block.text,
        links,
      });
    }
  }
  // At most one number per paragraph, so one dense paragraph (a fee schedule) can't fill a round.
  const picked = [];
  const paragraphs = new Set();
  for (const [status, k] of Object.entries(mix)) {
    let n = 0;
    for (const x of seededShuffle(pools[status], seed)) {
      if (n >= k) break;
      const p = `${x.slug}:${x.story}:${x.paragraph}`;
      if (paragraphs.has(p)) continue;
      paragraphs.add(p);
      picked.push(x);
      n++;
    }
  }
  return seededShuffle(picked, seed + 1).map((x, i) => ({ id: `c${String(i + 1).padStart(2, "0")}`, ...x }));
}

/** A caption line that may hold a number, said or written: digits, or the words for sizes and shares. */
export const NUMBERISH = /\d|\b(?:hundred|thousand|million|billion|percent|dollars?|half|quarter)\b/i;

/**
 * The caption lines James scans on a card: the check's window around each of the paragraph's links
 * (a minute before to five minutes after), in the public video's own seconds so each line can link
 * there. Raw captions, never cleaned up by a model, which could quietly fix or invent a number.
 */
export function excerptFor(block, videos, transcripts, aliases, w = { before: 60, after: 300 }) {
  return block.moments.slice(0, 3).map((m) => {
    const video = videos[m.src];
    const alias = aliases[video];
    const t = transcripts.get(alias ? alias.transcript_video : video);
    if (!video || !t) return null;
    const off = alias ? alias.offset : 0;
    const lines = t.blocks
      .filter((b) => b.s - off >= m.s - w.before && b.s - off <= m.s + w.after)
      .map((b) => ({ s: b.s - off, t: b.text, n: NUMBERISH.test(b.text) }));
    return { video, link: m.s, lines };
  }).filter(Boolean);
}

/** Score James's answers against the check's hidden calls. Pure, for the tests. */
export function score(items, answers) {
  const rows = items.map((it) => ({ ...it, a: answers[it.id] })).filter((r) => r.a?.said);
  const by = (call) => rows.filter((r) => r.call === call);
  const count = (rs, said) => rs.filter((r) => r.a.said === said).length;
  const flagged = rows.filter((r) => r.call !== "found");
  const found = by("found");
  return {
    answered: rows.length,
    of: items.length,
    table: Object.fromEntries(["not found", "elsewhere", "found"].map((c) => [c, Object.fromEntries(ANSWERS.said.map((s) => [s, count(by(c), s)]))])),
    // A flag is a real copy error when James hears a different number, or none, and says the copy is wrong.
    flagsRealErrors: flagged.filter((r) => r.a.said === "different" || r.a.right === "no").map((r) => r.id),
    // A flag the check should not have raised: the number is said there and matches.
    flagsSaidAndMatch: flagged.filter((r) => r.a.said === "matches").map((r) => r.id),
    // A flag on a number shown in the video but never said: a limit of reading captions, not a copy error.
    flagsOnScreen: flagged.filter((r) => r.a.said === "on screen").map((r) => r.id),
    // A "found" that James says is wrong: the check's worst miss, a wrong number it passed.
    foundButWrong: found.filter((r) => r.a.said === "different" || r.a.right === "no").map((r) => r.id),
    foundAndMatch: count(found, "matches"),
    foundCount: found.length,
  };
}

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? Number(process.argv[i + 1]) : null; };
const argStr = (name) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : null; };

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const draw = arg("draw"), sc = arg("score"), ex = arg("excerpts");
  if (ex) {
    // Caption text for each card, written OUTSIDE the repo (--out): transcripts include residents at
    // public comment, so they go only into the private page's storage and are deleted after scoring.
    const outDir = argStr("out");
    if (!outDir || outDir.startsWith(ROOT)) { console.error("usage: --excerpts <N> --out <a folder outside the repo>"); process.exit(2); }
    const { loadTranscripts } = await import("./core.mjs");
    const transcripts = loadTranscripts();
    const aliases = JSON.parse(readFileSync(join(ROOT, "evals", "video_aliases.json"), "utf8"));
    const { items } = JSON.parse(readFileSync(join(DIR(ex), "sample.json"), "utf8"));
    mkdirSync(outDir, { recursive: true });
    for (const it of items) {
      const snap = JSON.parse(readFileSync(join(ROOT, "editlog", it.slug, "published.json"), "utf8"));
      const block = snap.stories.find((s) => s.id === it.story).blocks[it.paragraph];
      const excerpt = excerptFor(block, snap.videos || {}, transcripts, aliases);
      writeFileSync(join(outDir, `${it.id}.json`), JSON.stringify({ excerpt }));
      console.log(`${it.id}: ${excerpt.map((e) => `${e.lines.length} lines`).join(" + ") || "no transcript"}`);
    }
  } else if (draw) {
    const out = DIR(draw);
    if (existsSync(join(out, "sample.json"))) { console.error(`spot-check round ${draw} is already drawn; rounds are frozen`); process.exit(1); }
    const results = JSON.parse(readFileSync(join(ROOT, "evals", "results", "numbers.json"), "utf8")).results;
    const snapshots = {}, notes = {};
    for (const slug of Object.keys(results)) {
      const f = join(ROOT, "editlog", slug, "published.json");
      if (existsSync(f)) snapshots[slug] = JSON.parse(readFileSync(f, "utf8"));
      const d = join(ROOT, "evals", "numbers", "derivations", `${slug}.json`);
      if (existsSync(d)) notes[slug] = JSON.parse(readFileSync(d, "utf8"));
    }
    const seed = 20261125 + draw;
    const items = drawItems(results, snapshots, notes, seed);
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "sample.json"), JSON.stringify({ round: draw, seed, mix: MIX, drawnFrom: "evals/results/numbers.json, published issues", items }, null, 2) + "\n");
    writeFileSync(join(out, "cards.json"), JSON.stringify(items.map(({ call, key, ...card }) => card), null, 2) + "\n");
    writeFileSync(join(out, "answers.json"), JSON.stringify({ _about: "James's answers from the spot-check page, keyed by card id. said: matches | different | not here | cant tell. right (asked unless said is matches): yes | no | unsure.", answers: {} }, null, 2) + "\n");
    const calls = items.reduce((a, x) => ({ ...a, [x.call]: (a[x.call] ?? 0) + 1 }), {});
    console.log(`spot-check round ${draw}: ${items.length} numbers from ${new Set(items.map((x) => x.slug)).size} issues (${Object.entries(calls).map(([k, v]) => `${v} ${k}`).join(", ")})`);
  } else if (sc) {
    const out = DIR(sc);
    const { items } = JSON.parse(readFileSync(join(out, "sample.json"), "utf8"));
    const { answers } = JSON.parse(readFileSync(join(out, "answers.json"), "utf8"));
    const s = score(items, answers);
    const ids = (xs) => (xs.length ? ` (${xs.join(", ")})` : "");
    const md = [
      `# Number check spot-check, round ${sc}`,
      "",
      `James listened to each number at its link and answered without knowing the check's call. Answered: ${s.answered} of ${s.of}.`,
      "",
      "| Check's call | Said, matches | Said, different | On screen, not said | Not said there | Can't tell |",
      "|---|---|---|---|---|---|",
      ...Object.entries(s.table).map(([c, t]) => `| ${c} | ${t.matches} | ${t.different} | ${t["on screen"]} | ${t["not here"]} | ${t["cant tell"]} |`),
      "",
      `- Flags that were real errors in the copy: ${s.flagsRealErrors.length}${ids(s.flagsRealErrors)}`,
      `- Flags where the number was said there and matches (the check missed it): ${s.flagsSaidAndMatch.length}${ids(s.flagsSaidAndMatch)}`,
      `- Flags where the number was shown on screen but not said (the check can't see slides): ${s.flagsOnScreen.length}${ids(s.flagsOnScreen)}`,
      `- Found numbers James confirmed: ${s.foundAndMatch} of ${s.foundCount}`,
      `- Found numbers that are wrong (the check passed a wrong number): ${s.foundButWrong.length}${ids(s.foundButWrong)}`,
      "",
    ].join("\n");
    writeFileSync(join(out, "report.md"), md);
    let code = null;
    try { code = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT }).toString().trim(); } catch {}
    appendFileSync(join(ROOT, "evals", "runs.jsonl"), JSON.stringify({ eval: "numbers-spotcheck", at: new Date().toISOString(), code, round: sc, answered: s.answered, of: s.of, flagsRealErrors: s.flagsRealErrors.length, flagsSaidAndMatch: s.flagsSaidAndMatch.length, foundButWrong: s.foundButWrong.length, foundAndMatch: s.foundAndMatch, foundCount: s.foundCount }) + "\n");
    console.log(md);
  } else {
    console.error("usage: node evals/numbers/spotcheck.mjs --draw <N> | --score <N>");
    process.exit(2);
  }
}
