/**
 * Derived numbers: figures the digest calculated rather than heard or read.
 *
 * They can't be traced to a recording, so instead they are declared in a notes file,
 * evals/numbers/derivations/<slug>.json, with the formula that produced them:
 *
 *   { "deficit": [ { "number": "$4.16 million", "formula": "$2,407,096 + $1,750,711" } ] }
 *
 * and checked three ways:
 *   1. the math: the formula comes out to the number, at the precision its wording claims;
 *   2. the inputs: each is a number the reader can see in the story, or carries a source;
 *   3. disclosure (the house rule, James, Nov 24, 2026): obvious math, adding or subtracting
 *      numbers that are in the story, needs no label. Anything else (an input the reader can't
 *      see, a percentage of something, a projection) must say it is the digest's arithmetic.
 */
import { copyNumbers, agree } from "./lib.mjs";

const SCALE = { thousand: 1e3, million: 1e6, billion: 1e9 };

/** Tokenize and evaluate a formula like "$1,628,672 - ($7.1 million - 4.5% * $15,000)". No eval(). */
export function evaluate(formula) {
  const toks = [];
  const re = /\s*(?:(\$?\d{1,3}(?:,\d{3})+(?:\.\d+)?|\$?\d+(?:\.\d+)?)(?:\s*(million|billion|thousand)\b)?(\s*%)?|([-+*/()]))/gy;
  let m;
  let pos = 0;
  while (pos < formula.length) {
    re.lastIndex = pos;
    m = re.exec(formula);
    if (!m || m[0].length === 0) {
      if (/^\s+$/.test(formula.slice(pos))) break;
      throw new Error(`can't read the formula at "${formula.slice(pos, pos + 12)}"`);
    }
    pos = re.lastIndex;
    if (m[4]) toks.push(m[4]);
    else {
      let v = Number(m[1].replace(/[$,]/g, "")) * (m[2] ? SCALE[m[2].toLowerCase()] : 1);
      if (m[3]) v /= 100;
      toks.push(v);
    }
  }
  let i = 0;
  const peek = () => toks[i];
  const take = () => toks[i++];
  function expr() { let v = term(); while (peek() === "+" || peek() === "-") v = take() === "+" ? v + term() : v - term(); return v; }
  function term() { let v = unary(); while (peek() === "*" || peek() === "/") v = take() === "*" ? v * unary() : v / unary(); return v; }
  function unary() { if (peek() === "-") { take(); return -unary(); } return atom(); }
  function atom() {
    const t = take();
    if (t === "(") { const v = expr(); if (take() !== ")") throw new Error("missing )"); return v; }
    if (typeof t !== "number") throw new Error(`unexpected ${t ?? "end"}`);
    return t;
  }
  const v = expr();
  if (i !== toks.length) throw new Error(`unexpected ${toks[i]}`);
  return v;
}

/** The numbers a formula uses, as written. */
export function formulaInputs(formula) {
  return [...formula.matchAll(/\$?\d{1,3}(?:,\d{3})+(?:\.\d+)?(?:\s*(?:million|billion|thousand)\b)?%?|\$?\d+(?:\.\d+)?(?:\s*(?:million|billion|thousand)\b)?%?/g)].map((m) => m[0].trim());
}

/**
 * What precision the copy claims for a number, from the words in front of it:
 *   as written: correct to its last written digit ("$1.63 million" means 1.625 to 1.635 million)
 *   hedged ("about", "roughly", "nearly", ...): twice that slack, a full unit of the last written
 *     digit either way. "About $4.16 million" is 4.15 to 4.17 million; "about $700,000" is 600,000
 *     to 800,000. The writer sets the precision by how many digits they write. (A flat 5% was tried
 *     first; planted errors showed it let "about $4.36 million" pass for 4,157,807.)
 *   bound ("more than", "under", ...): a one-sided limit
 */
export function claimedPrecision(text, raw) {
  const i = text.indexOf(raw);
  const before = i >= 0 ? text.slice(Math.max(0, i - 24), i).toLowerCase() : "";
  if (/\b(well under|under|less than|below|fewer than)\s+$/.test(before)) return { mode: "at most" };
  if (/\b(more than|over|at least|above|upwards of)\s+$/.test(before)) return { mode: "at least" };
  if (/\b(about|roughly|nearly|almost|around|approximately|some|close to|just over|just under)\s+$/.test(before)) return { mode: "about" };
  return { mode: "as written" };
}

export function mathHolds(value, result, precision, sig) {
  if (!Number.isFinite(result)) return false;
  if (precision.mode === "at most") return result <= value;
  if (precision.mode === "at least") return result >= value;
  const unit = 10 ** (Math.floor(Math.log10(Math.abs(value))) - sig + 1);
  const slack = precision.mode === "about" ? unit : unit / 2;
  return Math.abs(result - value) <= slack + 1e-9;
}

export const DISCLOSURE = /\b(?:the\s+)?digest(?:'s|’s)?\s+(?:own\s+)?(?:arithmetic|calculation|math|estimate)|\bby\s+the\s+digest\b|\bthe\s+digest\s+(?:calculated|estimated|added|subtracted|computed)\b/i;

/**
 * Check one note against its story. Returns {status, ...} where status is one of:
 *   "math checks"              formula right, and either obvious or disclosed
 *   "math checks, undisclosed" right, but not obvious and the paragraph doesn't say it's the digest's
 *   "math wrong"               the formula doesn't come out to the number as written
 *   "math not recorded"        a method but no formula (inputs unknown)
 *   "stale note"               the number is no longer in the story
 * A number written in words ("about a third") needs "value" (and optionally "sig") in its note.
 */
export function checkNote(note, story) {
  const paras = story.blocks.map((b, i) => ({ i, text: b.text })).filter((p) => p.text.includes(note.number));
  if (!paras.length) return { status: "stale note" };
  const para = (note.paragraph ? paras.find((p) => p.text.includes(note.paragraph)) : null) ?? paras[0];
  // A number in words ("about a third") can't be read from the copy; its note gives the value.
  const target = copyNumbers(para.text).find((n) => n.raw === note.number) ?? copyNumbers(note.number)[0]
    ?? (Number.isFinite(note.value) ? { value: note.value, sig: note.sig ?? 1 } : null);
  if (!target) return { status: "math not recorded", paragraph: para.i, method: "number in words: give its value in the note" };
  const storyText = [story.headline, story.dek, ...story.blocks.map((b) => b.text)].filter(Boolean).join(" ");
  const visible = copyNumbers(storyText).filter((n) => n.value != null);
  const disclosed = DISCLOSURE.test(para.text) || (note.disclosedIn ? storyText.includes(note.disclosedIn) : false);
  if (!note.formula) {
    return { status: disclosed ? "math not recorded" : "math not recorded, undisclosed", paragraph: para.i, method: note.method ?? null };
  }
  let result;
  try { result = evaluate(note.formula); } catch (e) { return { status: "math wrong", paragraph: para.i, error: String(e.message) }; }
  const precision = claimedPrecision(para.text, note.number);
  const holds = mathHolds(target.value, result, precision, target.sig);
  const inputs = formulaInputs(note.formula).map((raw) => {
    const n = copyNumbers(raw)[0] ?? { value: Number(raw.replace(/[$,%]/g, "")), sig: 2 };
    const inStory = visible.some((v) => agree(n, v) === "exact" || agree(n, v) === "rounded");
    return { raw, inStory, source: note.inputs?.[raw] ?? null };
  });
  // Obvious (no label needed): adding or subtracting at most three numbers the story shows.
  const obvious = /^[^*/%]*$/.test(note.formula) && inputs.length <= 3 && inputs.every((x) => x.inStory);
  const unsourced = inputs.filter((x) => !x.inStory && !x.source).map((x) => x.raw);
  const base = { paragraph: para.i, result, precision: precision.mode, obvious, disclosed, unsourced };
  if (!holds) return { status: "math wrong", ...base };
  if (!obvious && !disclosed) return { status: "math checks, undisclosed", ...base };
  return { status: "math checks", ...base };
}
