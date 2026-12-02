/**
 * Triage: turn the number check's results into three short lists, by who has to act.
 *
 *   needs James   crisp, high-stakes problems. Capped by a weekly budget (5, James, Nov 24, 2026):
 *                 if an issue has more, the check needs tuning before it asks for more of his time.
 *                   - declared math that is wrong, or not obvious and not disclosed
 *                   - a number in a headline, summary line or the top summary that the story's
 *                     body never states (and that isn't declared math)
 *                   - a hedged number ("about ...") in a headline
 *                   - a number inside a quotation that isn't in the recording near its link
 *   Claude to fix  bookkeeping Claude does while applying edits: a number with no source in its
 *                 paragraph and no derivation note, a note that no longer matches the copy, math
 *                 with a method but no formula.
 *   FYI            leads that need no action unless something looks off: heard elsewhere in the
 *                 recording, matched only with the unit unsaid, or in a paragraph citing a document.
 */
import { copyNumbers, summaryConsistency, agree } from "./lib.mjs";
import { checkNote, claimedPrecision } from "./derive.mjs";

export const WEEKLY_BUDGET = 5;

/** Spans of text inside quotation marks (curly or straight). */
export function quotedSpans(text) {
  return [...text.matchAll(/“([^”]*)”|"([^"]*)"/g)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
}

/**
 * snap: an extracted issue. traced: per-number results [{story, paragraph, raw, status, how}] from
 * the recording check. notes: {storyId: [note]} from derivations/<slug>.json.
 */
export function triage(snap, traced, notes = {}) {
  const needsJames = [];
  const claudeToFix = [];
  const fyi = [];
  const derived = [];
  const noted = new Set(); // story|number

  for (const story of snap.stories) {
    for (const note of notes[story.id] ?? []) {
      const r = checkNote(note, story);
      noted.add(`${story.id}|${note.number}`);
      derived.push({ story: story.id, number: note.number, ...r });
      const where = { story: story.id, number: note.number, paragraph: r.paragraph ?? null };
      if (r.status === "math wrong") needsJames.push({ ...where, why: `declared math does not come out to ${note.number}${r.result != null ? ` (formula gives ${Math.round(r.result).toLocaleString("en-US")})` : ""}${r.error ? `: ${r.error}` : ""}` });
      else if (r.status === "math checks, undisclosed") needsJames.push({ ...where, why: "the digest's own arithmetic, not obvious from the story, and the paragraph doesn't say so" });
      else if (r.status === "math not recorded, undisclosed") needsJames.push({ ...where, why: "the digest's own estimate, not disclosed, and its inputs aren't recorded" });
      else if (r.status === "math not recorded") claudeToFix.push({ ...where, why: "record the formula and inputs for this estimate" });
      else if (r.status === "stale note") claudeToFix.push({ ...where, why: "derivation note no longer matches the copy" });
    }

    // Headline, summary line: numbers the body never states, unless declared; hedged numbers.
    for (const s of summaryConsistency(story)) {
      if (s.status === "not in body" && !noted.has(`${story.id}|${s.raw}`)) needsJames.push({ story: story.id, number: s.raw, why: `in the ${s.field} but not in the story's body` });
    }
    // A hedged number in a headline can carry an argument without support. In summary lines the
    // first run (Nov 24, 2026) found these were all a speaker's own rounded estimate, correctly
    // attributed ("Waring's engineer put restoration at about $3.5 million"), so they are FYI.
    for (const [field, text, list] of [["headline", story.headline, needsJames], ["summary line", story.dek, fyi]]) {
      if (!text) continue;
      for (const n of copyNumbers(text)) {
        if (n.kind === "vote" || n.kind === "small count") continue;
        if (claimedPrecision(text, n.raw).mode === "about") list.push({ story: story.id, number: n.raw, why: `hedged number in the ${field}` });
      }
    }
  }

  // The top summary: every number in it should be stated in some story.
  if (snap.lede) {
    const all = snap.stories.map((s) => ({ headline: null, dek: null, blocks: s.blocks }));
    const body = { headline: snap.lede, dek: null, blocks: all.flatMap((s) => s.blocks) };
    for (const s of summaryConsistency(body)) if (s.status === "not in body") needsJames.push({ story: "top summary", number: s.raw, why: "in the top summary but not in any story" });
  }

  // A restatement: the same number appears elsewhere in the story in a paragraph that links to a
  // recording or a document, or is declared math. Repeating a sourced figure needs no new source.
  const sourcedElsewhere = (story, paragraph, raw) => {
    const n = copyNumbers(raw)[0];
    if (!n) return false;
    return story.blocks.some((b, i) => i !== paragraph && (b.moments.length || b.documents) && copyNumbers(b.text).some((m) => m.value != null && (agree(n, m) === "exact" || agree(n, m) === "rounded")))
      || (notes[story.id] ?? []).some((note) => { const d = copyNumbers(note.number)[0]; return d && (agree(n, d) === "exact" || agree(n, d) === "rounded"); });
  };

  // The recording check, minus numbers declared as derived.
  for (const r of traced) {
    if (noted.has(`${r.story}|${r.raw}`)) continue;
    const story = snap.stories.find((s) => s.id === r.story);
    const block = story?.blocks[r.paragraph];
    if ((r.status === "not found" || r.status === "unlinked, no document") && story && sourcedElsewhere(story, r.paragraph, r.raw)) continue;
    const where = { story: r.story, number: r.raw, paragraph: r.paragraph };
    const idx = block ? block.text.indexOf(r.raw) : -1;
    const quoted = block && quotedSpans(block.text).some((q) => idx >= q.start && idx < q.end);
    if (quoted && (r.status === "not found" || r.status === "elsewhere" || r.status.startsWith("not found"))) {
      needsJames.push({ ...where, why: "inside a quotation, but not in the recording near its link" });
    } else if (r.status === "not found") {
      claudeToFix.push({ ...where, why: "no source found: add a derivation note, or cite the document it came from" });
    } else if (r.status === "unlinked, no document") {
      claudeToFix.push({ ...where, why: "paragraph has no recording link and no document: cite a source or add a derivation note" });
    } else if (r.status === "elsewhere" || r.status.startsWith("not found, paragraph cites") || (r.status === "found" && r.how === "unit dropped")) {
      fyi.push({ ...where, why: r.status === "found" ? "matched only with the unit unsaid" : r.status === "elsewhere" ? `heard elsewhere in the recording${r.at != null ? ` (${r.at}s)` : ""}` : "not in the recording; paragraph cites a document" });
    }
  }
  return { needsJames, claudeToFix, fyi, derived, overBudget: needsJames.length > WEEKLY_BUDGET };
}
