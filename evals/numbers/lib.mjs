/**
 * Number faithfulness, the pure part. Every number in the published copy should be something
 * that was said near the moment of the recording its paragraph links to. This finds the numbers,
 * reads the transcript around each link, and reports whether each number turns up there.
 *
 * It is a screen, not a verdict. A number can be right and still not be found: the captions
 * misheard it, the speaker said "about one point six", or it came from a document the paragraph
 * also cites. A number can also be found by coincidence. So the output is a list for a person to
 * check, plus a rate to watch over time, never an automatic "wrong".
 */

// ---- finding numbers in copy -----------------------------------------------------------------

const MONTHS = "Jan|January|Feb|February|Mar|March|Apr|April|May|Jun|June|Jul|July|Aug|August|Sep|Sept|September|Oct|October|Nov|November|Dec|December";
const BEFORE_SKIP = new RegExp(
  `(?:\\b(?:FY|Route|Rte|Ward|Chapter|Ch\\.|Section|Sec\\.|Article|Precinct|Question|No\\.|p\\.|pp\\.|page|pages|Issue|issue|H\\.|S\\.|Bill|bill|${MONTHS})|[§#])\\s*$`,
);
const STREET = /^\s+(?:[A-Z][A-Za-z']+\s+){1,3}(?:St|Street|Ave|Avenue|Rd|Road|Ln|Lane|Dr|Drive|Way|Blvd|Pl|Place|Ct|Court|Ter|Terrace|Pkwy|Park|Sq|Square)\b/;
const AFTER_SKIP = /^(?:st|nd|rd|th)\b|^\s*(?:a\.?m\.?|p\.?m\.?)(?![a-z])|^:\d\d/i;

const SCALE = { thousand: 1e3, million: 1e6, billion: 1e9 };
const NUM = /(\$)?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?:\s*(million|billion|thousand)\b)?(\s*(?:%|percent\b))?/gi;

/** Significant digits as written: "1.63" -> 3, "1,628,672" -> 7, "500" -> 1, "7.1" -> 2. */
export function sigDigits(digits) {
  const d = digits.replace(/,/g, "");
  if (d.includes(".")) return d.replace(".", "").replace(/^0+/, "").length || 1;
  return d.replace(/^0+/, "").replace(/0+$/, "").length || 1;
}

/**
 * Numbers in a piece of copy: [{raw, value, kind, sig}], kind is money | percent | count.
 * Skips years, fiscal years, dates, street addresses, page and section numbers, times, ordinals.
 * Votes ("7-0") come out as two counts, which is what the transcript can confirm.
 */
export function copyNumbers(text) {
  const out = [];
  // Vote tallies ("passed 5-4") are rarely said as numbers; they are checked against the roll
  // call, not the captions, so they come out as their own kind and are not scored here.
  const votes = [...text.matchAll(/(?<![#§\d.,-])\b(\d{1,2})-(\d{1,2})\b(?![\d-])/g)].filter((m) => +m[1] <= 30 && +m[2] <= 30);
  const inVote = (i) => votes.some((v) => i >= v.index && i < v.index + v[0].length);
  for (const v of votes) out.push({ raw: v[0], value: null, kind: "vote", sig: null, at: v.index });
  for (const m of text.matchAll(NUM)) {
    if (inVote(m.index)) continue;
    const [raw, dollar, digits, scale, pct] = m;
    const before = text.slice(Math.max(0, m.index - 14), m.index);
    const after = text.slice(m.index + raw.length);
    if (BEFORE_SKIP.test(before)) continue;
    if (/[A-Za-z]$/.test(before) && !dollar) continue; // part of a code, e.g. H3713, OSRD13
    if (!scale && !pct && AFTER_SKIP.test(after)) continue;
    if (!dollar && !scale && !pct && STREET.test(after)) continue;
    const plain = digits.replace(/,/g, "");
    if (!dollar && !scale && !pct && /^\d{4}$/.test(plain) && +plain >= 1600 && +plain <= 2100) continue; // a year
    if (/(?:[#§]|No\.\s*)\d+-$/.test(before)) continue; // second half of a case number, #13-25
    let value = Number(plain) * (scale ? SCALE[scale.toLowerCase()] : 1);
    // Small whole numbers ("10 conditions", "two of six") turn up all through a long meeting, so
    // a match proves little either way; they are counted but not scored.
    const kind = pct ? "percent" : dollar || scale ? "money" : Number.isInteger(value) && value <= 20 ? "small count" : "count";
    out.push({ raw: raw.trim(), value, kind, sig: sigDigits(digits), at: m.index });
  }
  return out.sort((a, b) => a.at - b.at).map(({ at, ...n }) => n);
}

/** Kinds this check scores. Votes and small counts are listed, not scored. */
export const SCORED = new Set(["money", "percent", "count"]);

// ---- reading the transcript ------------------------------------------------------------------

/** Vault transcript markdown to [{s, text}] from lines like **[00:01:05](https://...&t=65s)** words */
export function transcriptBlocks(md) {
  const out = [];
  for (const m of md.matchAll(/^\*\*\[[0-9:]+\]\([^)]*?[?&]t=(\d+)s\)\*\*\s*(.*)$/gm)) out.push({ s: Number(m[1]), text: m[2] });
  return out;
}

const WORDS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100, nothing: 0,
};

/** Numbers as the captions write them: digits with optional scale, plus small number words. */
export function spokenNumbers(text) {
  const out = [];
  for (const m of text.matchAll(NUM)) {
    const [, , digits, scale] = m;
    out.push({ value: Number(digits.replace(/,/g, "")) * (scale ? SCALE[scale.toLowerCase()] : 1), sig: sigDigits(digits), scaled: !!scale });
  }
  for (const m of text.toLowerCase().matchAll(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|hundred|nothing)\b(?:\s+(thousand|million|billion))?/g)) {
    out.push({ value: WORDS[m[1]] * (m[2] ? SCALE[m[2]] : 1), sig: 2, scaled: !!m[2], word: true });
  }
  // "half a million"
  for (const _ of text.toLowerCase().matchAll(/half a million/g)) out.push({ value: 5e5, sig: 1, scaled: true, word: true });
  return out;
}

// ---- matching --------------------------------------------------------------------------------

const roundSig = (x, p) => (x === 0 ? 0 : Number(x.toPrecision(Math.max(1, p))));
// Speakers cut digits as often as they round: "62,000" for $62,621, "1.6" for $1.63 million.
const truncSig = (x, p) => {
  if (x === 0) return 0;
  const f = 10 ** (Math.floor(Math.log10(Math.abs(x))) - p + 1);
  return Math.sign(x) * Number((Math.floor(Math.abs(x) / f + 1e-9) * f).toPrecision(15));
};
const sameAt = (a, b, p) => roundSig(a, p) === roundSig(b, p) || truncSig(a, p) === truncSig(b, p);

/**
 * How a copy number and a spoken number agree: "exact", "rounded" (equal at the precision of the
 * less precise one, rounded or cut, at least 2 significant digits), "unit dropped" (the speaker left off "million"
 * or "thousand", as in "down to 1.6"), or null.
 */
export function agree(c, t) {
  if (c.value == null || t.value == null) return null;
  if (c.value === t.value) return "exact";
  const small = Math.abs(c.value) <= 20 && Number.isInteger(c.value);
  if (small) return null; // small counts must match exactly
  const p = Math.min(c.sig, t.sig);
  if (p >= 2 && sameAt(c.value, t.value, p)) return "rounded";
  if (!t.scaled && c.kind === "money") {
    for (const k of [1e3, 1e6, 1e9]) {
      const tv = t.value * k;
      if (tv === c.value || (p >= 2 && sameAt(c.value, tv, p))) return "unit dropped";
    }
  }
  return null;
}

// Seconds around a linked moment. Calibrated Nov 24, 2026 on issues 3 to 11: of 88 numbers found
// anywhere in their linked recording, 71 sat inside this window; widening it to -180/+600 added 6
// and lets in more coincidences.
export const WINDOW = { before: 60, after: 300 };

/**
 * Check one paragraph. `windows` is [{blocks, s}] per linked moment that has a transcript
 * (blocks = that recording's transcript, s = second in it). Returns one result per number.
 */
export function checkParagraph(text, windows, { documents = 0, window = WINDOW } = {}) {
  const nums = copyNumbers(text);
  return nums.map((c) => {
    if (!SCORED.has(c.kind)) return { ...c, status: `not scored (${c.kind})` };
    if (!windows.length) return { ...c, status: "no transcript" };
    let best = null;
    let elsewhere = null;
    for (const w of windows) {
      for (const b of w.blocks) {
        const inWin = b.s >= w.s - window.before && b.s <= w.s + window.after;
        for (const t of spokenNumbers(b.text)) {
          const how = agree(c, t);
          if (!how) continue;
          if (inWin) {
            const off = b.s - w.s;
            const rank = how === "exact" ? 0 : how === "rounded" ? 1 : 2;
            if (!best || rank < best.rank || (rank === best.rank && Math.abs(off) < Math.abs(best.offset))) best = { how, offset: off, rank };
          } else if (!elsewhere) elsewhere = { how, at: b.s };
        }
      }
    }
    if (best) return { ...c, status: "found", how: best.how, offset: best.offset };
    if (elsewhere) return { ...c, status: "elsewhere", how: elsewhere.how, at: elsewhere.at };
    return { ...c, status: documents ? "not found, paragraph cites a document" : "not found" };
  });
}

/** Numbers in a story's headline and summary line that the story's own body never states. */
export function summaryConsistency(story) {
  const body = story.blocks.map((b) => b.text).join(" ");
  const bodyNums = copyNumbers(body).map((n) => ({ ...n, scaled: n.kind === "money" && n.value >= 1e3 }));
  const out = [];
  for (const [field, text] of [["headline", story.headline], ["summary line", story.dek]]) {
    if (!text) continue;
    for (const c of copyNumbers(text)) {
      const hit = c.kind === "vote" ? body.includes(c.raw) : bodyNums.some((t) => t.kind !== "vote" && agree(c, t));
      out.push({ field, raw: c.raw, value: c.value, status: hit ? "in body" : "not in body" });
    }
  }
  return out;
}
