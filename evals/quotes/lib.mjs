/**
 * Quote-context check, the pure part: find the paragraphs that say what a person said or thinks,
 * build the two model requests for each, and read the answers. No network or files here; run.mjs
 * makes the calls.
 *
 * Why (James, Dec 6, 2026): a literal quote can still mislead. Issue 13's draft said the
 * superintendent "opposes" the phone bill and would rather ban social media under 16; both were his
 * words, but his argument was that schools would enforce the rule with no new money, and the
 * under-16 idea was an aside he hedged. The number check and the faithfulness judge both pass a
 * paragraph like that, because every word of it is in the recording.
 *
 * So each statement gets two reads:
 *   1. blind: a model sees only the captions around the link and says what the speaker argued;
 *   2. compare: a second call sees the paragraph, the blind read and the captions, and says whether
 *      a reader would come away with the speaker's actual position.
 * The blind read comes first so it can't be anchored on the digest's framing.
 */
import { createHash } from "node:crypto";

// Wider than the judge's (30 s before, 150 s after): a speaker's position can sit a minute or two
// away from the line quoted. Issue 13's superintendent began at 1074 s, was linked at 1116 s and
// finished at about 1272 s.
export const WINDOW = { before: 90, after: 240 };
export const MAX_LINKS = 2;

// Words that report speech or stance. A paragraph with a recording link and one of these, or a
// quotation, is a statement to check.
const SPEECH = /\b(?:said|says|say|told|tells|asked|asks|argued|argues|called|calls|wants?|wanted|would rather|prefers?|oppos\w*|support(?:s|ed|ing)?|objects?|objected|objecting|warned|warns|urged|urges|agreed|agrees|disagreed|disagrees|stressed|noted|notes|pointed (?:out|to)|concerns?|concerned|criticiz\w*|praised|questioned|proposed|proposes|suggested|suggests|recommended|insisted|promised|acknowledged|admitted|conceded|predicted|believes?|believed|thinks|thought|explained|described|cited|credited|blamed|defended)\b/i;
const QUOTED = /[“"][^”"]{3,}[”"]/;

export function isStatement(text) {
  return QUOTED.test(text) || SPEECH.test(text);
}

/**
 * Statements in an extracted issue (tools/editlog/lib.mjs extractIssue):
 *   checks: paragraphs with a recording link, to run through the model;
 *   byHand: paragraphs that quote someone but link no recording (a letter, an article): the model
 *           can't read those sources, so they are listed for Claude to open and check by hand.
 */
export function statementsFromIssue(slug, snap) {
  const checks = [];
  const byHand = [];
  for (const story of snap.stories) {
    story.blocks.forEach((b, p) => {
      if (b.kind === "caption" || !isStatement(b.text)) return;
      const id = `${slug}:${story.id}:${p + 1}`;
      const links = [];
      for (const m of b.moments) {
        const video = snap.videos[m.src];
        if (video && Number.isFinite(m.s) && !links.some((l) => l.video === video && Math.abs(l.s - m.s) < 60)) links.push({ video, s: m.s });
      }
      if (links.length) checks.push({ id, slug, story: story.id, headline: story.headline, paragraph: p, text: b.text, links: links.slice(0, MAX_LINKS) });
      else if (QUOTED.test(b.text)) byHand.push({ id, story: story.id, text: b.text, documents: b.documents ?? 0 });
    });
  }
  return { checks, byHand };
}

/** Caption lines inside the window around one link. blocks: [{s, text}] from the vault transcript. */
export function excerpt(blocks, s, window = WINDOW) {
  return blocks.filter((b) => b.s >= s - window.before && b.s <= s + window.after);
}

const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

function excerptLines(excerpts, links) {
  const lines = [];
  excerpts.forEach((blocks, i) => {
    const l = links[i];
    lines.push(`${excerpts.length > 1 ? `Excerpt ${i + 1} of ${excerpts.length}` : "Excerpt"}, ${l.meeting ?? "meeting"}; linked moment at ${l.s} s (${clock(l.s)}):`);
    if (!blocks.length) lines.push("(empty)");
    for (const b of blocks) lines.push(`[${b.s}] (${clock(b.s)}) ${b.text}`);
    lines.push("");
  });
  return lines;
}

/** The blind reader's turn: captions only. No headline, no paragraph, no names from the digest. */
export function blindContent(statement, excerpts) {
  return excerptLines(excerpts, statement.links).join("\n");
}

/** The comparison turn: the paragraph, the blind read, and the captions. */
export function compareContent(statement, blind, excerpts) {
  return [
    `Story headline: ${statement.headline}`,
    "",
    "Paragraph under review:",
    statement.text,
    "",
    "Blind read of the recording (written without seeing the paragraph):",
    JSON.stringify(blind, null, 2),
    "",
    ...excerptLines(excerpts, statement.links),
  ].join("\n");
}

export const STANCES = [
  "supports", "opposes", "supports with conditions", "opposes parts",
  "raises concerns without taking a side", "explains or reports, no stance", "asks questions", "unclear",
];

export const BLIND_SCHEMA = {
  type: "object",
  properties: {
    speaker: { type: "string" },
    main_point: { type: "string" },
    stance: { type: "string", enum: STANCES },
    reasons: { type: "array", items: { type: "string" } },
    caveats: { type: "array", items: { type: "string" } },
    asides: { type: "array", items: { type: "string" } },
    evidence_seconds: { type: "array", items: { type: "integer" } },
  },
  required: ["speaker", "main_point", "stance", "reasons", "caveats", "asides", "evidence_seconds"],
  additionalProperties: false,
};

export const VERDICTS = ["fair", "reword", "ask James"];

export const COMPARE_SCHEMA = {
  type: "object",
  properties: {
    carries_main_point: { type: "string", enum: ["yes", "partly", "no"] },
    stance_fit: { type: "string", enum: ["fits", "overstates", "understates", "different"] },
    framing_words: { type: "array", items: { type: "string" } },
    dropped_caveat: { type: "boolean" },
    aside_as_position: { type: "boolean" },
    quote_accurate: { type: "string", enum: ["exact", "close", "altered", "not found", "no quote"] },
    verdict: { type: "string", enum: VERDICTS },
    suggestion: { type: "string" },
    reason: { type: "string" },
  },
  required: ["carries_main_point", "stance_fit", "framing_words", "dropped_caveat", "aside_as_position", "quote_accurate", "verdict", "suggestion", "reason"],
  additionalProperties: false,
};

/** Check a model answer against its schema's required fields and enums. Throws on anything off. */
export function parseAnswer(text, schema) {
  const o = typeof text === "string" ? JSON.parse(text) : text;
  for (const k of schema.required) {
    const spec = schema.properties[k];
    const v = o[k];
    if (v === undefined) throw new Error(`missing ${k}`);
    if (spec.enum && !spec.enum.includes(v)) throw new Error(`${k} not in the set: ${v}`);
    if (spec.type === "boolean" && typeof v !== "boolean") throw new Error(`${k} must be true or false`);
    if (spec.type === "string" && typeof v !== "string") throw new Error(`${k} must be a string`);
    if (spec.type === "array" && !Array.isArray(v)) throw new Error(`${k} must be a list`);
  }
  return o;
}

/**
 * Where a checked statement goes, like the number check's lists:
 *   James: "ask James", or a quotation the captions don't bear out (altered, not found);
 *   Claude: "reword" (Claude checks the suggestion against the recording, then fixes the copy);
 *   fair: nothing to do.
 * A "fair" verdict with a red flag beside it (the main point missed or buried, the stance overstated, a
 * dropped caveat or an aside presented as the position) goes to Claude: the fields disagree, so a
 * person reads it.
 */
export function triage(c) {
  if (c.verdict === "ask James" || c.quote_accurate === "altered" || c.quote_accurate === "not found") return "James";
  if (c.verdict === "reword") return "Claude";
  const flagged = c.carries_main_point !== "yes" || c.stance_fit !== "fits" || c.dropped_caveat || c.aside_as_position;
  return flagged ? "Claude" : "fair";
}

export const promptVersion = (name, text) => ({ name, sha256: createHash("sha256").update(text).digest("hex").slice(0, 12) });
