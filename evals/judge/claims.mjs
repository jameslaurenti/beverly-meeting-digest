/**
 * Claims for the faithfulness judge: sentences in the published copy that link to a recording and
 * that the number check can't cover, because they carry no money figure, percentage or count.
 * "The Council voted 8-0 for the pause", "Frost said the first draft was intentionally broad",
 * "The board continued the hearing to December 15".
 *
 * Left out on purpose:
 *   - sentences with a scored number (the deterministic number check covers those);
 *   - sentences sourced to an article or document ("(Salem News)", "(p. 11)"): the recording
 *     can't confirm them, so a judge reading the transcript would only say "can't tell";
 *   - short lead-in labels ("The house."), questions used as subheads, and photo captions.
 */
import { copyNumbers, SCORED } from "../numbers/lib.mjs";

const ABBREV = /\b(?:St|Ave|Rd|Dr|Mr|Mrs|Ms|Dr|No|p|pp|Nov|Dec|Jan|Feb|Mar|Apr|Aug|Sept?|Oct|U\.S|vs|etc|Inc|Jr|Sr|Gov|Rep|Sen|Coun|approx)\.$/;

/** Split a paragraph into sentences without breaking at "St." or "Nov." */
export function splitSentences(text) {
  const out = [];
  let start = 0;
  const re = /([.!?][”"')]*)\s+(?=[“"(]?[A-Z0-9])/g;
  let m;
  while ((m = re.exec(text))) {
    const end = m.index + m[1].length;
    const candidate = text.slice(start, end);
    if (ABBREV.test(candidate.slice(-8).trim()) || /\b[A-Z]\.$/.test(candidate)) continue; // "St." "J."
    out.push(candidate.trim());
    start = re.lastIndex;
  }
  const tail = text.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

const CITES_DOC = /\((?:[^)]*\b(?:News|Beat|Globe|Tribune|Item|Herald|Patch|report|agenda|packet|minutes|memo|letter|forecast|budget|presentation|pp?\.\s*\d+|page)\b[^)]*)\)/i; // \d+: "(p. 38)" slipped through as \d until round 2

export function claimsFromIssue(slug, snap) {
  const out = [];
  for (const story of snap.stories) {
    story.blocks.forEach((b, p) => {
      if (!b.moments.length || b.kind === "caption") return;
      splitSentences(b.text).forEach((sentence, k) => {
        const words = sentence.split(/\s+/).length;
        if (words < 6) return; // lead-in labels
        if (k === 0 && words < 8 && !/[,;]/.test(sentence)) return; // a paragraph's bold lead-in ("How police say they use it.")
        if (/\?[”"']?$/.test(sentence)) return; // questions used as subheads
        if (/^Photos? by\b/i.test(sentence)) return;
        if (CITES_DOC.test(sentence)) return;
        if (copyNumbers(sentence).some((n) => SCORED.has(n.kind))) return;
        out.push({
          id: `${slug}:${story.id}:${p + 1}.${k + 1}`,
          slug,
          story: story.id,
          headline: story.headline,
          paragraph: p,
          sentence,
          paragraphText: b.text,
          moments: b.moments,
        });
      });
    });
  }
  return out;
}

/** Deterministic shuffle (mulberry32), so the sample is the same every time it's rebuilt. */
export function seededShuffle(xs, seed) {
  let a = seed >>> 0;
  const rand = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
