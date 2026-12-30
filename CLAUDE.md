# CLAUDE.md: Beverly Meeting Digest

Project context for Claude Code sessions. Read this before writing code.

@research/CLAUDE.md

## What this is

The pipeline behind the Beverly Meeting Digest, a weekly, neutral summary of what Beverly,
Massachusetts's city boards discussed and decided. Issues are published on jameslaurenti.com (the
site repo, `jameslaurenti-com`) and sent as a Kit email.

This repo does the work around the writing:
- **Ingest.** Finds new BevCam meeting recordings and files their captions, with a timestamp per
  block, in the vault.
- **Watchers.** Agenda packets, land-use signals, State House bills that name Beverly, and the
  city's archived minutes.
- **Email.** Builds the weekly email from the site's published feeds and saves it as a Kit draft.
  It never sends.
- **Checks.** The edit log, the number check, the model judge and the weekly run report.

Drafting is a working session, not a script. Claude reads the week's sources and drafts; James
picks the stories, edits every issue and sends the email.

Two things live outside this repo:
- **The vault** (`BEVERLY_VAULT`), on James's computer: transcripts, agendas, packets and minutes.
- **`research/`**, a separate private repo checked out inside this folder: candidates files,
  editorial notes, review material and social drafts. It is in `.gitignore`, and the secret check
  refuses it even with `git add -f`. If it is present, `research/CLAUDE.md` (imported above) has
  its own rules.

The first design was modeled on the public Marblehead meeting digest
(`github.com/agbaber/marblehead`), for the neighboring town.

## Sources and constraints

- **Neutrality is the product.** No editorial language, no advocacy framing, and every number
  traces to a recording or a document. This is what makes a civic tool trustworthy.
- The source is the **BevCam Government** YouTube channel (`UCsloEZrieQqRUqra1diSk1w`). Meetings
  are **formerly-live streams**: YouTube makes auto-captions only after the broadcast ends and the
  video is processed, hours to about a day for a long meeting. Ingest treats "captions not ready
  yet" as a wait, not a failure.
- **Auto-captions exist** on every BevCam meeting checked (2026-09-11), as `en-orig` in `json3`,
  which carries a timestamp per word. Video appears about a day after the meeting, captions some
  hours later. A video posted for a future meeting has no caption track; that is what the waiting
  queue is for.
- **YouTube refuses caption downloads from data-center IPs** ("Sign in to confirm you're not a
  bot", HTTP 403). Listing and RSS work anywhere; the caption fetch runs on James's home computer,
  with a signed-in browser session (`BROWSER`) when YouTube asks for one. So the trigger could run
  in CI, and the fetch runs at home.
- **RSS is the trigger, not the transcript.** The channel feed lists new videos only, and holds
  only 15 entries, so don't let the poll go stale for weeks. Captions come from a separate yt-dlp
  fetch.
- **TLS on this machine.** Antivirus that inspects HTTPS reissues certificates from its own root.
  Windows and Node trust it; yt-dlp's bundled certifi does not, so it fails with
  `CERTIFICATE_VERIFY_FAILED`. The fix is `--compat-options no-certifi`, which makes yt-dlp use the
  system trust store. **Verification stays on. Never reach for `--no-check-certificates`.**
- **Titles vary more than you would guess.** `Beverly City Council Meeting 09/08/2026`,
  `School Committee: Reg. School Committee Meeting 09/09/2026 (hybrid with captions)`,
  `Beverly School Committee Special Meeting - Remote Only: 09-02-2026`. Slashes and hyphens both
  appear, and the date is sometimes after a colon.

## What's in this repo

- `beverly_ingest.mjs`. **The ingest.** RSS discovery → waiting-queue for streams still
  processing → yt-dlp json3 caption download → timecoded transcript filed into the vault as
  `YYYY-MM-DD_body-slug.md`. Raw caption files cache in `.ingest/captions/`; the queue is
  `.ingest/queue.json`. Runs `--dry-run` and `--backfill`. Vault path via `BEVERLY_VAULT`. If the
  feed fails (it 404'd and 500'd all evening on 2026-10-29), it lists the channel's streams and
  videos tabs with yt-dlp instead, keeping only recordings dated in the last 45 days. Note that
  `--dry-run` still writes newly discovered items to the queue.
- `beverly_legislature.mjs`. **Weekly State House watch.** Finds state bills that name Beverly
  (the Legislature's City/Town page for home rule petitions, plus a title search of the session's
  bill list via malegislature.gov's JSON API), follows redrafts, and reports new bills and new
  actions, with signing and chapter as the headline. Files
  `reference/legislature/YYYY-MM-DD_legislature.md` in the vault only when something is new; state
  is `.ingest/legislature.json`. Session number is read from the API, never hardcoded. Tests:
  `node --test beverly_legislature.test.mjs` (fixtures in `fixtures/legislature/`). Does not see
  laws that affect Beverly without naming it (local aid, Chapter 70, earmarks).
- `beverly_landuse.mjs`. **Weekly land-use watch**, for the candidates file's "Coming up".
  Projects show on the city site weeks before a hearing and months before minutes. Reports: pages
  newly listed under Projects / Development; edits to project, land-use and housing pages (from the
  page-edit feed, `RSSFeed.aspx?ModID=76`), with the files newly linked on them; new Document Center
  uploads by file name (walks ids forward, reading the 301 `Location` header, never the file);
  eCode360 New Laws stamps; and parcel lot-line edits as counts per `LAST_EDIT` date. Files
  `reference/land-use/YYYY-MM-DD_land-use.md` only when something is new; state is
  `.ingest/landuse.json`. Takes `--dry-run`, `--since`, `--from-id`, `--laws-file`. One pass is
  about 15 to 30 requests, 3 seconds apart, about a minute. Tests: `node --test
  beverly_landuse.test.mjs` (fixtures in `fixtures/landuse/`). **eCode360 answered with a
  Cloudflare bot check on 2026-10-23.** The script reports that and moves on; it does not work
  around it. Its parser was written from a hand-made sample, so check it against a page saved
  from a browser (`--laws-file`) before trusting it. File names are signals, not sources: open the
  document before writing anything.
- `beverly_agendas.mjs`. **Weekly agenda-and-packet watch.** Minutes lag council meetings by
  about five months, so the posted packet is the timely primary record. Finds new and revised
  agendas for City Council (Agenda Center category 49), Planning Board (16), ZBA (17), Deficit
  Reduction Committee (65), Conservation Commission (10), Open Space and Recreation Committee (21)
  and Parks and Recreation Commission (42, added 2026-11-13), plus the School Committee from the
  district's own site (beverlyschools.org, one page per school year; it is not on the Agenda
  Center). Beverly's Agenda Center has no separate packet link: the agenda file *is* the packet
  when backup is attached. Files `reference/<slug>/YYYY-MM-DD_<slug>_agenda.txt` (the agenda
  pages) and `_agenda-packet.txt` (the whole posting, only when it runs past the agenda), with a
  row per file in `reference/<slug>/agendas.tsv` (source URL, Posted/Amended time, pages, text
  method, mean OCR confidence). A second posting for one body and date takes a registry qualifier
  (`_special-agenda.txt`) or else its Agenda Center id (`_agenda-2978.txt`); never renamed, never
  overwrites a hand-filed file. The run's report, with order numbers and titles for Friday's
  candidates file, goes to `reference/agendas/YYYY-MM-DD_agendas.md` only when something is new (a
  second run that day adds a "Later run" section). Text comes from `tools/agendas/doc_text.py`: the
  PDF text layer where a page has one, otherwise Tesseract OCR at 300 dpi, locally, no Claude. A
  page that reads below 60% gets Tesseract's orientation check and is OCR'd again turned upright
  (sideways spreadsheets in school packets went from 48% to 74%); its marker says `turned 270°`.
  PDFs stay in `.ingest/agendas/files/` (pruned after 120 days); one of 2 MB or less is also copied
  to the vault. State is `.ingest/agendas.json`; a row is fetched again when its Posted/Amended
  time or title changes. The first run fetches the past 14 days on; later runs any unseen or
  revised row from the past 60 days. Takes `--dry-run` (lists, downloads nothing), `--since
  YYYY-MM-DD` (also fetches rows an earlier run only recorded as baseline), `--only <slug>`
  (repeatable). A pass with nothing new is about 30 s (requests 3 s apart); the 85-page Nov 9
  council packet took 95 s to OCR, and a full run that filed 10 postings (council, Planning Board,
  ZBA, DRC and three School Committee meetings, 166 pages) took 5 min. OCR is cached by file hash,
  so an amended listing whose PDF did not change is not OCR'd again. ZBA agendas are unnumbered
  paragraphs naming petitioners and their home addresses, so the report lists no items for them;
  open the file. Conservation Commission agendas are lettered lists of filings by site address and
  applicant, so the report withholds their items on purpose (`listItems: false` in `CATEGORIES`);
  the full text is still filed. The report opens with a **Watch list** (added 2026-11-16) naming
  any posting filed that run that mentions a `WATCH` term anywhere, agenda or backup: license plate
  readers, and an executive session under §21(a)(4) ("security personnel or devices"). It gives
  page numbers only, never a snippet. Tests: `node --test beverly_agendas.test.mjs` (fixtures in
  `fixtures/agendas/`). **Packets are private.** They carry residents' names, home addresses,
  abutter lists, appointees' contact details and applicants' details: the text stays in the vault,
  and none of that is ever quoted. **OCR'd numbers get checked against the page image before
  printing**: open the PDF at the page the text file's `=== page N ===` marker gives. Packet OCR
  averaged 81% on Nov 9 (tables, stamps and maps drag it down; the agenda pages were 86 to 94%),
  and digits and names can be wrong without looking wrong. The item list in the report is
  pattern-matched: a lead, not a source.
- `beverly_archive.mjs`. **The city's archived minutes, on demand** (added 2026-11-19).
  Beverly's Laserfiche WebLink server (`lfserver.beverlyma.gov`, repository BPL, root folder 9095)
  holds about 77 board folders with a subfolder per year: City Council and Planning Board from the
  mid-1990s, School Committee 1885-1888 and 1997 on, and bodies that no longer exist (Board of
  Aldermen, Town Meetings, the 1999 Charter Commission). `boards` lists them, `ls <slug|id>` lists
  a folder, `pull <slug|id> --years 2020-2026` files each document's page text to
  `reference/<slug>/archive/YYYY-MM-DD_<slug>_<kind>.txt` with a row in `archive.tsv` (folders
  with no registry slug go to `reference/laserfiche/<id>/`), and `find <text> [slug...]` searches
  what has been pulled. Text comes from the archive's own text layer, page by page; typed minutes
  and old scans read fine (OCR slips like "Standlev" happen), but the 2026 Council scans have none
  and are logged as `none`, not filed. The archive's own full-text search returned nothing on
  2026-11-19, so pull, then `find`. State is `.ingest/archive.json`; unchanged documents are
  skipped. One request a second; a Planning Board year takes a minute or two. **The
  certificate:** the city's `*.beverlyma.gov` certificate expired 2026-06-01 and HTTP redirects to
  HTTPS. James approved reading the archive anyway on 2026-11-19 by pinning that one leaf
  certificate (SHA-256 in the script): accepted only when expiry is its sole fault and it names
  the host, or when it verifies normally after a renewal. Never widen that into a general bypass.
  The vault's reference rules apply to the text: check OCR'd numbers and names against the page
  image (the `view` link) before printing, never quote residents' or applicants' home addresses,
  and attribute votes by name only when the minutes record a roll call. The `/weblink8` links on
  the city's site plan, special permit and OSRD pages serve a blank page. Tests: `node --test
  beverly_archive.test.mjs` (fixtures in `fixtures/archive/`).
- `digest_email.mjs`. **The weekly email.** Builds it from the site's published feeds
  (`feed.xml` for the issue, `stories.xml` for the stories), so it can only say what the published
  issue says, and saves it as a Kit broadcast draft. It never sends. `--dry-run` writes a preview
  to `.digest-email/`. `--feature <slug>` (added 2026-12-21) builds the same kind of draft for a
  feature published at `/beverly/<slug>`, from the page's title, description and "The short
  version" list; `--intro`, `--note`, `--subject` and `--preview` add or override lines. Tests:
  `node --test digest_email.test.mjs` (fixture in `fixtures/email/`).
- `tools/`. The smoke check and secret check, edit capture (`tools/editlog/`), the agenda OCR
  helper, and the copy-review tooling (`tools/copy-review/`: the review-doc builder, the issue
  copy extractor and the Gemini plain-language prompt).
- `evals/`. The number check, the model judge and the weekly run reports. See `evals/README.md`.

## Conventions

- Node 20+, ES modules (`.mjs`), built-in `fetch`. Keep ingest dependency-light (yt-dlp + Node
  stdlib).
- Secrets come from the environment or from key files in the folder above this repo, never
  committed. `tools/check_secrets.mjs` is the check (key shapes, the Kit key's exact value,
  assessor owner fields, the private folders); the pre-commit hook runs it on what is staged.

## Working in git

- This repo is public on GitHub. `main` holds what runs. Every change goes on its own branch and
  gets a pull request using `.github/pull_request_template.md`, written so someone outside the
  project can follow it. Main is not locked (James's call: PRs are a convention, not enforced), so
  never commit to `main` directly. Push branches and open PRs only with James's OK.
- **Everything committed here is public, and so are PR titles, PR descriptions and the weekly run
  reports.** Keep out of all of them: private people's names and addresses, anything from a
  private email or conversation, James's own views or stakes in a story, and anything copied from
  `research/`. When a note needs any of that, it goes in `research/`.
- Once per clone: `git config core.hooksPath .githooks` turns on the pre-commit secret check.
- `node tools/smoke.mjs` before and after each change (`--network` adds the email and ingest dry
  runs). It compares with the previous run and exits 1 on any failure. The watchers are left out on
  purpose: their fixture tests cover parsing, and live passes hit city sites.
- Not committed (`.gitignore`): run caches, PDFs, zips, local settings, and the private folders
  `research/` and `handoff/`.

## Edit capture

Every issue's machine draft and what James published are compared, so the evals have labeled data
and the drafts can get better where he keeps fixing them. `node tools/editlog/capture.mjs <slug>`
reads three versions from the site repo's git history (draft, published, final) and writes
`editlog/<slug>/` (story text per version, `diff.json`, a readable `diff.md`) plus
`editlog/summary.md`, one row per issue. It only reads the site repo. `--all` redoes every issue.

**Two site repos.** An issue published on jameslaurenti.com is read from `jameslaurentiweb`, also
after its copy moved to insidebeverly.com. Every other edition is read from `insidebeverly`, where a
draft is the folder `app/experiments/<slug>/` and publishing moves it to `content/issues/<slug>/`.
Both sit next to this repo (`SITE_REPO` and `NEW_SITE_REPO` point elsewhere). Editions there are read
by `tools/editlog/edition.mjs`, with the MDX parser from that repo's `node_modules`, so run
`npm install` there first. It stops at a component it doesn't know: add how it reads as words to
`PARTS` in that file.

**Redactions.** A draft can hold something the editor cut that shouldn't be republished here, like
a private person's name or a sensitive detail. Add it to `research/editlog-redactions.json`
(`[{ "slug", "find", "replace" }]`) and re-run the capture; the list is applied to every version,
so `--all` never restores it. Check each new issue's `draft.json` for this before committing it.

The metric only compares like with like when the process holds still, and the process has been
changing while James works out how to make the digest (P1 to P4 in `editlog/PROCESS.md`). Weekly
rules, from issue 12:
- **Commit the hidden draft the moment it is written, before James reads it and before any review
  doc or edit file is built from it**, in its own site-repo commit titled `Issue N draft: hidden
  review copy under /experiments`. The capture treats that first commit as the draft. The capture
  copies the draft's text into this repo, which is public, so the draft gets a privacy pass before
  that commit: no private person named, nothing from a private source.
- **On Inside Beverly, editions go by date**, so the titles start `Feb 1 edition` in place of
  `Issue N`: `Feb 1 edition draft: ...`, `Feb 1 edition Gemini pass: ...`. The capture finds the
  Gemini pass by that title.
- **Commit each round of James's edits once applied**, titled `Issue N round K: <what changed>`.
- **From issue 13 (P4 trial), the Gemini pass comes before James reads anything.** After the draft
  commit and the review doc, James runs Gemini on the doc with
  `tools/copy-review/gemini-pass-prompt.md`; Claude checks every change against the sources and
  house rules, then commits `Issue N Gemini pass: plain-language rewrite, checked`. The file has
  the steps and the check.
- **Build the review doc's text** with `node tools/copy-review/extract_edition_copy.mjs <site
  repo>/app/experiments/<slug> <tabs.json>`, straight from the edition's files. (A draft on
  jameslaurenti.com still goes through `extract_issue_copy.py` and its rendered page.)
  `build_doc_requests.py` takes either one's output.
- **Save the review material** (copy-review README, baseline, any generated edit file) in
  `research/copy-review/` under the issue's date.
- **A new technique gets a new process label in `editlog/PROCESS.md` before the issue it is first
  used on**: what changes and what it should do to the metric. One change at a time where
  practical. Ask James which label a new issue gets when drafting starts.
- **On Monday after publishing, run the capture for the issue**, set its `process` (and any caveat)
  in `editlog/notes.json`, and commit `editlog/<slug>/` with the week's other changes.

What the change rate does and does not mean: it counts words, not judgment. A high rate can mean
weak drafts, new reporting James added, or late news; a low one can mean good drafts or a short
review. Read `diff.md` before drawing conclusions from the number.

## Numbers the digest calculates

House rule (James): obvious math, adding or subtracting at most three numbers the story shows,
needs no label. Any other number the digest calculates (an input the reader can't see, a
percentage of something, a projection) must say it is the digest's arithmetic in its paragraph,
e.g. "The net is the digest's arithmetic from Perry's totals."

- **While drafting or applying edits, write a note for every number the digest calculates** in
  `evals/numbers/derivations/<slug>.json`: the number as written, the formula, and a source for any
  input the story doesn't show. See `evals/README.md`.
- **Before publishing, run the number check on the hidden draft** (advisory, nothing blocks
  publishing): `node evals/numbers/run.mjs --page <site repo>/app/experiments/<slug> --slug <slug>`
  (for a draft on jameslaurenti.com, `.../beverly-digest-<slug>/page.tsx`).
  Fix the "Claude to fix" list yourself; show James only the "Needs James" list (budget: 5).
- **After publishing**, with the edit capture: `node evals/numbers/run.mjs` and, now and then,
  `node evals/numbers/seed.mjs` to recheck recall.

## What people said: the quote-context check

A quote can be word for word and still mislead: a pointed line can stand in for a narrower argument,
or an aside can read as the speaker's position. James has caught this in most issues since issue 9,
including issue 13's superintendent paragraph. From issue 14 the check runs each week:
- **After the draft commit, before the review doc:**
  `node evals/quotes/run.mjs --page <site repo>/app/experiments/<slug> --slug <slug>`
  (for a draft on jameslaurenti.com, `.../beverly-digest-<slug>/page.tsx`).
  A blind reader sees only the captions and writes down what the speaker argued; a second call
  compares that with the paragraph. See `evals/README.md`.
- **Claude to fix:** check each suggestion against the recording yourself before changing the copy,
  then commit the fixes in the site repo as `Issue N quote check: <what changed>`. **Needs James:**
  show him those, with the blind read, and change nothing until he decides. **Check by hand:** open
  the letter or article for each listed quote.
- **Run it again before publishing**, next to the number check, since the Gemini pass and edit
  rounds can reframe a quote. Advisory: nothing blocks publishing.
- The check pushes both ways: it flags copy that softens a speaker as well as copy that sharpens
  them. Neither direction is the safe one. Its verdicts are leads until James has labeled a sample.
- Record what it flagged and what changed in the weekly run report. The report and traces stay in
  `.quotes/` (they paraphrase the recording); only labels are committed.

## Weekly run report

Every issue gets a run report, `evals/weekly/<slug>_issue-N.md`, separate from the issue and the
candidates file (James, Nov 26). It records what each step and check did that week, what it found,
what changed in the copy because of it, what broke, and James's minutes. It is the record of whether
the checks earn their time, so a week where a check found nothing is still written down. It is
public, so it names no private people and carries nothing from `research/` beyond a file name.
- Start it alongside the candidates file, from the previous week's headings.
- Fill each row at its checkpoint: draft commit, quote-context check, derivations, pre-publish
  number and quote checks, each edit round, publish, Monday capture, post-publish number check,
  corrections.
- Ask James for his minutes; never estimate them. Write the verdict once the issue is out.
- Commit it on Monday with the week's other changes.
- **Don't run the judge on an issue until round 3 is drawn and labeled.** Issues published after
  Nov 25, 2026 are round 3's pool, and James labels blind.
