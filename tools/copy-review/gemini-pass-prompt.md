# The Gemini plain-language pass (P4 trial, from issue 13)

James decided on Nov 30, 2026 to trial a Gemini pass as a standard step, after issue 12's round 7
(see `editlog/PROCESS.md`, label P4). Gemini's wording read plainer and less machine-written to him,
but its one pass on issue 12 needed about 25 fixes, three of them factual. The prompt below is written
against those breaks. The check after it is what makes the pass safe; never skip it.

## When it runs

1. Claude drafts the issue and commits it untouched (`Issue N draft: hidden review copy under /experiments`).
2. Claude builds the copy review doc from that draft, as usual.
3. **James runs the pass before reading the draft:** open the review doc, ask Gemini (in Docs) with the
   prompt below, and have it save the result as a new document. Tell Claude the new doc's link.
   Note how many minutes this took.
4. Claude checks Gemini's version (below), applies what holds, and commits it as
   `Issue N Gemini pass: plain-language rewrite, checked` (on Inside Beverly, `Feb 1 edition Gemini pass: ...`). Then Claude rewrites the review doc from
   the result, with a Start here list of what was reverted and why.
5. James's rounds as usual.

## The prompt (paste into Gemini as is)

You're editing a weekly digest of Beverly, Massachusetts city meetings, read by people with no background in local government. Make the wording plainer and easier to read. Change the wording only, nothing else.

Keep these exactly as they are:
- Every number, date, time, dollar amount, percentage, vote count, name, title, street and place.
- The marks == around a phrase, kept around the same words or their plainer version.
- Every link and the text that marks it, such as (state data), (p. 57) or [▶ 35:57]. Don't add, remove, merge or move any of them, and keep each one with its sentence.
- Every phrase that says who said something ("the chief assessor said", "Mayor Cahill said"), and every quotation, word for word.
- Every phrase that marks the digest's own math: "the digest's arithmetic", "the digest's estimate", "These are the digest's estimates".
- The conditional wording on anything not yet decided or not yet known: "would", "could", "if", "about". Don't turn an estimate or a possibility into a fact.
- "Average" stays "average". Don't change it to "typical".
- The order of the sections, paragraphs and list items. Don't merge two paragraphs or two list items, and don't split one.
- Everything under the heading "Checks for you (not copy)". Leave that section untouched.

Follow these rules:
- Stay neutral. Describe; don't characterize. Avoid words that carry a judgment or take a side, such as "tax burden", "saving", "only", "ban", "slash" or "controversial".
- No em dashes (—). Use commas or periods.
- No filler words: actually, genuinely, really, simply, truly, moreover, ultimately, that said.
- Use everyday words. Keep "pause" rather than "moratorium" and "total" rather than "levy". If an official term has to stay, explain it in a few words the first time it appears.
- Don't add facts, background or explanations that aren't already in the text.
- Shorter sentences are good. Cut repetition.

Return the full revised text as a new document, in the same order and with the same headings, so it can be compared line by line with the original.

## Claude's check after the pass

Diff Gemini's doc against the draft paragraph by paragraph, then check every change against the
sources and the house rules (the design system's Writing section, linked from `CLAUDE.md` in the Inside Beverly repo). Revert anything that:

- changes a number, date, name, vote or link, or moves a link off its sentence;
- drops "the digest's arithmetic" or "estimate", or states an estimate as fact;
- drops or changes an attribution, or makes a claim the digest's own;
- merges two ideas into one that the sources don't support (issue 12: homes' tax share run into their
  share of value);
- takes a side, adds an em dash or filler, or swaps in a harder word;
- puts two recording pills in one paragraph.

Then run qa:issue and the number check on the result. Record in the issue's run report, row 7: the
count of changes kept and reverted, the reverts by kind (factual, label, attribution, estimate as
fact, house style, harder word), and James's minutes for the pass.
