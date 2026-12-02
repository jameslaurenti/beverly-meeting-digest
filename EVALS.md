# Evals: how the digest checks itself

The digest makes one promise: every sentence about a meeting traces to what was said there. Four evals
test that promise from different sides. Each one reports what it can't tell you, because a check that
looks better than it is would be worse than no check.

| Eval | Question | Result so far | Main limit |
|---|---|---|---|
| Edit capture | How much of each Claude draft survives the editor? | 49% to 94% of draft words kept, issue by issue | Only comparable within issues made the same way |
| Number check | Is each number in the recording near its link? | 67.5% of checked numbers in published issues, 71.6% in drafts (as of issue 12) | Measures traceability, not yet accuracy |
| Planted errors | Would the number check notice a wrong number? | 83% of changed traced numbers, 97% in summary lines | Dense budget talk can hide a changed figure |
| Model judge | Does the recording support a sentence without numbers? | 70% to 75% agreement with the editor on a held-out set; never passed a claim he flagged | 20 claims a round; one labeler |

The detail for each, with the commands, is in [evals/README.md](evals/README.md).

## How the evals avoid fooling themselves

- **The editor labels blind.** James labels each round before he sees any judge verdict.
- **Tuning and testing use different claims.** Round 1 was for learning and tuning; round 2 was held out
  and scored once. Rounds are frozen when drawn, and no claim appears in two.
- **The bar is set before the score.** A new prompt replaces the old one only if it does at least as well
  on the held-out round. Prompt v2 didn't, so it wasn't kept, even though its new fields worked.
- **Known answers.** Every judge run includes controls whose right answer is fixed: a claim paired with
  another claim's excerpt, an empty excerpt, and sentences with a speaker's "I think" kept or stripped.
  The number check is tested the same way, with one digit changed at a time.
- **Intervals, and the model's own noise.** Every rate is reported with a 95% interval. Two runs of the
  same prompt on the same 40 claims differed on 2, so a scored round now gets two runs per prompt, and a
  gap smaller than a prompt's run-to-run gap isn't called a difference.
- **The direction of an error matters.** A judge that is too strict costs the editor a minute. One that is
  too lenient lets a bad sentence publish. Every report counts the lenient misses separately.
- **The editor's time is the budget.** The checks sort what they find into Needs James, Claude to fix,
  and FYI. Needs James is capped at 5 items a week; more than that means the check needs tuning, not more
  of his time.
- **Advisory first.** Nothing blocks publishing yet. A gate can come for crisp failures (math that's
  wrong, a misquoted number) once a check has been reliable for a few weeks.

## Edit capture

`tools/editlog/capture.mjs` reads three versions of each issue from the site's git history: the first
committed draft, the published issue and today's version. It reports how much of the draft survives and
what the editor added.

The editing process changed while the measurement was being built: a hidden review page (issues 4 to 9),
a Google Doc review (issue 10), a generated edit file (issue 11). Each change moves the number for reasons
that have nothing to do with draft quality, so each issue carries a process label
([editlog/PROCESS.md](editlog/PROCESS.md)) and issues are compared only within a label. Within the first
label, draft kept ranged from 49% to 94%. From issue 12, the untouched draft is committed before any review
material is built from it, so the measurement stays clean.

## Number check

For every money figure, percentage and count in a paragraph with a recording link,
`evals/numbers/run.mjs` looks for it in the transcript from 60 seconds before to 5 minutes after the
linked moment, allowing for rounding ("$1.63 million" for 1,628,672) and a dropped "million". Small whole
numbers, years, dates and vote tallies aren't scored: they match by chance or need a different check.

On the latest run (Nov 30, after issue 12), 67.5% of the 126 checked numbers in published issues traced
(71.6% of 116 in drafts). The Nov 25 run had 72% of 117. The drop is issue 12, a tax explainer whose
figures mostly come from state data rather than the recording: 1 of its 9 checked numbers traced. A miss
is a lead, not an error: captions mishear numbers, and some figures come from a document or are the
digest's own arithmetic.

**The digest's own math.** A number the digest calculates must say so, unless it is plain addition or
subtraction of at most three numbers the story shows. Each one gets a note with its formula, and the check
recomputes it at the precision its wording claims ("about" allows a full unit of the last digit).

**Planted errors.** Because real errors are rare, an empty list can't tell clean copy from a blind check.
`evals/numbers/seed.mjs` changes one digit of one number at a time in a copy of each issue:

| Planted | Caught |
|---|---|
| A traced number changed | 68 of 82 (83%) |
| A declared total changed | 3 of 3 |
| An input to declared math changed | 6 of 9 |
| A summary-line number changed | 31 of 32 |

The main miss: in dense budget talk, a changed figure can land on another number said a minute later.

## Model judge

For sentences without numbers, a model (Claude Opus 5.5) reads the sentence, its paragraph, and the
transcript from 30 seconds before to 2.5 minutes after each linked moment. It answers supported, partly,
not supported, or not in recording, and lists the seconds that decided it. The default prompt, v3, also has it say whether
the sentence dropped a speaker's qualifier ("I think", "probably") and whether its support comes only from
a resident at public comment.

| Prompt | What changed | Round 1 (dev) | Round 2 (held out) | Outcome |
|---|---|---|---|---|
| v1 | The baseline | 15 of 19; 14 of 19 on a second run | 15 of 20; 14 of 20 on a second run | Baseline |
| v2 | Two new fields, and stricter rules for "partly" | 15 of 19 | 13 of 20, the same on a second run | Not kept: below the bar |
| v3 | v1's rules plus v2's two fields | 15 of 19 | 14 of 20 | Default, provisional |

Across every version and run, the judge passed none of the 13 claims James flagged. Its disagreements
with him are almost all one boundary, partly against not in recording, where his own notes often agree
with the judge's reasoning. v2's new fields caught the real dropped qualifiers and the claim resting on
public comment in round 1, and all four planted hedges. Its stricter verdict rules turned fair summaries
into flags, every time, so they were dropped. v3 was chosen by looking at round 2, so round 2 can't test
it fresh. It was checked without new labels instead: its verdicts match v1's as closely as v1's two runs
match each other. A fresh round 3, from issues published after Nov 25, 2026, will confirm it or not.

Findings, in order: [v1](evals/judge/FINDINGS-v1.md), [v2](evals/judge/FINDINGS-v2.md),
[v3](evals/judge/FINDINGS-v3.md). The plan for rounds is in [evals/judge/PLAN.md](evals/judge/PLAN.md).

## What isn't measured yet

- **Story choice.** Whether the week's best stories made the issue needs a hand mapping of candidates to
  published stories that James confirms. Deferred.
- **Accuracy of number flags.** Until James checks a sample of the number check's calls, its rate says
  how traceable the numbers are, not how often they're wrong. A blind round of 23, checked by ear from a
  phone page, was drawn Nov 25, 2026 ([evals/README.md](evals/README.md)); results pending.
- **The judge in the weekly loop.** Its qualifier and public-comment flags won't route into triage until
  round 3 confirms v3.
- **The labeler.** Every label comes from one person. A planned re-label of about ten claims, weeks
  later and blind to the first answers, will show how often he agrees with himself, the ceiling for the
  judge.
- **Captions.** Everything here reads YouTube's machine captions, which garble names and sometimes
  numbers. The checks allow for it; they can't fix it.
