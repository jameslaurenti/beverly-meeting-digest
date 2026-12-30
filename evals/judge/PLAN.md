# Judge plan: how the judge gets better without fooling ourselves

## Rounds

| Round | Role | Claims | Status |
|---|---|---|---|
| 1 | **dev**: learn from it, tune on it | 20 (19 scored) | Labeled Nov 25. v1 agrees on 15 of 19 (79%), kappa 0.59. Findings in FINDINGS-v1.md. |
| 2 | **test** for v1 and v2: scored, never tuned on. Spent for choosing v3 | 20 | Labeled Nov 25. v1 agrees on 15 of 20 (75%), kappa 0.60, and 14 of 20 on a second run; never passed a claim James didn't. Findings in FINDINGS-v1.md (round 2 section) and FINDINGS-v3.md. |
| 3 | **test** for v3 (and v1 again) | 20 | Not drawn. Only from issues published after Nov 25, 2026. |

A round is frozen once drawn (`sample.mjs` refuses to redraw it), and no claim appears in two rounds.
James labels blind: he doesn't see the judge's verdicts until his labels are saved.

## What round 2 changes about labeling

Round 1 showed James and the judge sometimes answered different questions: the judge "does the excerpt
show this?", James also "is it true?". Round 2 asks both, separately:

1. **In the excerpt?** Same five answers as round 1. The judge is scored on this alone.
2. **True?** yes / no / unsure, with where he knows it from. True but not in the excerpt is a citation gap:
   the digest should link the document that shows it.

The definition of "partly" now names the speaker's qualifiers ("I believe", "probably", "I think") as
something a claim can drop, since James flagged that in round 1.

## The order of work

1. ~~**James labels round 2.**~~ Done Nov 25: v1 scores 75% on the test round (79% on dev).
2. ~~**Write prompt v2**, tuned on round 1 only.~~ Done Nov 25.
3. ~~**Add planted hedge controls.**~~ Done: `controls/hedges.json`, `judge.mjs --hedge-controls`.
4. ~~**Score v2 on round 2 and the planted controls.**~~ Done: the fields passed (hedges 4 of 4, nothing
   passed that James flagged), but its verdicts scored 65% against v1's 75%, below the bar. **v1 stays.**
   FINDINGS-v2.md.
5. ~~**v3 = v1's verdict rules plus v2's fields.**~~ Done Nov 25, checked without new labels: its verdicts
   match v1's as closely as v1's two runs match each other (38 of 40), so it is the default, provisionally.
   FINDINGS-v3.md.
6. **Round 3**, drawn only from issues published after Nov 25, 2026, once there are a few. Score v1 and v3
   on it, **two runs each**. From issue 14 those issues have also been through the quote-context check
   (`evals/quotes/`), which asks a similar question before publishing. Report agreement separately for
   claims in paragraphs it flagged (`quotes/runs/<slug>.jsonl`), so model-screened copy doesn't inflate the
   judge's numbers.
7. **Only then** route the new signals into triage (Needs James, Claude to fix) and add the drafting rule for
   future actions.

## What would count as better

With 20 claims a round, the 95% interval on agreement is about plus or minus 20 points, so a v2 that moves
agreement from 79% to 84% has not shown anything. What v2 has to show is narrower and checkable: on the test
round it catches the claims James marks for a dropped qualifier or public-comment sourcing, without new false
flags. A real change in overall agreement will need a third round, or rounds pooled across issues as they
publish.

The judge also varies with itself: two runs of v1 on the same 40 claims differed on 2, and its test score
moved from 75% to 70% (FINDINGS-v3.md). So every prompt is run twice on a scored round, both scores are
reported, and a gap smaller than a prompt's own run-to-run gap is not a difference.

## Cost

Each judge pass is about 26 calls on James's Claude plan through Claude Code: $0 billed, about $0.66 at API
prices, a few minutes. Labeling is about an hour of James's time per round, the real cost here.
