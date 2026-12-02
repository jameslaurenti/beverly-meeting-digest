# Round 2: judge agreement with James: claude-opus-5-5, prompt faithfulness.v3 (206dec16502b)

- Claims labeled and judged: 20
- Same verdict: 14 of 20, 70% (95% interval 48% to 85%)
- Cohen's kappa: 0.54 (agreement beyond chance; 0 is chance, 1 is perfect)
- Problems James flagged (partly or not supported): 5; the judge caught 3 (95% interval 23% to 88%), missed 2
- Judge flags James didn't: 2
- Controls with a known answer: 10 of 10 as expected
- Claims James didn't pass that the judge called supported: 0 of 8
- Planted hedge controls: 4 of 4 as expected
- Speaker's qualifier dropped (speaker_hedged): none
- Support only from a member of the public: none
- Citation gaps: 5 claim(s) James knows are true but the excerpt doesn't show (2026-09-28:cpa:4.4, 2026-10-05:deficit:14.2, 2026-11-02:datacenters:2.5, 2026-11-02:enon:7.4, 2026-10-12:datacenters:2.6)

## Verdicts (rows: James; columns: judge)

| | supported | partly | not supported | not in recording |
|---|---|---|---|---|
| **supported** | 9 | 2 | 0 | 1 |
| **partly** | 0 | 2 | 0 | 1 |
| **not supported** | 0 | 1 | 0 | 1 |
| **not in recording** | 0 | 0 | 0 | 3 |

## Where they differ

- **2026-10-19:finance:2.3**: James partly, judge not in recording. "The superintendent said the district will actively recruit rather than only post the job, since several nearby districts are hiring for the same role." James's note: leanings towards "not supported" because the main phrase I can't exactly back up is the "actively recruiting" part that the claim says is beyond the job description.  A lot of work was done to revise that job description and think hard about the role of this person, and there is reference to other community's job descriptions which suggests there is competition, but there isn't naything that suggests tactics beyond the job post
- **2026-10-26:council:1.2**: James not supported, judge not in recording. "The Mayor submitted the change, and the owners along it donated the easements, according to his letter (p. 38)."
- **2026-11-23:standley:9.2**: James supported, judge partly. "Members asked to see Waring's contractor estimate and the alternative plan." James's note: if I nitpick, technically the quote in the transcript to see the alternative plan, i think, is the engineer from Waring. So he's saying that he'll look at the alternative plan, and separately he'll send the contractor estimate to the Board.  But in practice, the alternative plan was sent to the Board, and there was deep disappointment that they "hadn't received it" yet.  So the upshot is both plans/estimates are to be shared.
- **2026-09-28:humanrights:2.3**: James not supported, judge partly. "It passed first reading and comes back on October 5." James's note: it feels like the transcript excerpt missed the discussion.  It's possible the vote at the start is in fact this first reading passing, but the context isn't clear.  There's also no mention of it coming back on October 5th,
- **2026-10-12:datacenters:2.5**: James supported, judge not in recording. "The Planning Board picked its hearing date on October 6, but the date has not been posted yet; we will list it when it is." James's note: (or partially)
- **2026-11-23:deficit:12.2**: James supported, judge partly. "The Mayor said he has committed to the state to ask the Council for a stabilization transfer, which takes six of nine votes." James's note: this is mostly supported.  The nitpick is the "needing 6 of 9 votes" piece, which I think was added based on understanding what thresholds of votes are needed for different things.

Read each disagreement's trace (local, in traces/) before changing the prompt: some will be the judge's error, some James's, and some a claim that is honestly borderline.
