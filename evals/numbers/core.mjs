/**
 * The number check's shared machinery: load transcripts, map pills to transcript windows, and check
 * one extracted issue (recording trace, declared math, triage). Used by run.mjs and seed.mjs.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { transcriptBlocks, checkParagraph, copyNumbers, SCORED } from "./lib.mjs";
import { triage } from "./triage.mjs";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const VAULT = process.env.BEVERLY_VAULT || join(process.env.USERPROFILE || process.env.HOME || ".", "Documents", "my_google_drive_vault", "beverly_vault");
const ALIASES = JSON.parse(readFileSync(join(ROOT, "evals", "video_aliases.json"), "utf8"));

export function loadTranscripts() {
  const dir = join(VAULT, "transcripts");
  const byVideo = new Map();
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".md"))) {
    const md = readFileSync(join(dir, f), "utf8");
    const id = (md.match(/^source_video_id:\s*"?([A-Za-z0-9_-]{11})"?/m) || [])[1];
    if (!id) continue;
    const blocks = transcriptBlocks(md);
    if (blocks.length) byVideo.set(id, { file: f, blocks });
  }
  return byVideo;
}

export function windowsFor(block, videos, transcripts) {
  const out = [];
  for (const m of block.moments) {
    let vid = videos[m.src];
    let s = m.s;
    if (vid && ALIASES[vid]) { s += ALIASES[vid].offset; vid = ALIASES[vid].transcript_video; }
    const t = vid && transcripts.get(vid);
    if (t && Number.isFinite(s)) out.push({ blocks: t.blocks, s });
  }
  return out;
}

export const loadNotes = (slug) => {
  const f = join(ROOT, "evals", "numbers", "derivations", `${slug}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
};

export function checkVersion(snap, transcripts, notes = {}) {
  const counts = { numbers: 0, votes: 0, smallCounts: 0, derived: 0, notLinked: 0, noTranscript: 0, checked: 0, exact: 0, rounded: 0, unitDropped: 0, elsewhere: 0, notFound: 0, notFoundCitesDoc: 0 };
  const traced = [];
  for (const story of snap.stories) {
    const declared = new Set((notes[story.id] ?? []).map((n) => n.number));
    story.blocks.forEach((b, i) => {
      const all = copyNumbers(b.text);
      if (!all.length) return;
      counts.votes += all.filter((n) => n.kind === "vote").length;
      counts.smallCounts += all.filter((n) => n.kind === "small count").length;
      const nums = all.filter((n) => SCORED.has(n.kind));
      const derivedHere = nums.filter((n) => declared.has(n.raw)).length;
      counts.derived += derivedHere;
      counts.numbers += nums.length;
      if (!nums.length) return;
      if (!b.moments.length) {
        counts.notLinked += nums.length - derivedHere;
        if (!b.documents) for (const n of nums) traced.push({ story: story.id, paragraph: i, raw: n.raw, status: "unlinked, no document" });
        return;
      }
      for (const r of checkParagraph(b.text, windowsFor(b, snap.videos || {}, transcripts), { documents: b.documents })) {
        if (r.status.startsWith("not scored")) continue;
        traced.push({ story: story.id, paragraph: i, raw: r.raw, status: r.status, how: r.how ?? null, at: r.at ?? null });
        if (declared.has(r.raw)) continue; // declared math is checked by its note, not the recording
        if (r.status === "no transcript") { counts.noTranscript++; continue; }
        counts.checked++;
        if (r.status === "found") counts[r.how === "exact" ? "exact" : r.how === "rounded" ? "rounded" : "unitDropped"]++;
        else if (r.status === "elsewhere") counts.elsewhere++;
        else if (r.status === "not found") counts.notFound++;
        else counts.notFoundCitesDoc++;
      }
    });
  }
  const found = counts.exact + counts.rounded + counts.unitDropped;
  return {
    counts,
    traced: counts.checked ? Number((found / counts.checked).toFixed(3)) : null,
    tracedStrict: counts.checked ? Number(((counts.exact + counts.rounded) / counts.checked).toFixed(3)) : null,
    triage: triage(snap, traced, notes),
    perNumber: traced, // every number's trace result, for seed.mjs
  };
}

