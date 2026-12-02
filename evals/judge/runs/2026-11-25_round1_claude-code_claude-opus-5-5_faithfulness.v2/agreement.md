# Round 1: judge agreement with James: claude-opus-5-5, prompt faithfulness.v2 (3d695ef72218)

- Claims labeled and judged: 19
- Same verdict: 15 of 19, 79% (95% interval 57% to 91%)
- Cohen's kappa: 0.61 (agreement beyond chance; 0 is chance, 1 is perfect)
- Problems James flagged (partly or not supported): 3; the judge caught 3 (95% interval 44% to 100%), missed 0
- Judge flags James didn't: 4
- Controls with a known answer: 6 of 6 as expected
- Claims James didn't pass that the judge called supported: 0 of 5
- Speaker's qualifier dropped (speaker_hedged): 2026-10-19:fees:2.5, 2026-10-26:deficit:3.3
- Support only from a member of the public: 2026-11-02:datacenters:3.1, 2026-11-23:standley:7.3

## Verdicts (rows: James; columns: judge)

| | supported | partly | not supported | not in recording |
|---|---|---|---|---|
| **supported** | 10 | 4 | 0 | 0 |
| **partly** | 0 | 3 | 0 | 0 |
| **not supported** | 0 | 0 | 0 | 0 |
| **not in recording** | 0 | 0 | 0 | 2 |

## Where they differ

- **2026-10-12:datacenters:2.3**: James supported, judge partly. "The Planning Board holds one and then sends the Council its recommendation." James's note: the claim is a little vague "holds one", but the transcript speaks to what the "one" is (a meeting).  The claim that they will pass a recommendation is inferred vs. literal in the transcript, but that is the expectation when council sends things like this to Planning Board.
- **2026-10-19:lockdown:3.2**: James supported, judge partly. "About four parents contacted him, and he sent families a memo." James's note: though it's worth noting the claim says the memo was sent, and the transcript says the memo is coming up.  The process for creating this digest though happens after these meetings occur, and the memo was in fact sent out before the digest creation process kicked off.
- **2026-10-26:deficit:3.3**: James supported, judge partly. "The state plan would save hundreds of thousands of dollars a year." James's note: the claim text didn't clarify what the "state plan" referred to, but the transcript is clear that it's the GIC health plan, and the savings cited is ~$500,000 which is hundreds of thousands of dollars
- **2026-11-16:humanrights:7.3**: James supported, judge partly. "Order #213 is formally a request asking the Mayor to submit an appropriation." James's note: yep, this is there

Read each disagreement's trace (local, in traces/) before changing the prompt: some will be the judge's error, some James's, and some a claim that is honestly borderline.
