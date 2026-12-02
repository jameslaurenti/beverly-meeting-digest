#!/usr/bin/env node
/**
 * beverly_legislature.mjs — weekly watch on state bills that name Beverly.
 *
 * The digest's other source is BevCam, which only sees local meetings. Two home rule
 * petitions were signed into law in Sept–Oct 2026 without the digest noticing: the police
 * chief's age extension (H.5248, Chapter 218) and the fire alarm operators' retirement
 * group (S.1876, Chapter 233). This closes that gap for bills that name the city.
 *
 * WHERE BILLS COME FROM
 *   1. The Legislature's City/Town page, Beverly's section: every bill filed with local
 *      approval (a home rule petition). One static page, parsed by its markup.
 *   2. The session's full bill list from the Legislature's API, filtered to titles that
 *      say "Beverly". This catches bills filed without local approval, such as the
 *      Beverly Regional Airport noise bills (H.3713, redrafted as H.5278).
 *   A bill that "accompanied a new draft" is followed to the new bill number.
 *
 * WHAT IT REPORTS
 *   New bills, and new actions on tracked bills since the last run. Signing (with chapter
 *   number and link), enactment, vetoes and returns with amendment are headline events;
 *   hearings and extensions are listed as minor. When a session ends, every tracked bill
 *   that was never signed is reported once as having died with it.
 *
 * WHAT IT DOES NOT DO
 *   It does not describe what a bill does. The digest's rule is to describe a bill from
 *   its text, in one or two plain sentences, and that is a writer's job. The report
 *   carries the text (the enacted chapter for signed bills, the filed text otherwise)
 *   so the description can be written from it.
 *   It does not see state laws that move Beverly's money without naming the city: local
 *   aid, Chapter 70, budget earmarks. Those need a separate watch.
 *
 * OUTPUT
 *   <vault>/reference/legislature/YYYY-MM-DD_legislature.md, only when there is
 *   something to report. State between runs: .ingest/legislature.json.
 *
 * USAGE
 *   node beverly_legislature.mjs                     # one weekly pass
 *   node beverly_legislature.mjs --dry-run           # print the report, write nothing
 *   node beverly_legislature.mjs --since 2026-09-15  # also report actions on or after a date
 *   node beverly_legislature.mjs --session 194       # override the current session
 *   node --test beverly_legislature.test.mjs         # fixture tests, no network
 *
 * The first run with no saved state records what exists as the baseline and reports only
 * which bills it is now tracking, unless --since asks for history.
 *
 * REQUIREMENTS
 *   Node 18+. No other dependencies; it does not need a home network.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/* ── Config ─────────────────────────────────────────────────────────── */

const SITE = 'https://malegislature.gov';
const CITY = 'Beverly';
const VAULT = process.env.BEVERLY_VAULT ||
  join(process.env.USERPROFILE || process.env.HOME || '.',
       'Documents', 'my_google_drive_vault', 'beverly_vault');
const OUT_DIR = join(VAULT, 'reference', 'legislature');
const WORK = join(process.cwd(), '.ingest');
const STATE_FILE = join(WORK, 'legislature.json');

const flag = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

/* ── Pure helpers (exported for tests) ──────────────────────────────── */

/** The session the Legislature marks "(Current)"; the highest number if none is marked. */
function currentSession(courts) {
  const marked = courts.find((c) => /\(current\)/i.test(c.Name));
  return marked ? marked.Number : Math.max(...courts.map((c) => c.Number));
}

/** Bills in one city's section of the City/Town page, as { session, bill }. */
function cityTownBills(html, city = CITY) {
  const start = html.indexOf(`data-cityname="${city}"`);
  if (start < 0) return [];
  const next = html.indexOf('data-cityname="', start + 1);
  const section = html.slice(start, next < 0 ? undefined : next);
  const seen = new Set();
  const out = [];
  for (const m of section.matchAll(/href="\/Bills\/(\d+)\/([A-Z]+\d+)"/g)) {
    const key = `${m[1]}/${m[2]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ session: Number(m[1]), bill: m[2] });
  }
  return out;
}

/** Bills in the session list whose title names the city. */
function titleBills(docs, city = CITY) {
  const re = new RegExp(`\\b${city}\\b`, 'i');
  return docs.filter((d) => re.test(d.Title || '')).map((d) => d.BillNumber);
}

/** "Accompanied a new draft, see H5278" → "H5278". */
function redraftTarget(actions) {
  for (const a of actions) {
    const m = (a.Action || '').match(/new draft,?\s+see\s+([HS]\d+)/i);
    if (m) return m[1].toUpperCase();
  }
  return null;
}

/** Identity of an action. Text plus date and branch, not a count: actions get stricken. */
const actionKey = (a) => `${a.Date}|${a.Branch}|${(a.Action || '').trim()}`;

/** What kind of event an action is. Headline kinds lead the report. */
function classifyAction(text) {
  const t = (text || '').trim();
  const signed = t.match(/signed by the governor,\s*chapter\s+(\d+)\s+of the acts of\s+(\d{4})/i);
  if (signed) return { kind: 'signed', chapter: Number(signed[1]), year: Number(signed[2]) };
  if (/\bveto/i.test(t)) return { kind: 'vetoed' };
  if (/returned.*amendment/i.test(t)) return { kind: 'returned' };
  if (/^enacted\b/i.test(t)) return { kind: 'enacted' };
  if (/new draft/i.test(t)) return { kind: 'redraft' };
  return { kind: 'minor' };
}
const HEADLINE = new Set(['signed', 'vetoed', 'returned', 'enacted', 'redraft']);

const historyUrl = (session, bill) => `${SITE}/Bills/${session}/${bill}/BillHistory`;
const chapterUrl = (year, chapter) => `${SITE}/Laws/SessionLaws/Acts/${year}/Chapter${chapter}`;
const shortBill = (bill) => bill.replace(/^([HS])(\d+)$/, '$1.$2');
const day = (iso) => String(iso).slice(0, 10);

/** The enacted text from a session law page: SECTION 1 through "Approved, <date>." */
function chapterText(html) {
  const a = html.indexOf('SECTION 1');
  if (a < 0) return null;
  const end = html.indexOf('Approved,', a);
  const raw = html.slice(a, end < 0 ? a + 8000 : html.indexOf('<', end + 9));
  return raw
    .replace(/<\/p>\s*/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .split('\n').map((l) => l.trim()).filter(Boolean).join('\n\n');
}

/* ── One pass ───────────────────────────────────────────────────────── */

/**
 * One weekly pass. `source` does the fetching (the network in main, fixtures in tests),
 * so everything here is testable. Returns the report items and the new state; writes
 * nothing.
 */
async function run({ source, state = {}, since = null, session = null }) {
  const current = session ?? currentSession(await source.json('/api/GeneralCourts/Documents'));
  const items = [];
  const bills = { ...(state.bills || {}) };

  // Session rollover: anything tracked from an earlier session that was never signed died
  // when that session ended. Report it once, then stop tracking it.
  for (const [key, b] of Object.entries(bills)) {
    if (b.session < current) {
      if (b.status !== 'signed') {
        items.push({ ...b, key, event: 'died', actions: [] });
      }
      delete bills[key];
    }
  }

  // Discovery.
  const found = new Map();
  for (const { session: s, bill } of cityTownBills(await source.text('/Bills/CityTown'))) {
    if (s === current) found.set(bill, 'local approval');
  }
  for (const bill of titleBills(await source.json(`/api/GeneralCourts/${current}/Documents`))) {
    if (!found.has(bill)) found.set(bill, 'title names Beverly');
  }
  for (const b of Object.values(bills)) if (!found.has(b.bill)) found.set(b.bill, b.via);

  const baseline = !state.bills && !since;
  const queue = [...found.entries()];
  const done = new Set();
  while (queue.length) {
    const [bill, via] = queue.shift();
    if (done.has(bill)) continue;
    done.add(bill);
    const key = `${current}/${bill}`;
    const doc = await source.json(`/api/GeneralCourts/${current}/Documents/${bill}`);
    const actions = await source.json(`/api/GeneralCourts/${current}/Documents/${bill}/DocumentHistoryActions`);
    const prev = bills[key];
    const seen = new Set(prev?.seen || []);

    const fresh = actions
      .filter((a) => !a.IsStricken)
      .filter((a) => (since ? day(a.Date) >= since || (!seen.has(actionKey(a)) && prev) : !seen.has(actionKey(a))))
      .map((a) => ({ date: day(a.Date), branch: a.Branch, action: a.Action.trim(), ...classifyAction(a.Action) }));

    const signedAct = actions.map((a) => classifyAction(a.Action)).find((c) => c.kind === 'signed');
    const record = {
      session: current,
      bill,
      via,
      title: doc.Title,
      sponsor: doc.PrimarySponsor?.Name || null,
      jointSponsor: doc.JointSponsor?.Name || null,
      localApproval: /local approval received/i.test(doc.Pinslip || ''),
      status: signedAct ? 'signed' : 'pending',
      chapter: signedAct ? { number: signedAct.chapter, year: signedAct.year } : null,
      firstSeen: prev?.firstSeen || new Date().toISOString().slice(0, 10),
      seen: actions.map(actionKey),
    };
    bills[key] = record;

    const isNew = !prev;
    if (baseline) {
      items.push({ ...record, key, event: 'tracking', actions: [] });
    } else if (isNew || fresh.length) {
      let text = doc.DocumentText || null;
      let textKind = 'filed';
      if (signedAct && fresh.some((f) => f.kind === 'signed')) {
        const enacted = chapterText(await source.text(
          chapterUrl(signedAct.year, signedAct.chapter).replace(SITE, '')));
        if (enacted) { text = enacted; textKind = 'enacted'; }
      }
      items.push({ ...record, key, event: isNew ? 'new' : 'update', actions: fresh, text, textKind });
    }

    const next = redraftTarget(actions);
    if (next && !done.has(next)) queue.push([next, `redraft of ${bill}`]);
  }

  return { items, state: { session: current, bills, lastRun: new Date().toISOString() } };
}

/* ── Report ─────────────────────────────────────────────────────────── */

const RANK = { signed: 0, vetoed: 1, returned: 2, enacted: 3, redraft: 4, minor: 5 };

function renderReport(items, { runDate, since }) {
  const lead = (it) => Math.min(...it.actions.map((a) => RANK[a.kind] ?? 9), it.event === 'new' ? 4.5 : 9);
  const sorted = [...items].sort((a, b) => lead(a) - lead(b));
  const out = [
    '---',
    `date: ${runDate}`,
    'source: Massachusetts Legislature (malegislature.gov), City/Town page and API',
    `retrieved: ${runDate}`,
    since ? `since: ${since}` : null,
    'review_status: unreviewed',
    'processing: "filed by beverly_legislature.mjs. Bill text and actions are verbatim from the Legislature. The plain-language description is written by hand, from the text, before anything is published."',
    '---',
    '',
    `# State bills naming Beverly, as of ${runDate}`,
    '',
  ].filter((l) => l !== null);

  for (const it of sorted) {
    const name = `${shortBill(it.bill)}: ${it.title}`;
    const head = {
      died: `Died at the end of the ${it.session}th session, never signed`,
      tracking: 'Now tracking',
      new: 'New bill',
      update: 'New actions',
    }[it.event];
    out.push(`## ${name}`, '', `**${head}.** Session ${it.session}. Found via ${it.via}.` +
      (it.localApproval ? ' Filed with local approval (home rule petition).' : ''));
    const sponsors = [it.sponsor, it.jointSponsor].filter(Boolean);
    if (sponsors.length) out.push(`Sponsors: ${sponsors.join(', ')}.`);
    if (it.chapter) {
      out.push(`**Law: Chapter ${it.chapter.number} of the Acts of ${it.chapter.year}.** ` +
        chapterUrl(it.chapter.year, it.chapter.number));
    }
    out.push(`History: ${historyUrl(it.session, it.bill)}`, '');
    const headline = it.actions.filter((a) => HEADLINE.has(a.kind));
    const minor = it.actions.filter((a) => !HEADLINE.has(a.kind));
    for (const a of headline) out.push(`- **${a.date} · ${a.branch}:** ${a.action}`);
    for (const a of minor) out.push(`- ${a.date} · ${a.branch}: ${a.action}`);
    if (it.actions.length) out.push('');
    out.push('What it does (write from the text, one or two plain sentences): _to write_', '');
    if (it.text) {
      out.push(`<details><summary>${it.textKind === 'enacted' ? 'Enacted text' : 'Text as filed'}</summary>`,
        '', it.text.trim(), '', '</details>', '');
    }
  }
  out.push('---', '', 'Not covered: state laws that affect Beverly without naming it, such as local aid, Chapter 70 and budget earmarks.', '');
  return out.join('\n');
}

/* ── Main ───────────────────────────────────────────────────────────── */

const network = {
  async get(path) {
    const url = path.startsWith('http') ? path : `${SITE}${path}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'beverly-meeting-digest/1.0 (weekly civic digest)' },
      signal: AbortSignal.timeout(120000),
    });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res;
  },
  async json(path) { return (await this.get(path)).json(); },
  async text(path) { return (await this.get(path)).text(); },
};

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const since = flag('since') || null;
  const session = flag('session') ? Number(flag('session')) : null;
  const state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {};

  const { items, state: next } = await run({ source: network, state, since, session });
  const runDate = new Date().toISOString().slice(0, 10);

  for (const it of items) {
    const top = it.actions.find((a) => HEADLINE.has(a.kind));
    console.log(`  ${it.event.padEnd(8)} ${shortBill(it.bill).padEnd(8)} ${top ? top.action : it.title}`);
  }
  if (!items.length) console.log('  nothing new');

  const report = items.length ? renderReport(items, { runDate, since }) : null;
  if (dryRun) {
    if (report) console.log(`\n${report}`);
    console.log('\nDry run: no report filed, state not saved.');
    return;
  }
  mkdirSync(WORK, { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(next, null, 2));
  if (report) {
    mkdirSync(OUT_DIR, { recursive: true });
    const path = join(OUT_DIR, `${runDate}_legislature.md`);
    writeFileSync(path, report);
    console.log(`\nFiled ${path}`);
  }
}

export {
  actionKey, chapterText, chapterUrl, cityTownBills, classifyAction, currentSession,
  historyUrl, redraftTarget, renderReport, run, titleBills,
};

const isMain = process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
