# How each issue was made

The edit log measures how much of the draft survives into the published issue. That number only
means something when issues made the same way are compared with each other. The digest's process
has changed several times while James worked out how to do it well. Each change was an
experiment, and it moves the metric for reasons that have nothing to do with draft quality.

So every issue carries a **process label**, set in `notes.json` and shown in `summary.md`.
Compare issues within a label. Where the label changes, read the trend as a break, not a slope.

## Labels

| Label | Issues | How the draft was made and edited | Effect on the metric |
|---|---|---|---|
| P0 | 1 to 3 | No draft committed before publishing. | Nothing to measure. |
| P1 | 4 to 9 | Claude drafted the issue in a session and committed a hidden review copy on the site under `/experiments`. James reviewed it there; how his edits were passed back isn't recorded in the repo. | The draft commit is the first version James saw. Comparable within P1. |
| P2 | 10 | Google Doc copy review. The draft was written into a doc, one tab per story, alongside a baseline of the exact text. James edited the doc, and each change was applied to the page and checked against the transcript (`research/copy-review/2026-11-16_README.md`). | A new way of editing. Not directly comparable with P1. |
| P3 | 11 | P2 plus a new technique (James, Nov 24): an edit file was generated alongside the first draft and used to edit it. The draft was first committed after round 1 of the edits. | Undercounts James's editing: part of it happened before the draft commit. Not comparable with P1 or P2. |
| P3b | none yet (12 became X1; 13 runs P4) | P3's method unchanged (Google Doc copy review, edit file generated alongside the draft), with one change in measurement (James, Nov 26): the draft is committed untouched, in its own site-repo commit, before James reads it and before any review doc or edit file is built from it. Each round of edits is committed separately. | Counts all of James's editing for the first time, so expect a higher change rate than P3 for the same work. That rise is the measurement, not worse drafts. Compare within P3b only. |
| X1 | 12 | Off-format, labeled after the fact (James, Nov 30). A light holiday week, so the issue was a deep dive on one topic (how tax bills are set, ahead of the Dec 7 split vote) instead of the news roundup. Round 7 was a plain-language rewrite of the whole issue by Gemini, at James's request, checked and mostly applied by Claude. Otherwise P3b's method and measurement. | Not comparable with any label, P3b included: the format and the editors both changed in one issue. Read it alone. |
| P4 | 13 on (a trial of about three issues) | P3b plus a Gemini plain-language pass before James reads anything (James, Nov 30). Claude's draft is committed untouched first. James runs Gemini on the review doc with the saved prompt (`research/copy-review/gemini-pass-prompt.md`), without reading the draft. Claude checks Gemini's version against the sources and house rules, applies what holds, and commits it as `Issue N Gemini pass: plain-language rewrite, checked`. Then James's rounds as usual. | Draft to published now includes Gemini's rewrite, so expect a higher change rate than P3b would show; that rise is the pass, not weaker drafts. The Gemini commit splits the two: draft to Gemini commit is the pass, Gemini commit to published is James's editing (the capture finds that commit by its title and reports both halves in `diff.md`, `diff.json` and a P4 table in `summary.md`). Compare within P4 only. Track James's minutes and the reverts per pass in each run report. |
| P5 | 14 on | P4 plus two changes, each measurable on its own (Claude's recommendation, James delegated the call Dec 6). (1) **Visuals while drafting** (James, Dec 4): while writing each story Claude proposes a step list, a small table or side-by-side cards where they carry a sequence or comparison in fewer words, and cuts the prose they replace. This is the only change to the draft itself. (2) **Quote-context check** (James, Dec 6): after the untouched draft commit and before the review doc, `evals/quotes/run.mjs` compares each paragraph that says what someone said or thinks with a blind read of the recording. Claude checks each flag against the recording and commits the fixes as `Issue N quote check: <what changed>`; editorial calls go to James. It runs again before publishing. | Draft-to-published moves for two reasons that can be told apart. Visuals change the draft, so compare its words and James's edits to stories with and without visuals. The quote check sits in its own commit after the draft, so its fixes are counted from that commit, inside the draft-to-Gemini half the capture reports. Expect fewer of James's edits to quotes and attributions. Not comparable with P4 (issue 13) without separating the two. |

## Going forward (from issue 12)

The goal is a process that stays put long enough to measure, with a record each time it changes.

1. **Commit at fixed checkpoints, each with a standard title.**
   - `Issue N draft: hidden review copy under /experiments`: the draft exactly as Claude wrote it, committed before James sees anything and before any review doc or edit file is built from it. This is the "draft" the edit log reads.
   - `Issue N Gemini pass: plain-language rewrite, checked` (P4 only): Gemini's version after Claude's check, before James reads anything.
   - `Issue N round K: <what changed>`: each round of James's edits once applied, so it shows which edits came from which round.
   - On Inside Beverly the titles start with the edition's date in place of the number: `Feb 1 edition draft: ...`.
   - The publish commit, then any later fixes. The edit log already tells these apart.
2. **Save the review material.** The copy-review README, the baseline, and any generated edit file go in `research/copy-review/` under the issue's date, so the history shows what the edits came from.
3. **Give any new technique a new label before the issue it's first used on.** Add a row above: what changes, and what it should do to the metric. Add the label to that issue in `notes.json`. One change at a time where practical: changing the drafting method and the review method in the same week makes it impossible to say which one moved the number.
4. **Read the metric within a label.** A label needs about three issues before its numbers say much. When reporting the trend (in EVALS.md or the case study), say which labels it covers.

The current label for new issues is **P4** (James, Nov 30): P3b plus the Gemini pass, as a trial of about three issues from issue 13. P3b was set for issue 12, which became X1 after publishing, so P3b has no clean issue to compare P4 against; issue 11 (P3) is the nearest, with the caveats in its row. Set it for each issue in `notes.json` at Monday's capture. From issue 14 the label is **P5** (P4 plus visuals while drafting and the quote-context check), set Dec 6.
