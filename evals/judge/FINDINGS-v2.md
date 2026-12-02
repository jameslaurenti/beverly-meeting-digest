# Prompt v2: what it was for, how it scored, and why v1 stays (Nov 25, 2026)

Judge: Claude Opus 5.5 through Claude Code on James's plan, $0 billed. Prompt `faithfulness.v2`
(sha `3d695ef72218`). v1 (`52521ca0540e`) is unchanged.

## What v2 changed

From what round 1 taught (FINDINGS-v1.md), three things:

1. **Two fields beside the verdict.** `speaker_hedged`: the speaker qualified the point ("I think",
   "probably") and the sentence states it as settled. `support_from`: whether the support comes from
   officials and staff, an applicant, or only a member of the public.
2. **A sharper line between partly and not in recording.** Split the sentence into its assertions; if the
   excerpt shows some and not others, it's partly.
3. **Tense.** A step described as still to come, reported as done, is partly.

Tuned on round 1 only, in one pass. Then frozen and scored once on round 2, with the bar set in advance
(PLAN.md): keep v2 only if it does at least as well as v1 on the test round, passes nothing James
flagged, and catches the planted hedges.

## The scores

| | v1 | v2 |
|---|---|---|
| Round 1 (dev), same verdict | 15 of 19 (79%), kappa 0.59 | 15 of 19 (79%), kappa 0.61 |
| Round 1, James's problems caught | 2 of 3 | 3 of 3 |
| **Round 2 (test), same verdict** | **15 of 20 (75%), kappa 0.60** | **13 of 20 (65%), kappa 0.48** |
| Round 2, flags James didn't make | 1 | 4 |
| Claims James didn't pass that the judge called supported | 0 of 13, both rounds | 0 of 13, both rounds |
| Controls (swapped, empty) | 6 of 6 each round | 6 of 6 each round |
| Planted hedge controls (round 2 run) | n/a | 4 of 4 |

Later the same day both were run a second time (FINDINGS-v3.md): v1 scored 14 of 20 on round 2, v2 13 of
20 again, with the same verdict on every claim. So the gap is one or two claims, and v2's is steady.

With 20 claims the intervals overlap widely (v1 53% to 89%, v2 43% to 82%), so the drop is not proof
that v2's verdicts are worse. But the bar was "at least as well as v1", and v2 didn't meet it. **v1 stays the
judge.**

## What the fields did

- **Hedges work.** On round 1 v2 marked the two real dropped hedges James named: the athletic fees date
  ("2 more weeks, I think") and the insurance savings ("probably"). On the planted controls it got all
  four: the published copy kept the hedge and wasn't flagged, the stripped copy was. It did not flag the
  third case James raised, the "I believe" about Amesbury. The captions show the superintendent saying
  flatly a minute later that she "is retired from Amesbury", and the judge took that as settling it. A
  defensible call; logged, not tuned on.
- **Public-comment sourcing works.** On round 1 it marked the Council hearing's date and place as resting
  only on a resident's comment, the case James flagged.
- Round 2 held no dropped hedge and nothing resting on public comment, and v2 flagged none: no false
  alarms from either field.

## Why the verdict got worse

The assertion-splitting rule made v2 stricter across the board. On round 2 it turned three sentences
James passed into partly: "two tracks" (a fair summary of a schedule, in James's words), "after months of
working through ideas" (the speaker said the committee had met since July), and the Planning Board date.
Each is a summary or paraphrase the rule reads as an unshown assertion. That costs a review minute each,
not a published mistake (v2 still passed nothing James flagged), but it is noise, and noise trains people
to skip flags.

One honest caveat that cuts in v2's favor, not against it: the partly rule was written after round 2's
disagreements had been read. If anything that tilted round 2 toward v2. It still lost.

## What's next

- **v3 = v1's verdict rules plus v2's two fields.** The fields were the new job and they passed; the rule
  that hurt was a change to the verdict. Choosing that combination because of what round 2 showed is a
  decision made on the test set, so round 2 can't score v3. **v3 needs round 3**, drawn fresh.
- Round 3's sheet uses clearer wording: "not supported (contradicted)", and not in recording as "shows
  none of the claim" (`sample.mjs`).
- Until v3 is tested, nothing routes into triage. The hedge and public-comment fields are measured, not
  yet used.
