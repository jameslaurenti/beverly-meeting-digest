# What the first judge round taught us (prompt v1, Nov 25, 2026)

Judge: Claude Opus 5.5 through Claude Code, prompt `faithfulness.v1`. 20 claims from 8 issues; James
labeled them from the same transcript excerpts the judge read and commented on nearly every one.

## The numbers

- Same verdict on 15 of 19 labeled claims (79%; 95% interval 57% to 91%); Cohen's kappa 0.59. One claim
  skipped as not a fair test.
- Of the 3 claims James marked partly, the judge also flagged 2. It marked 3 claims partly that James
  called supported.
- Controls with a known answer: 6 of 6.

## The main lesson: two different questions

The judge answers "does the linked recording support this sentence?" James, reading the same text, often
also answered "is this sentence true?", using what he knows from outside the excerpt. Three of the four
disagreements are that difference, not a mistake on either side:

| Claim | James | Judge | Why they differ |
|---|---|---|---|
| "...and he sent families a memo." | supported | partly | The superintendent said the memo was "coming up." James knows it went out before the issue was written. |
| "The Planning Board holds one and then sends the Council its recommendation." | supported | partly | The excerpt shows the referral for a hearing; the recommendation is how the process works, not something said. |
| "Order #213 is formally a request asking the Mayor to submit an appropriation." | supported | partly | The excerpt says what voting on the order would lead to; its formal nature is in the order's text. |
| "Neither estimate has been made public." | partly | not in recording | A claim about an absence. Both agree the excerpt can't establish it; they put it in different boxes. |

Under the transcript-only standard the judge was given, it was right on the first three. That makes its
"partly" useful in a specific way: it finds true sentences whose support sits outside the linked moment.
The fix for those is usually a citation (link the memo, the order, the agenda), not a rewrite.

## Signals neither verdict captures (from James's comments)

- **The speaker hedged; the copy didn't.** "I believe" (the interim director's Amesbury years), "2 more
  weeks, I think" (the athletic fees date), "probably" (the insurance savings, which the judge did notice).
  The verdict scale has no place for "said, but tentatively."
- **The only support is a member of the public.** The Council hearing's date, time and place came from a
  resident's comment at a Planning Board hearing. Accurate, but James would want it confirmed against the
  notice before publishing.
- **Time and tense.** A meeting describes a future action ("the memo is coming up"); by publication it has
  happened. The copy should either say what was said ("said he would send") or cite the thing that shows it
  happened.
- **Fragments.** One sampled "claim" was a list item naming a topic ("Selling the Farms branch library...").
  The extractor should leave out verbless fragments.

## Recommendations (not yet built)

1. **Name the standard in the labeling sheet.** Ask two separate questions: "is it in the excerpt?" (what the
   judge answers) and "do you know it's true, and from where?" (James's knowledge, kept as a note). Then
   agreement measures the same question on both sides.
2. **Route "true but not in the recording" to a citation fix.** When the judge says partly or not in
   recording, triage lists it under Claude to fix as "cite the document for this part", not as an error.
3. **Prompt v2 (a new file; v1 stays as it is)** adds two fields alongside the verdict, so the verdict keeps
   its meaning: `speaker_hedged` (the recording hedges and the sentence doesn't) and `support_from`
   (official, staff or applicant / member of the public / unclear). A hedge dropped in a headline or summary
   line, or a fact resting only on public comment, goes to Needs James.
4. **Sharpen "partly" versus "not in recording"** for claims whose core can't be shown by the excerpt.
5. **A drafting rule for future actions:** report what was said about a future step, or cite the document
   that shows it happened.
6. **Drop verbless fragments** in claim extraction.

Before acting on any of this, a second labeled sample is worth more than tuning to these 19: the
intervals above are wide, and changes fitted to one small set tend not to hold.

# Round 2: the held-out test (Nov 25, 2026)

Same judge and prompt, 20 new claims nobody tuned on. James labeled blind, answering two questions per claim
(in the excerpt? true?), before seeing any verdict. This is v1's honest score.

## The numbers

- **Same verdict on 15 of 20 (75%; 95% interval 53% to 89%); kappa 0.60.** Round 1 was 79% and 0.59: the
  test round confirms the dev number rather than undercutting it.
- **Both rounds pooled: 30 of 39 (77%; 62% to 87%).**
- **The judge never passed a claim James didn't.** Across both rounds James marked 13 claims as something
  other than supported; the judge called none of them supported (0 of 13; the interval's upper end is 23%).
  Every disagreement runs the strict way: it flagged 5 of the 25 claims James passed. A strict error costs a
  minute of review; a lenient one lets a mistake publish. That is the direction to err in.
- Controls: 6 of 6.
- One sampled claim should never have been drawn: it cites "his letter (p. 38)", and the filter for document
  cites only caught one-digit pages. Fixed (`claims.mjs`, with a test); 6 such claims left the pool of 355.
  Without it the score is 15 of 19 (79%). The blind 75% stays the official number.

## The five disagreements

The blind labels stand as recorded. Reading each against the judge's reason:

| Claim | James | Judge | What the judge said, and what James's own note says |
|---|---|---|---|
| District will "actively recruit" for the role | partly | not in recording | The excerpt mentions other districts only as sources for the job description. James leaned "not supported" and isn't sure the sentence is true. The partly / not-in-recording line again, and possibly a real overstatement. |
| Mayor submitted the change; owners donated easements (p. 38) | not supported | not in recording | The extraction bug above. The judge named the letter as the source. |
| Order passed first reading, comes back Oct 5 | not supported | partly | The judge found the 7-0 first-reading vote and "at our next regular meeting" in the excerpt; only the date isn't said. James thought the excerpt missed the discussion. |
| Planning Board picked its date Oct 6; not posted yet | supported ("or partially") | not in recording | James's note: the date isn't stated, and "not posted" came from a separate check. |
| Stabilization transfer "takes six of nine votes" | supported | partly | Both point at the same thing: the vote threshold was added from knowledge of the rules. |

In four of the five, the excerpt or James's own note agrees with the judge's reason. That is not a reason to
relabel after the fact (only James can adjudicate, and the blind score is what counts), but it says the
remaining gap is mostly the labeling standard, not the judge's reading.

## What round 2 adds

- **"Not supported" reads as "nothing supports it."** James used it twice for "I can't find it here", which
  the sheet defines as not in recording. For the next round the sheet should say "contradicted" next to it.
  The verdict values stay the same, so the rounds stay comparable.
- **Citation gaps have kinds.** Five claims James knows are true but the excerpt doesn't show:
  - said elsewhere in the same meeting ("round 14"; the study's author presenting Nov 17): the link points
    at too narrow a moment, and the fix is a second timestamp;
  - the rules (two-thirds of the Council, six of nine): cite the charter or statute once;
  - what an order does in practice (the moratorium's reach): cite the order's text;
  - something James knows firsthand.
- **No dropped hedge to test on.** The hedge claim in this round kept its hedge ("As far as she can
  remember"), and both James and the judge passed it. A test round drawn at random may hold none, so v2's
  hedge field needs planted cases with a known answer: take a supported claim whose speaker hedged, strip
  the hedge, and expect the judge to flag it. The number check already uses that approach.
- **The extractor needs its own tests from the labels.** Every sentence James marks skip or every bad
  sample (like the p. 38 cite) becomes a regression test for `claims.mjs`.
