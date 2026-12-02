# Case study: a neutral civic digest, built with Claude, and the checks that keep it honest

I publish a weekly digest of what Beverly, Massachusetts's city boards discussed and decided. Claude
reads the week's recordings and documents and drafts it; I pick the stories, edit every issue and send
it. Every sentence about a meeting links to the second of the recording it comes from. It started as a
tool for me, became a product because people kept asking for it, and is now where I learn what to build
next. This is how it came about, the calls I made, what went wrong, and what I learned.

## How it started

I'd lived in Beverly for four years and kept hearing about things I cared about: a teacher strike, a
"structural budget deficit", and my daughter about to start kindergarten in the public schools. What I
could find was mostly social media, and most of it was arguing. At the same time I was learning Claude
Code and looking for problems of my own to point it at.

In May and June 2026 I tried to understand the deficit myself. City documents turned out to hold far
more than I expected, and I wrote a budget explainer from them. I shared it, and the response was
encouraging. A month later the council voted on the year's budget, and the online fight was mostly
about blaming people and projects. So I did a second piece: where the city's revenue and costs were each
growing, how the gap was closed, with the trash fee increase as one of the main tools, and the service
cuts that covered the rest. It is still the most-read thing I've written. It got the attention of a
couple of councilors and introduced me to other people using AI tools locally.

In September, when meetings started again, I didn't set out to build a digest. I wanted a way to know
what had happened each week without watching hours of local access TV. It worked for me, so I put a
week into making it readable. The first issue covered two weeks. I posted it in the local Facebook
groups, it got real traction, and I decided this was a product worth doing every week, as long as it
didn't eat my life. The first three or so issues were rough. Then I found a rhythm.

## Who it's for, and what neutral means

It's for any Beverly resident with fifteen minutes and a cup of coffee on a Monday. Even someone who
skims it should come away knowing what the topics are, so when a neighbor mentions one they think, "I
read something about that."

In practice the readers are mostly people already following town affairs closely. The format is part
of that: it's long, because it is the format I wanted. My first goal was to build real understanding for
myself, and going deep is how you learn to simplify cleanly. A reader told me the writing could be
simpler and the issue could use a shorter companion, and I think they're right. That's a next step.

Neutral, to me, means being as little of a filter as possible. Anything I write is a stand-in for what
happened. The best-informed reader would go to the recordings and documents themselves, but those are
hard to work with, so the digest is the way in. That means every claim sourced, more than one side of a
story when there is one, and what each side is claiming, with what the record shows, without a verdict.
People who care deeply about an issue will make the arguments; my job is the record and the way into it.
Neutral doesn't mean sterile. It does take work: word choice and the order things appear on the page can
tilt a reader without anyone saying anything false.

## How an issue gets made

Watchers gather the week's recordings, agenda packets, land-use filings and state bills. Claude writes a
candidates file listing possible stories with their sources. On Friday I pick the stories. Claude drafts
the issue, and the untouched draft is committed before I see it. I edit in rounds, publish on Monday, and
the email goes out as a draft I send myself. The [README](README.md) has the diagram.

An issue took me six to eight hours in the first few weeks, with a lot of rewriting, and the quality
still wasn't there. Now it's three to four. Most of the savings came from process, not tooling: planning
the issue before drafting instead of rushing to a draft, curating stories more carefully, and making sure
every meeting's sources were lined up so stories weren't half-built. I've put a good share of the saved
time back in: email sign-up, better video links, chart and visual styles, and a redesign of the site's
Beverly section around the digest.

## Decisions that shaped it

1. **Keep the timestamps.** An easy call. The first ingest flattened captions to prose; the rewrite keeps
   a timestamp per block, because a claim is only checkable if you can jump to the second it was said.
   Every eval in this repo depends on it.
2. **A person in the loop, and honest about it.** I don't make the AI the headline for readers; it would
   distract from the content, and most people don't have a clear picture of how AI is used anyway. But
   I'm glad to explain it, and the human part is what makes the digest better than tools that scrape
   transcripts and post the summaries. Someday the loop may need less of me. Not yet.
3. **Measure the judge against my labels, not a benchmark.** This is the first time I've done it, and I
   expect to revisit it as we learn what the labels do and don't capture.
4. **My attention is the budget.** The checks can put at most five items a week on my list. I'm not sure
   five is the right number. The point is discipline: the digest works because I can repeat it every
   week, and checks of unproven value that eat my time freely are how a side project burns out.
5. **Checks advise; they don't block.** I follow the news closely now, and in twelve issues I haven't come
   close to a serious mistake. The small ones readers have caught, we corrected. A gate can come for
   crisp failures once a check has earned it.
6. **Residents' names stay out.** People give their names at public comment and the recordings are
   public, and they should be. But I don't want to make it too easy to find what one person said and bring
   unwanted attention on them. Keeping them on the record without broadcasting them is a real distinction.

**Advocacy.** The digest made me more involved. When I find a root cause under a fight, such as a
constraint frustrating people on both sides, I sometimes write to a councilor or the mayor about it. I
also help residents find information for causes I don't always share, because nobody should be held back
by information that's hard to reach without these tools. None of that goes in the digest. I've disclosed
before and will whenever I'm directly involved in something it covers, and I'm moving the civic work to its own brand, apart from
my name, partly so the line between my views and the record stays clear. I gain nothing by bending the
record. It takes discipline anyway.

## What went wrong, and what caught it

From readers:

- **The missing reason.** We reported the Council was hiring a budget analyst but left out why, because
  nothing official said. A councilor pointed out that the hire was to replace a planned retirement, and
  that without it the search looked worse than it was. I ran a correction in the next issue.
- **One word that implied a cover-up.** An early issue said a meeting's minutes were "not in the public
  record." It should have said "not yet posted." A reader pointed out that the wording suggested a hidden
  meeting, which it wasn't. Corrected, and a lesson in how long minutes take to post.
- **A gap in the state's own data.** Outside the digest, I quoted state data showing Beverly had never
  voted on a tax override. A councilor corrected me in a meeting: the city voted on one in 2008. The state
  database is missing it. Primary sources have holes too.

From the checks (details in [EVALS.md](EVALS.md)):

- **A silent coverage gap.** The first ingest had no pattern for the Deficit Reduction Committee, so a core
  body's meetings were skipped without an error. Now any meeting it can't classify is held for review
  instead of dropped.
- **A rule that let a wrong number pass.** A 5% allowance for "about" accepted "about $4.36 million" for
  4,157,807. Planting errors on purpose exposed it.
- **An extractor bug.** A two-digit page cite slipped past the filter that sets aside sentences sourced to
  documents. Found when one turned up in a labeling round; fixed, with a test.
- **A prompt that didn't ship.** The judge's second version added two useful checks and one stricter rule.
  The checks worked; the rule turned fair summaries into flags. It fell below a bar set before the test, so
  the next version kept only what worked.
- **The model's own noise.** Running the same prompt twice on the same claims gave 75% and 70% agreement.
  Now every scored round gets two runs, and a gap smaller than that isn't a difference.
- **Missed news.** Two state bills about Beverly became law without the digest noticing. A State House
  watcher now catches bills that name the city.

## What surprised me

That I can't find anyone else doing this, at this depth. Plenty of civic tools read transcripts with AI,
but not many do it well.

That someone reaches out nearly every week: councilors, School Committee members, residents who care
about the town. In a few months it has changed what living here means to me.

And that people who hold firm positions no matter what the facts say still thank me for it, on more than
one side of an issue. Access to the details seems to be something everyone wants, whoever they are.

## How I work

This started as a personal project, but I ran it on instincts from my career.

**Put it out early and listen.** I didn't know I wanted to build a digest. The early explainers were
experiments, and the response told me people were missing careful, unbiased, data-driven writing about
the town. The digest was the version of that I could repeat.

**A rhythm is a learning engine.** Assemble on Friday, publish on Monday, follow the news and reader
comments during the week, meet someone for coffee on the quiet Friday. A fixed cycle gives me something
to learn from every week, and it's what led to the edit log, the checks and the judge.

**Credibility before growth.** The audience is small and already engaged, so the early work has gone into
quality and reputation, not reach, and into not over-building.

**Small bets, then invest.** I keep running small experiments (an explainer, a widget, a development map,
a change to curation) and invest in the ones that earn it. Google Analytics shows which sections and links
people use; at this size it's a signal, not proof.

**Where it goes next.** First, keep the core digest small and tight, cut the time it takes, and reinvest
what's saved. Second, reach: its own brand, its own social accounts, and shorter pieces cut from each
issue, all within the hours I have. Longer term, maybe other towns, either run by me or as a network of
local curators on a shared base. That would likely need funding, and it's a question, not a plan. I'm not
locked into any of it. Being this small means I can change direction every week, and that is the advantage
to use.
