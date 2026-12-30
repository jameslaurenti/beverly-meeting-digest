#!/usr/bin/env node
/**
 * capture.mjs: save what Claude drafted next to what James published, and what he changed.
 *
 *   node tools/editlog/capture.mjs 2026-11-23     one issue (run on Monday, after publishing)
 *   node tools/editlog/capture.mjs --all          every issue on the site, filling in the past
 *
 * Every version comes from a site repo's git history, so nothing needs saving by hand. An issue
 * published on jameslaurenti.com is read from its repo (SITE_REPO, default jameslaurentiweb in the
 * folder above this one), also after the copy on insidebeverly.com. Every other edition is read
 * from Inside Beverly's (NEW_SITE_REPO, default insidebeverly in the same folder), where a draft is
 * app/experiments/<slug>/ and publishing moves that folder to content/issues/<slug>/:
 *
 *   draft      the first commit of the hidden review copy (app/experiments/beverly-digest-<slug>/),
 *              the version James first line-edits. It already reflects his lineup and content
 *              notes from Friday curation, so it measures line editing, not story choice.
 *   published  the commit that put the issue at app/beverly/digest/<slug>/ on main.
 *   final      the issue as it stands on main today, after any post-publication fixes.
 *   gemini     P4 only (from issue 13): the first commit titled "Issue N Gemini pass: ..." (or, for
 *              an edition, "Feb 1 edition Gemini pass: ..."), the draft
 *              after Gemini's rewrite and Claude's check, before James reads it. When present, diff.json
 *              and diff.md also split draft to published into the pass and James's editing.
 *
 * Writes editlog/<slug>/{draft,published,final}.json (story text, summary lines, headlines and
 * the recording second each paragraph links to), editlog/<slug>/diff.json (draft to published,
 * and published to final), editlog/<slug>/diff.md (the same, readable), and refreshes
 * editlog/summary.json and editlog/summary.md (one row per issue). Read-only on the site repos:
 * it fetches, then runs `git log`, `git ls-tree` and `git show`, nothing else.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { extractIssue, diffIssues, passCommit, passLines } from "./lib.mjs";
import { editionAt } from "./edition.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SITE = process.env.SITE_REPO || join(ROOT, "..", "jameslaurentiweb");
const NEW_SITE = process.env.NEW_SITE_REPO || join(ROOT, "..", "insidebeverly");
const OUT = join(ROOT, "editlog");
const MAIN = process.env.SITE_MAIN || "origin/main";

const run = (cwd) => (...args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] }).trim();
const git = run(SITE);
const newGit = run(NEW_SITE);
const lines = (text) => text.split("\n").filter(Boolean);
const firstCommit = (ref, path) => git("log", ref, "--reverse", "--format=%H %cI", "--", path).split("\n")[0] || null;

const isSlug = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const folders = (g, path) => { try { return lines(g("ls-tree", "--name-only", `${MAIN}:${path}`)).filter(isSlug); } catch { return []; } };
/** Issues published on jameslaurenti.com, and the editions that only came out on insidebeverly.com. */
export function onSites() {
  const old = folders(git, "app/beverly/digest");
  return { old, editions: folders(newGit, "content/issues").filter((s) => !old.includes(s)) };
}

/** An edition's versions. Main moves by merges, so its history is read one merge at a time. */
async function editionVersions(slug) {
  const pub = `content/issues/${slug}`;
  const exp = `app/experiments/${slug}`;
  const at = async (line, path) => {
    if (!line) return null;
    const [sha, date] = line.split(" ");
    return { sha, date, path, issue: await editionAt(NEW_SITE, sha, path) };
  };
  const log = (ref, path, ...more) => lines(newGit("log", ref, ...more, "--format=%H %cI %s", "--", path));
  // The commit that moves a draft out to publish it also touches the folder, so only ones that still have it count.
  const has = (line) => { try { newGit("cat-file", "-e", `${line.split(" ")[0]}:${exp}/index.ts`); return true; } catch { return false; } };
  const drafts = log("--all", exp, "--reverse", "--topo-order").filter(has);
  const pass = passCommit(drafts);
  const onMain = log(MAIN, pub, "--first-parent", "-m");
  return {
    draft: await at(drafts[0], exp),
    gemini: pass && (await at(`${pass.sha} ${pass.date}`, exp)),
    published: await at(onMain.at(-1), pub),
    final: await at(onMain[0], pub),
  };
}

export async function versions(slug) {
  if (onSites().editions.includes(slug)) return editionVersions(slug);
  const pub = `app/beverly/digest/${slug}/page.tsx`;
  const exp = `app/experiments/beverly-digest-${slug}/page.tsx`;
  const at = (line, path) => {
    if (!line) return null;
    const [sha, date] = line.split(" ");
    return { sha, date, path, issue: extractIssue(git("show", `${sha}:${path}`)) };
  };
  const draft = at(firstCommit("--all", exp), exp);
  const log = git("log", "--all", "--reverse", "--format=%H %cI %s", "--", exp).split("\n").filter(Boolean);
  const pc = passCommit(log);
  const gemini = pc ? at(`${pc.sha} ${pc.date}`, exp) : null;
  const published = at(firstCommit(MAIN, pub), pub);
  const finalSha = git("log", MAIN, "-1", "--format=%H %cI", "--", pub);
  const final = at(finalSha, pub);
  return { draft, gemini, published, final };
}

// Redactions: text the editor cut from a draft that shouldn't be republished here, such as a private
// person's name or a sensitive detail. The list is private ([{ "slug", "find", "replace" }], default
// research/editlog-redactions.json) and is applied to every version after extraction, so `--all`
// never puts back what was redacted.
const REDACTIONS = process.env.EDITLOG_REDACTIONS || join(ROOT, "research", "editlog-redactions.json");
const redactions = existsSync(REDACTIONS) ? JSON.parse(readFileSync(REDACTIONS, "utf8")) : [];
export const redact = (slug, text, list = redactions) =>
  list.filter((r) => r.slug === slug).reduce((t, r) => t.split(r.find).join(r.replace), text);

const snap = (slug, v) =>
  v && JSON.parse(redact(slug, JSON.stringify({ commit: v.sha, date: v.date, path: v.path, ...v.issue })));

function excerpt(t, n = 22) {
  const w = (t || "").split(" ");
  return w.length > n ? `${w.slice(0, n).join(" ")} \u2026` : t;
}

function diffMarkdown(slug, snaps, d1, d2, split = null) {
  const L = [snaps.published?.path?.startsWith("content/") ? `# Edits to the ${slug} edition` : `# Edits to issue ${snaps.published?.number ?? "?"} (${slug})`, ""];
  const pct = (r) => (r == null ? "n/a" : `${(r * 100).toFixed(1)}%`);
  if (!d1) {
    L.push("No draft commit for this issue: it went into git at publish, so there is nothing to compare.", "");
  } else {
    L.push(
      `Draft ${snaps.draft.commit.slice(0, 7)} (${snaps.draft.date.slice(0, 10)}) to published ${snaps.published.commit.slice(0, 7)} (${snaps.published.date.slice(0, 10)}).`,
      "",
      `- ${pct(d1.draftKept)} of the draft's words survive; ${pct(d1.publishedNew)} of the published words are new. The issue went from ${d1.wordsBefore} to ${d1.wordsAfter} words (edit distance ${d1.wordsChanged}, ${pct(d1.changeRate)} of the draft).`,
      `- Paragraphs: ${d1.counts.kept} kept, ${d1.counts.rewritten} rewritten, ${d1.counts.cut} cut, ${d1.counts.added} added, ${d1.counts.moved} moved.`,
      `- Stories cut: ${d1.storiesCut.join(", ") || "none"}. Added: ${d1.storiesAdded.join(", ") || "none"}. Moved: ${d1.storiesMoved.join(", ") || "none"}.`,
      `- Top summary ${d1.ledeChanged ? "rewritten" : "unchanged"}.`,
      "",
    );
    if (split) L.push(...passLines(snaps.gemini, split.pass, split.james));
    for (const s of d1.stories) {
      if (s.op === "cut" || s.op === "added") {
        L.push(`## ${s.id}: story ${s.op}`, "", `${s.headline ?? ""} (${s.words} words)`, "");
        continue;
      }
      if (s.op === "kept") continue;
      const before = snaps.draft.stories.find((x) => x.id === s.id);
      const after = snaps.published.stories.find((x) => x.id === s.id);
      L.push(
        `## ${s.id}: ${pct(s.draftKept)} of the draft kept, ${pct(s.publishedNew)} new${s.moved ? ", moved" : ""}`,
        "",
        `${s.counts.kept} kept, ${s.counts.rewritten} rewritten, ${s.counts.cut} cut, ${s.counts.added} added, ${s.counts.moved} moved.` +
          `${s.headlineChanged ? " Headline changed." : ""}${s.dekChanged ? " Summary line changed." : ""}${s.voteChanged ? " Vote line changed." : ""}`,
        "",
      );
      if (s.headlineChanged) L.push(`- Headline was: ${before.headline}`, `- Headline now: ${after.headline}`);
      for (const b of s.blocks) {
        if (b.op === "cut") L.push(`- Cut: ${excerpt(before.blocks[b.before].text)}`);
        if (b.op === "added") L.push(`- Added: ${excerpt(after.blocks[b.after].text)}`);
        if (b.op === "rewritten") L.push(`- Rewritten (${b.wordsChanged} words changed${b.moved ? ", moved" : ""}): ${excerpt(after.blocks[b.after].text)}`);
        if (b.op === "kept" && b.moved) L.push(`- Moved: ${excerpt(after.blocks[b.after].text)}`);
      }
      L.push("");
    }
  }
  L.push("## After publication", "");
  if (!d2 || d2.wordsChanged === 0) L.push("No changes after publishing.", "");
  else
    L.push(
      `${d2.wordsChanged} words changed after publishing (${pct(d2.changeRate)}), in: ${d2.stories.filter((s) => s.op !== "kept").map((s) => s.id).join(", ")}. These are corrections and late additions; see diff.json for each paragraph.`,
      "",
    );
  return L.join("\n");
}

export async function captureIssue(slug) {
  const v = await versions(slug);
  if (!v.published) throw new Error(`${slug}: not published on ${MAIN}`);
  const snaps = {
    draft: snap(slug, v.draft),
    gemini: snap(slug, v.gemini),
    published: snap(slug, v.published),
    final: snap(slug, v.final),
  };
  const dir = join(OUT, slug);
  mkdirSync(dir, { recursive: true });
  for (const [k, s] of Object.entries(snaps)) if (s) writeFileSync(join(dir, `${k}.json`), JSON.stringify(s, null, 2) + "\n");
  const d1 = snaps.draft ? diffIssues(snaps.draft, snaps.published) : null;
  const d2 = diffIssues(snaps.published, snaps.final);
  const split = snaps.draft && snaps.gemini
    ? { pass: diffIssues(snaps.draft, snaps.gemini), james: diffIssues(snaps.gemini, snaps.published) }
    : null;
  const out = { slug, draftToPublished: d1, publishedToFinal: d2 };
  if (split) Object.assign(out, { draftToGemini: split.pass, geminiToPublished: split.james });
  writeFileSync(join(dir, "diff.json"), JSON.stringify(out, null, 2) + "\n");
  writeFileSync(join(dir, "diff.md"), diffMarkdown(slug, snaps, d1, d2, split) + "\n");
  return { slug, number: snaps.published.number, d1, d2, split };
}

export function writeSummary() {
  const notesFile = join(OUT, "notes.json");
  const notes = existsSync(notesFile) ? JSON.parse(readFileSync(notesFile, "utf8")) : {};
  const rows = readdirSync(OUT, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(OUT, e.name, "diff.json")))
    .map((e) => {
      const d = JSON.parse(readFileSync(join(OUT, e.name, "diff.json"), "utf8"));
      const p = JSON.parse(readFileSync(join(OUT, e.name, "published.json"), "utf8"));
      const a = d.draftToPublished;
      return {
        slug: e.name,
        issue: p.number,
        hasDraft: !!a,
        draftWords: a?.wordsBefore ?? null,
        publishedWords: a?.wordsAfter ?? null,
        wordsChanged: a?.wordsChanged ?? null,
        changeRate: a?.changeRate ?? null,
        draftKept: a?.draftKept ?? null,
        publishedNew: a?.publishedNew ?? null,
        paragraphs: a?.counts ?? null,
        storiesCut: a?.storiesCut ?? [],
        storiesAdded: a?.storiesAdded ?? [],
        wordsChangedAfterPublishing: d.publishedToFinal?.wordsChanged ?? 0,
        pass: d.draftToGemini
          ? {
              draftKept: d.draftToGemini.draftKept,
              changeRate: d.draftToGemini.changeRate,
              keptToPublished: d.geminiToPublished.draftKept,
              jamesChangeRate: d.geminiToPublished.changeRate,
            }
          : null,
        process: notes[e.name]?.process ?? null,
        note: notes[e.name]?.note ?? null,
      };
    })
    .sort((x, y) => x.slug.localeCompare(y.slug));
  // Issue 1's header has no "Issue No."; number any gap from its position in the run.
  rows.forEach((r, i) => { if (!Number.isFinite(r.issue)) r.issue = i + 1; });
  writeFileSync(join(OUT, "summary.json"), JSON.stringify(rows, null, 2) + "\n");
  const pct = (r) => (r == null ? "" : `${(r * 100).toFixed(1)}%`);
  const md = [
    "# Edit log: how much James changes each draft",
    "",
    "One row per issue, from `node tools/editlog/capture.mjs --all`, comparing the first committed draft",
    "with the published issue. **Draft kept**: share of the draft's words that survive, in order.",
    "**Published new**: share of the published words that were not in the draft (James's additions and",
    "rewrites). **Edit distance**: words inserted, deleted or substituted, as a share of the draft; it",
    "counts additions too, so it can pass 100% when an issue grows. Paragraphs: kept / rewritten / cut /",
    "added (moved). **Process**: how the issue was made (PROCESS.md); compare issues only within a",
    "label. Read the notes and each issue's diff.md before drawing conclusions.",
    "",
    "| Issue | Date | Process | Draft words | Published words | Draft kept | Published new | Edit distance | Paragraphs | Stories cut | Stories added | After publishing | Note |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...rows.map((r) => {
      const n = r.note ? `[${rows.filter((x) => x.note).indexOf(r) + 1}]` : "";
      return r.hasDraft
        ? `| ${r.issue} | ${r.slug} | ${r.process ?? ""} | ${r.draftWords} | ${r.publishedWords} | ${pct(r.draftKept)} | ${pct(r.publishedNew)} | ${pct(r.changeRate)} | ${r.paragraphs.kept} / ${r.paragraphs.rewritten} / ${r.paragraphs.cut} / ${r.paragraphs.added} (${r.paragraphs.moved}) | ${r.storiesCut.join(", ")} | ${r.storiesAdded.join(", ")} | ${r.wordsChangedAfterPublishing} words | ${n} |`
        : `| ${r.issue} | ${r.slug} | ${r.process ?? ""} | no draft in git | | | | | | | | ${r.wordsChangedAfterPublishing} words | ${n} |`;
    }),
    "",
    ...rows.filter((r) => r.note).map((r, i) => `${i + 1}. ${r.slug}: ${r.note}`),
    "",
    ...(rows.some((r) => r.pass)
      ? [
          "## The Gemini pass (P4)",
          "",
          "Under P4 the draft to published change splits at the Gemini commit. **Pass kept**: share of the",
          "draft's words that survive the pass. **Pass edit distance**: words changed by the pass, as a share",
          "of the draft. **Kept to publish**: share of the pass's words that survive into the published issue.",
          "**James's edit distance**: words he changed after the pass, as a share of the pass.",
          "",
          "| Issue | Date | Pass kept | Pass edit distance | Kept to publish | James's edit distance |",
          "|---|---|---|---|---|---|",
          ...rows
            .filter((r) => r.pass)
            .map((r) => `| ${r.issue} | ${r.slug} | ${pct(r.pass.draftKept)} | ${pct(r.pass.changeRate)} | ${pct(r.pass.keptToPublished)} | ${pct(r.pass.jamesChangeRate)} |`),
          "",
        ]
      : []),
  ].join("\n");
  writeFileSync(join(OUT, "summary.md"), md);
  return rows;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const args = process.argv.slice(2);
  const slugs = args.includes("--all")
    ? null
    : args.filter(isSlug);
  if (slugs && !slugs.length) {
    console.error("usage: node tools/editlog/capture.mjs <YYYY-MM-DD> | --all");
    process.exit(2);
  }
  for (const [name, g] of [["old site", git], ["Inside Beverly", newGit]]) {
    try { g("fetch", "-q", "origin"); } catch { console.warn(`(could not fetch the ${name} repo; using what is local)`); }
  }
  const all = onSites();
  for (const slug of slugs ?? [...all.old, ...all.editions].sort()) {
    const r = await captureIssue(slug);
    const d = r.d1;
    console.log(
      `issue ${Number.isFinite(r.number) ? r.number : "?"} ${slug}: ` +
        (d ? `${(d.draftKept * 100).toFixed(1)}% of the draft kept, ${(d.publishedNew * 100).toFixed(1)}% of the published issue new, ${d.counts.cut} paragraphs cut, ${d.counts.added} added` : "no draft in git") +
        (r.split
          ? `; Gemini pass kept ${(r.split.pass.draftKept * 100).toFixed(1)}% of the draft, and ${(r.split.james.draftKept * 100).toFixed(1)}% of the pass survived to publish`
          : "") +
        `; ${r.d2.wordsChanged} words changed after publishing`,
    );
  }
  writeSummary();
  console.log(`wrote ${OUT}`);
}
