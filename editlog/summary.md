# Edit log: how much James changes each draft

One row per issue, from `node tools/editlog/capture.mjs --all`, comparing the first committed draft
with the published issue. **Draft kept**: share of the draft's words that survive, in order.
**Published new**: share of the published words that were not in the draft (James's additions and
rewrites). **Edit distance**: words inserted, deleted or substituted, as a share of the draft; it
counts additions too, so it can pass 100% when an issue grows. Paragraphs: kept / rewritten / cut /
added (moved). **Process**: how the issue was made (PROCESS.md); compare issues only within a
label. Read the notes and each issue's diff.md before drawing conclusions.

| Issue | Date | Process | Draft words | Published words | Draft kept | Published new | Edit distance | Paragraphs | Stories cut | Stories added | After publishing | Note |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 2026-09-11 | P0 | no draft in git | | | | | | | | 654 words | [1] |
| 2 | 2026-09-21 | P0 | no draft in git | | | | | | | | 274 words | [2] |
| 3 | 2026-09-28 | P0 | no draft in git | | | | | | | | 51 words | [3] |
| 4 | 2026-10-05 | P1 | 2080 | 2100 | 93.9% | 7.0% | 10.4% | 33 / 18 / 0 / 0 (0) |  |  | 201 words | [4] |
| 5 | 2026-10-12 | P1 | 1751 | 2067 | 83.7% | 29.1% | 42.1% | 20 / 9 / 4 / 5 (0) |  | statehouse | 0 words |  |
| 6 | 2026-10-19 | P1 | 2086 | 2364 | 62.5% | 44.9% | 68.1% | 4 / 11 / 15 / 28 (1) |  |  | 28 words | [5] |
| 7 | 2026-10-26 | P1 | 1874 | 2392 | 56.4% | 55.9% | 84.6% | 13 / 8 / 16 / 11 (0) | disabilities | council, paradise | 8 words |  |
| 8 | 2026-11-02 | P1 | 2047 | 3538 | 80.0% | 53.7% | 97.8% | 11 / 10 / 13 / 33 (0) |  | plan | 19 words |  |
| 9 | 2026-11-09 | P1 | 2147 | 1491 | 49.4% | 28.8% | 58.9% | 7 / 14 / 28 / 11 (0) | traps |  | 0 words |  |
| 10 | 2026-11-16 | P2 | 1756 | 2043 | 65.7% | 43.5% | 64.1% | 2 / 14 / 12 / 21 (0) |  |  | 0 words | [6] |
| 11 | 2026-11-23 | P3 | 2707 | 2724 | 92.6% | 8.0% | 13.4% | 25 / 15 / 2 / 2 (0) |  |  | 98 words | [7] |
| 12 | 2026-11-30 | X1 | 1138 | 1384 | 54.6% | 55.1% | 76.7% | 1 / 8 / 7 / 10 (0) |  |  | 0 words | [8] |
| 13 | 2026-12-07 | P4 | 2219 | 1752 | 46.1% | 41.7% | 67.6% | 3 / 10 / 18 / 13 (1) |  |  | 0 words | [9] |
| 14 | 2026-12-14 | P5 | 1098 | 1695 | 44.1% | 71.4% | 117.9% | 0 / 2 / 13 / 16 (0) |  | phones, perry | 0 words | [10] |

1. 2026-09-11: No draft in git: issues 1 to 3 were first committed at publish.
2. 2026-09-21: No draft in git: issues 1 to 3 were first committed at publish.
3. 2026-09-28: No draft in git: issues 1 to 3 were first committed at publish.
4. 2026-10-05: First committed at /preview (b6ec733) six minutes before the move to /experiments; the /experiments commit is used.
5. 2026-10-19: The drafting session wrote the page at 10:54 and it was first committed at 13:07 (Oct 16), so the draft may include some same-day edits.
6. 2026-11-16: First issue edited through a Google Doc copy review (research/copy-review/2026-11-16_README.md).
7. 2026-11-23: Undercounts editing. An edit file was generated alongside the first draft and used to edit it (James, Nov 24), and the draft sat uncommitted while round 1 (Nov 20) was applied: the first commit already opens the deficit story with 'How the budget year works', a round 1 addition (research/copy-review/2026-11-23_README.md).
8. 2026-11-30: Off-format, so a one-off label (James, Nov 30): a deep dive on how tax bills are set during a light holiday week, not the news roundup, and round 7 was a Gemini rewrite of the whole issue, checked and mostly applied by Claude. It also mixes editors: rounds 1 to 6 and 8 are Claude's words from James's spoken notes, rounds 9 and 10 his own doc edits. Not comparable with P3b or any other label (evals/weekly/2026-11-30_issue-12.md, row 7).
9. 2026-12-07: First P4 issue. The draft commit includes two source links from the pre-publish number check, which ran a minute before the commit (evals/weekly/2026-12-07_issue-13.md, row 4). Rounds 1 to 9 came from James's notes in chat, not doc edits.
10. 2026-12-14: First P5 issue. Published Sunday night, Dec 13, from round 13. Draft to published includes late news in its own commits, not James's edits: the school phone bill's final votes (Dec 10), the School Committee's Dec 16 agendas, and the Dec 10 Financial Forecast Committee (the Mayor paragraph and the send-off that became story 05). Rounds 1 to 13 came from James's notes in chat, not doc edits; round 1 rewrote the lead story's framing. Gemini pass was light (about 45 changes).

## The Gemini pass (P4)

Under P4 the draft to published change splits at the Gemini commit. **Pass kept**: share of the
draft's words that survive the pass. **Pass edit distance**: words changed by the pass, as a share
of the draft. **Kept to publish**: share of the pass's words that survive into the published issue.
**James's edit distance**: words he changed after the pass, as a share of the pass.

| Issue | Date | Pass kept | Pass edit distance | Kept to publish | James's edit distance |
|---|---|---|---|---|---|
| 13 | 2026-12-07 | 95.0% | 11.6% | 47.3% | 65.4% |
| 14 | 2026-12-14 | 92.5% | 30.1% | 41.9% | 97.9% |
