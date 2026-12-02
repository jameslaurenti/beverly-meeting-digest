# Prompt v3, and how much the judge varies from run to run (Nov 25, 2026)

Judge: Claude Opus 5.5 through Claude Code on James's plan, $0 billed. Prompt `faithfulness.v3`
(sha `206dec16502b`). v1 (`52521ca0540e`) and v2 (`3d695ef72218`) are unchanged.

## What v3 is

v1's verdict rules, word for word, plus v2's two fields (`speaker_hedged`, `support_from`) and the
lines that define them. v2's extra rules for telling partly from not in recording are left out: they
were what made v2 stricter (FINDINGS-v2.md). Nothing in v3 was written new.

## How it was checked, and why not with new labels yet

Choosing this combination came from looking at round 2, so round 2 can't score v3 as a fresh test.
Rather than spend another hour of James's labeling now, the question was narrowed to one that needs no
labels: **did adding the two fields change the verdicts?** If v3 gives the same verdicts as v1, it
inherits v1's tested agreement, and the fields carry their own tests (the planted hedges).

To know what "the same" means, v1 was run a second time on both rounds, unchanged. The judge is a
model, and two runs of the same prompt on the same claims don't always agree.

## Results

Same verdict on the 40 claims of rounds 1 and 2 (`compare.mjs`, no labels involved):

| | Same verdict |
|---|---|
| v1 against its own second run | 38 of 40 |
| v2 against its own second run (round 2 only) | 20 of 20 |
| v3 against v1's first run | 36 of 40 |
| v3 against v1's second run | 38 of 40 |

v3 differs from v1 about as much as v1 differs from itself. The two claims where v3 differs from both
v1 runs are round 1 claims:

- **The lockdown memo** (`2026-10-19:lockdown:3.2`). v1 said partly: the superintendent called the memo
  "coming up". v3 said supported, reading his next line, that his update "follows the update to the
  community", as the memo having gone out. James labeled it supported.
- **Order 213** (`2026-11-16:humanrights:7.3`). Both v1 runs said partly, v3 said not in recording: no
  one in the excerpt says what form the order takes. James labeled it supported. A disagreement either
  way.

Against James's labels:

| | v1, run 1 | v1, run 2 | v3 |
|---|---|---|---|
| Round 1 (dev), same verdict | 15 of 19 | 14 of 19 | 15 of 19 |
| Round 2 (test), same verdict | 15 of 20 | 14 of 20 | 14 of 20 |
| Claims James didn't pass that the judge called supported | 0 of 13 | 0 of 13 | 0 of 13 |
| Controls (swapped, empty) | 12 of 12 | 12 of 12 | 12 of 12 |
| Planted hedge controls | n/a | n/a | 4 of 4 |

The fields did what they did in v2. On round 1 v3 flagged the same dropped hedges (the athletic fees
date, the insurance savings) and the same hearing date resting on a resident's comment. On round 2 it
flagged nothing, and got the four planted hedges right.

**Decision: v3 is the judge's default from today, provisionally.** Round 3 confirms it.

## The bigger finding: a single run moves by a claim or two

v1's held-out score was reported as 75%. Its second run, same prompt, same claims, scored 70%. Each
run changes the verdict on about one claim in twenty, and the claims that flip are the borderline ones
(the insurance savings, the 38 Standley plans), where James's own notes say the call was close.

That changes how earlier results read:

- **v1's 75% is one draw.** Its two runs give 70% and 75% on the test round. Report both, or the
  range, not the better one.
- **v2's loss was smaller than it looked, but real.** v2 scored 13 of 20 against v1's 15, and v1's second
  run scored 14, so the gap is one or two claims. v2's own second run gave the same verdict on all 20
  claims, the same 13 of 20 and the same four flags James didn't make. Its strictness is a steady
  property of the prompt, not a bad draw: the sentences it marks partly are fair summaries its rule reads
  as unshown assertions, and it marks them every time. The decision stands.
- **From round 3 on, every prompt is run twice** and both scores are reported. A change in agreement
  smaller than the gap between a prompt's own two runs is not a change.

## What's next

- **Round 3**, drawn only from issues published after Nov 25, 2026, so it also tests meetings the judge
  has never been tuned on. Score v1 and v3 on it, two runs each. If v3 holds up, it stops being
  provisional.
- **Only then** do the hedge and public-comment flags route into triage.
- Optional: James relabels about 10 claims from rounds 1 and 2 a week or more from now, without looking
  at his first answers. How often he agrees with himself is the ceiling on how often the judge can.
