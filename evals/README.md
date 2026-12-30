# Evals

Checks on the quality of what the digest publishes, run against real issues. Each eval has a pure
part with tests that run anywhere (including CI) and a runner that reads real data on James's
computer. Every run appends one line to `runs.jsonl`: which eval, the code version (git commit),
its settings, and its scores.

## Number check (`numbers/`)

**Question:** is each number in the published copy something that was said near the moment of the
recording its paragraph links to?

`node evals/numbers/run.mjs` reads each issue from `editlog/<slug>/` (draft and published) and the
transcripts from the vault. For every money figure, percentage and count in a paragraph with a
recording link, it looks in the transcript from 60 seconds before to 5 minutes after the linked
moment.

**Match levels:**
- **exact**;
- **rounded**: equal at the precision of the less precise of the two, rounded or cut short, so $1.63 million matches "1,628,672" and $62,621 matches "62,000";
- **unit dropped**: the speaker left off "million", as in "down to 1.6".

**Outcomes:** each number ends up in one of four places:
- found;
- heard elsewhere in the same recording;
- not found;
- not found in a paragraph that also cites a document.

The results go to `results/numbers.json` and `results/numbers.md`. Nothing from a transcript is written out, only seconds and statuses, because transcripts include residents at public comment.

**Not scored, on purpose:**
- **Vote tallies** ("5-4") are rarely said as numbers. They need a check against the roll call.
- **Small whole numbers** (20 or under) turn up all through a long meeting, so a match proves little.
- **Years, dates, street addresses, ward, chapter, page and case numbers.**

**Also checked:** every number in a story's headline and summary line should appear in that story's body.

**How to read it:**
- **A miss is a lead, not an error.** Captions mishear numbers. Some figures are the digest's own arithmetic (a sum of two figures that were said). Others come from a document the paragraph doesn't cite.
- **A match can be a coincidence**, which is why small numbers aren't scored.
- **The useful signals:**
  - the trend of the traced rate within a process label (`editlog/PROCESS.md`);
  - numbers that changed between draft and published;
  - flags that turn out, on checking, to be real errors.

**Calibration (Nov 24, 2026):**
- **Window:** of 88 numbers found anywhere in their linked recording, 71 sat inside the window. Widening it to 3 minutes before and 10 minutes after the link added only 6.
- **Tests:** they cover parsing, matching and the window logic.
- **Not yet done:** James has not yet hand-checked a sample of flags. Until he does, the rate measures how traceable the numbers are, not how accurate they are.

**In CI:** the tests run. The real-data run doesn't, because it needs the vault.

## The digest's own math (`numbers/derive.mjs`, `numbers/derivations/`)

**The house rule** (James, Nov 24, 2026): it covers numbers the digest calculates rather than hears or reads.
- **Obvious math needs no label.** That means adding or subtracting at most three numbers the story shows.
- **Anything else must say it is the digest's arithmetic.** That covers an input the reader can't see, a percentage of something, or a projection. Example: issue 6's pension estimate, which takes the difference between a 4.5% rise and a flat payment.

**Notes file.** Each such number gets a note in `derivations/<slug>.json`, written when the math is done (Claude writes it while drafting or applying edits):

    { "deficit": [ { "number": "$4.16 million", "formula": "$2,407,096 + $1,750,711" } ] }

An input the story doesn't show carries a source: `"inputs": { "$7,107,323": "Dec 2025 forecast, p. 11" }`.

**What the check tests:**
- **The math:** does the formula come out to the number at the precision its wording claims?
  - **As written:** correct to the last digit written.
  - **"About":** within a full unit of that digit.
  - **"Under" or "more than":** a one-sided limit.
- **The inputs:** does each one trace?
- **Disclosure:** is the disclosure rule met?
- **Staleness:** is the note out of date?

A declared number is taken out of the recording check, since nobody said it.

## Who has to act (`numbers/triage.mjs`)

Every result lands in one of three lists:
- **Needs James.** Capped at a weekly budget of 5; more than that means the check needs tuning, not more of his time.
  - declared math that is wrong, or not obvious and undisclosed;
  - a number in a headline, summary line or the top summary that the story's body never states;
  - a hedged number in a headline;
  - a number inside a quotation that isn't in the recording near its link.
- **Claude to fix.**
  - a number with no source in its paragraph and no note;
  - a stale note;
  - math with a method but no formula.
  - A number repeated from a sourced paragraph of the same story is not listed.
- **FYI.** Heard elsewhere in the recording, matched with the unit unsaid, from a cited document, or a hedged number in a summary line. The first run showed those are a speaker's own attributed estimate.

**Advisory, not a gate** (James, Nov 24): run it on the hidden draft before publishing with `node evals/numbers/run.mjs --page <draft> --slug <date>`, where the draft is an edition's folder in the Inside Beverly repo (`app/experiments/<date>`) or a `page.tsx` on jameslaurenti.com. Nothing blocks publishing. A gate for crisp failures (math wrong, a misquoted number) can come once it has proven reliable for a few weeks.

## Planted errors (`numbers/seed.mjs`)

**Why:** the check has rarely met a real error, so an empty list can't tell clean copy from a blind check. `node evals/numbers/seed.mjs` changes one digit of one number at a time in a copy of each published issue and counts how often the check notices.

**First run (Nov 24, 2026):**

| Planted | Caught |
|---|---|
| a traced number changed | 68 of 82 (83%) |
| a declared total changed | 3 of 3 |
| an input to declared math changed | 6 of 9 |
| a summary-line number changed | 31 of 32 |

**The main limit:** in dense budget talk, an altered figure can land on another number said in the same stretch. "$1,750,711" changed to "$1,950,711" matches a "1.95 million" said a minute later. The check can't tell that from a real match without also missing real ones.

**Calibration:** the first planted-error run also changed a rule. A flat 5% allowance for "about" let "about $4.36 million" pass for 4,157,807, so "about" now means a full unit of the last written digit.

## Spot-check by ear (`numbers/spotcheck.mjs`)

**Why:** until James checks some of the number check's calls against the recording, its rate says how
traceable the numbers are, not how often they are wrong.

**How:** `node evals/numbers/spotcheck.mjs --draw 1` picks a blind mix from the published issues: numbers
the check flagged (not found near the link, or heard only elsewhere) and numbers it found, at most one per
paragraph, with a fixed seed. Each card is the published sentence with the number marked and a link into
the video a minute before the digest's link. Nothing from a transcript is on a card, so the cards can sit
on a private claude.ai page James opens on his phone (`numbers/spotcheck/page.html`). He answers said
and matches, said but different, not
said here, or can't tell, and, when it isn't a match, whether the published number is right anyway. The
page never shows the check's call.

Claude copies the answers from the page into `numbers/spotcheck/<N>/answers.json`, then
`node evals/numbers/spotcheck.mjs --score 1` writes `report.md` and a run-log line: how many flags were
real errors in the copy, how many the check should not have raised, and whether any number it found was
wrong.

**Round 1 (drawn Nov 25, 2026):** 23 numbers from 8 issues: 8 not found, 5 heard elsewhere, 10 found.
Only 8 of the 14 not-found numbers sit in separate paragraphs, hence 23, not 25.

**Transcript on the cards (James, Nov 26, after trying the first two cards):** searching six minutes of
video by ear was too slow, so each card now also shows the raw captions for the check's window, with
numbers marked and each line's time a link into the video. The rule: find the spot in the text, then
confirm by ear, so the round still catches misheard captions. `spotcheck.mjs --excerpts 1 --out <folder
outside the repo>` builds them. The caption text lives only in the private page's storage, never in the
repo, and is deleted from the page once the round is scored. The 23 numbers did not change.
The same day, from James's note on card 1 (the number was on a spreadsheet in the video, never said), the
answers gained "shown on screen, not said", scored apart: a limit of reading captions, not a copy error.

## Faithfulness judge (`judge/`)

**Question:** for sentences the number check can't cover (no money figure, percentage or count), does
the transcript around the linked moment support what the sentence says? A model reads the sentence, its
paragraph, and the transcript from 30 seconds before to 2.5 minutes after each linked moment, and answers
supported, partly, not supported, or not in recording, with the seconds that decided it.

**The judge is only trusted as far as it agrees with James.** `judge/sample.mjs` picks 20 claims spread
across issues (fixed seed) and writes a labeling sheet with the same transcript text the judge sees.
James labels them (`judge/rounds/<N>/labels.json`; rounds and the dev/test split are in `judge/PLAN.md`); `judge/agreement.mjs` reports exact agreement, Cohen's kappa,
how many of the problems he found the judge caught, and its false flags, each with a 95% interval. With
20 claims the intervals are wide; the point of the first round is to see where and why they differ.

**Controls:** every run also judges claims whose answer is known: a claim paired with another claim's
excerpt (must not be "supported") and a claim with an empty excerpt (must be "not in recording").
With `--hedge-controls` (v2 prompts and later) it adds planted hedges from `judge/controls/hedges.json`: a
published sentence that keeps the speaker's qualifier (must not be flagged) and the same sentence with the
qualifier stripped (must be flagged as `speaker_hedged`).

**Where it stands (Nov 25, 2026):** v1 agrees with James on 70% to 75% of the held-out round (two runs) and
has never called a claim supported that he didn't. v2 added hedge and public-comment fields, which passed
their tests, but its verdicts scored lower, so it was not kept. v3 is v1's verdict rules plus those fields:
its verdicts match v1's as closely as v1's own two runs match each other, so it is the default,
provisionally, until a fresh round 3 confirms it. Every scored round now gets two runs per prompt, since a
single run moves by a claim or two (`judge/compare.mjs` compares runs without labels). See
`judge/FINDINGS-v1.md`, `judge/FINDINGS-v2.md` and `judge/FINDINGS-v3.md`.

**Versioned prompt:** the judge's instructions live in `judge/prompts/` (`faithfulness.v3.md` is the default). Every result
row and run-log line records the prompt's name and a hash of its text, the backend, and the model, so a
change in score can be traced to a change in prompt, model or data. A new prompt is a new file (`v2`),
never an edit to an old one.

**Two ways to run it, same prompt and output:**
- `claude-code` (default): Claude Code's non-interactive mode (`claude -p`) on James's Claude plan. No
  API charges; it counts against the plan's usage limits. Tools, MCP servers, skills and settings are
  off, and it runs from an empty folder so no project instructions or memory reach the judge. The cost
  it reports is what the same tokens would cost on the API (`cost_usd_equivalent`), not a charge.
  Caveat: Claude Code doesn't expose the effort setting here, so runs use its default.
- `api`: the Anthropic API through the official SDK, billed per token, for anyone without the plan or
  for unattended runs. Needs `npm install @anthropic-ai/sdk` and an API key.

**Privacy:** transcripts include residents speaking at public comment. The labeling sheet and the full
traces (which carry the judge's reasons) stay on James's computer (`.gitignore`); the committed results
hold verdicts, seconds, model and usage only. The prompt tells the judge never to name a member of the
public.

**Not in CI:** it needs the vault and a signed-in Claude Code or an API key. The tests in
`judge/lib.test.mjs` (claim extraction, prompt assembly, schema checks, agreement math) run in CI.

## Quote-context check (`quotes/`)

**Question:** when the digest says what someone said or thinks, would a reader come away with the
position that person actually took? A quote can be word for word and still mislead: a pointed line
can stand in for a narrower argument, or an aside can read as the main point.

**Why (James, Dec 6, 2026):** issue 13's draft said the superintendent "opposes" the phone bill and
would rather ban social media under 16. Both came from his own words. But his argument was that
schools would enforce the rule with no new money, and he hedged the under-16 idea himself. The
number check and the faithfulness judge both pass a paragraph like that. The record shows similar
fixes in most issues since issue 9, all caught by James or by a hand fact check, none by a check.

**How:** `node evals/quotes/run.mjs --page <draft> --slug <date>` picks every paragraph with a
recording link that quotes someone or uses a speech or stance verb ("said", "argued", "opposes",
"wants"). Each gets two calls to Claude Code on James's plan, run the same way as the judge (no
tools, no project instructions, an empty folder):
1. **Blind read** (`prompts/blind-read.v1.md`). The model sees only the captions, from 90 seconds
   before to 4 minutes after each link, and never the digest's wording. It writes down the speaker's
   main point, stance, reasons, caveats and asides. Reading first, without the paragraph, keeps the
   reference from being anchored on how the digest framed it.
2. **Compare** (`prompts/compare.v1.md`). A second call gets the paragraph, the blind read and the
   captions. It answers:
   - whether the paragraph carries the speaker's main point;
   - whether its stance words fit, overstate or understate;
   - whether it drops a caveat or presents an aside as the position;
   - whether the quotation matches the captions.
   It gives a verdict (fair, reword, ask James) and, for a reword, replacement wording.

**Who has to act**, as with the number check:
- **Needs James:** "ask James" verdicts (whether a stated position or the reason behind it should
  lead is an editorial call), and quotations the captions don't bear out.
- **Claude to fix:** rewords, and "fair" verdicts with a red flag beside them. Claude checks each
  suggestion against the recording before changing the copy; the suggestion is a lead, not copy.
- **Check by hand:** paragraphs that quote a letter or article with no recording link. The model
  can't read those sources, so Claude opens each one.

**Controls** (`controls/known.json`) run with every issue unless `--no-controls`. These are
paragraphs whose right answer James has settled; the first is issue 13's round 4 paragraph, which
must not come back fair. A case without a settled answer stays on record but isn't scored.

**First run (Dec 6, 2026), on the two issue 13 paragraphs:**
- **Round 4** came back "reword", as expected. Its reason differed from James's: it flagged the
  dropped "I don't know if that's successful," not the Australia aside crowding out the argument.
- **Round 5**, the version James approved, also came back "reword". The check found the paragraph
  understates him: on the recording he said he would write a letter "stating my direct opposition,"
  and the paragraph calls it a "concern." That is a fair point, and James has not ruled on it yet,
  so the case is open.
- **On issue 13's hidden draft** it also checked three paragraphs. The council report paragraph came
  back fair. The phone paragraph matched the round 5 control. The charter paragraph went to James:
  it quotes the superintendent's letter (p. 21), and the reasons he gave aloud that night differ
  from it. That run marked the letter's quotation "not found" in the captions. So, before anything
  was committed, `compare.v1` gained one rule: a quotation with a page or document marker comes from
  that document. Runs from before the rule carry the earlier hash, `ca8692f5b7fd`.
- **Round 6** (James's ruling: say "direct opposition," but leave no opening to read it as support for
  phones in schools, and don't over-explain). The same paragraph came back fair as a control and
  "reword" as part of the page run minutes later. The reword wanted "a half measure" and the
  Australia idea back, so the copy couldn't read as objecting to phone limits. James had ruled out
  the Australia line; the parents line covers the same risk. **So one run is not a verdict.** As
  with the judge, a flag that matters gets a second run, and the editor decides.
- **The lesson:** the check pushes both ways. It can catch copy that sounds harsher than the
  speaker, and copy that softens what they said.

**Limits:**
- **Not every statement is read.** Statements inside data-driven components (table rows, card
  notes built from arrays) aren't extracted, the same limit as the edit log's extractor.
- **No speaker names in the captions.** The blind reader works out who is talking from context.
- **Verdicts aren't measured yet.** Until James has labeled a sample, the verdicts say what to
  reread, not how often the copy is wrong.
- **It overlaps the faithfulness judge's question.** Round 3 of the judge draws from issues
  published after Nov 25, and those issues will now have been through this check. A paragraph it
  fixed is a model-screened claim, so the judge's round 3 agreement could look better than it is.
  The committed labels in `quotes/runs/` say which paragraphs it touched, so the round 3 draw can
  report them apart (`judge/PLAN.md`).

**Privacy:** the blind reads paraphrase the recording, and a speaker can turn out to be a resident.
The report and traces stay in `.quotes/` on James's computer. `quotes/runs/<slug>.jsonl` (committed)
holds labels only: verdict, flags, stance, seconds, model and prompt hashes. Each run adds a line to
`runs.jsonl`.

**Tests:** `node --test evals/quotes/lib.test.mjs` covers statement picking, windows, prompt
assembly (the blind turn must never contain the digest's paragraph), answer parsing and triage.
These run in CI; the real run needs the vault and a signed-in Claude Code.
