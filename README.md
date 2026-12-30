# Beverly Meeting Digest

A weekly, neutral summary of what Beverly, Massachusetts city boards discussed and decided, built by one person working with Claude and published since September 11, 2026. Every sentence about a meeting links to the second of the recording it came from, and this repo measures how well the output holds up.  There is an edit log of what the editor (that's me, James) changes in each draft, a check of every number against the recording, and a model judge for claims without numbers, tested against the editor's own blind labels.

This repo holds the ingest, the source watchers, the email step and the evals. The published issues live in the site's repo.

## How an issue gets made

Drafting is not an automated pipeline. Claude reads and writes in working sessions, while I, pick the stories, edit every issue (narrative simplification, wordsmithing, etc), and send the email. The scripts here gather the sources and check the output.

```mermaid
flowchart TD
  R[BevCam meeting recordings on YouTube] -->|beverly_ingest.mjs: captions with timings| V[(Vault: transcripts and documents)]
  W[Agenda packets, city site, State House, archived minutes] -->|weekly watchers| V
  V --> C[Candidates file: Claude lists the week's possible stories, with sources]
  C --> P{Friday: James picks the stories}
  P --> D[Draft: Claude writes the issue, each sentence linked to its moment]
  D -->|committed before anyone edits it| H[Hidden review copy]
  H --> E{James edits, in rounds}
  E --> S[Published issue]
  S --> M[digest_email.mjs: email built as a Kit draft]
  M --> X{James sends it}

  H -.-> N[Number check and triage]
  N -.->|advisory list, at most 5 items a week| E
  H -.-> L[Edit capture: draft against published]
  S -.-> L
  S -.-> J[Model judge, tested on published claims]
```
Solid lines are the weekly path. Dotted lines are the checks. The number check runs on the hidden draft before publishing and never blocks it. The judge is scored on published issues; it is not yet part of the weekly loop (see `EVALS.md`).

## What the evals show so far (as of Issue 12, Dec 3, 2026)

- The model judge agrees with my blind labels on 70% to 75% of a held-out set of claims, and has never passed a claim I flagged. When it's wrong, it's too strict, never too lenient.
- The number check confirms 67.5% of checked numbers in published issues (71.6% in drafts) against the recording near their link. On planted one-digit errors, it catches 83% in traced numbers and 97% in summary lines.
- The edit log tracks how much of each draft survives. Those numbers are only comparable across issues made the same way, since the editing process itself has changed four times.  Anticipating reportable metrics on this in Q1 2027.

Methods, numbers and limits are in `EVALS.md`. How the project came about and what building it taught are in `CASE_STUDY.md`.

## How the work is run

- **Pull requests.** Every change goes through a PR with a template covering what changed, why and what was checked. CI runs the smoke check on every PR—a secret scan and every unit test.
- **Versioned prompts.** The judge's instructions live as files (`evals/judge/prompts/faithfulness.v3.md`). Each version is a separate file, and every result records the prompt hash, model and code commit.
- **A run log.** Every eval run appends one line to `evals/runs.jsonl`, so a score can be traced to the code, prompt and data that produced it.
- **Privacy by default.** Meeting transcripts include residents speaking at public comment. Transcripts, labeling sheets and the judge's reasons are never committed here; the repo holds verdicts, seconds and counts. The judge is told never to name a member of the public. Editorial notes (weekly candidate files, research and review material) live in a separate private repo.
- **Cost.** The judge runs through Claude Code on the editor's Claude plan, at no API charge. An API backend exists for anyone without one.

## Repo map

| Path | What it is |
| :--- | :--- |
| `beverly_ingest.mjs` | Finds new meeting recordings and files timestamped caption blocks in the vault |
| `beverly_agendas.mjs`, `beverly_landuse.mjs`, `beverly_legislature.mjs`, `beverly_archive.mjs` | Weekly watchers for agenda packets (with local OCR), early land-use signals on the city site, state bills naming Beverly and archived minutes |
| `digest_email.mjs` | Builds the weekly email from published feeds and saves it as a draft. It never sends. `--feature <slug>` does the same for a longer piece published outside the digest |
| `tools/editlog/` | Captures each issue's draft, published and final versions from the site's git history |
| `editlog/` | The captured issues, a summary table and `PROCESS.md`, which labels how each issue was made |
| `evals/numbers/` | The number check, the digest's declared math, triage and planted-error tests |
| `evals/judge/` | The model judge: prompts, labeling rounds, controls, runs and findings |
| `evals/weekly/` | One run report per issue: what each check found that week, what it changed, what it cost |
| `tools/smoke.mjs`, `tools/check_secrets.mjs` | The pre-change smoke check and the secret scan (also a pre-commit hook) |
| `tools/copy-review/` | The review-doc builder, the copy extractors (one per site) and the Gemini plain-language prompt |
| `CLAUDE.md` | The working rules every Claude Code session on this repo follows |

## Running it

Requires Node 20 or later. Ingest also needs `yt-dlp`; the agenda watcher needs Tesseract for scanned pages.

```bash
node tools/smoke.mjs                         # offline checks: secret scan and every unit test
node evals/numbers/run.mjs                   # number check on every captured issue
node evals/judge/judge.mjs --round 2         # judge a labeling round (needs the vault and Claude Code)
node evals/judge/agreement.mjs <run folder>  # score a judge run against the editor's labels
```

Most runners read the transcript vault on the editor's computer, so only the unit tests run in CI.

## License

The code is MIT licensed (see `LICENSE`). The digest's published issues are dedicated to the public domain under CC0 1.0, as detailed in the site's repo.

Solid lines are the weekly path. Dotted lines are the checks. The number check runs on the hidden draft
before publishing and never blocks it. The judge is scored on published issues; it is not yet part of the
weekly loop (see [EVALS.md](EVALS.md)).
