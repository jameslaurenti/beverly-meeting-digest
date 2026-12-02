#!/usr/bin/env node
/**
 * beverly_agendas.mjs — weekly agenda-and-packet watch.
 *
 * Minutes lag council meetings by about five months, so the posted agenda packet is the
 * timely primary record: the orders by number and title, the mayor's cover letters, the
 * committee reports. This step finds new and revised agendas, downloads them, and files
 * their text in the vault, so a story can be checked against the packet with a grep
 * instead of reading 85 scanned pages as images.
 *
 * WHERE AGENDAS COME FROM (checked 2026-11-12)
 *   1. The city's Agenda Center. One POST per category and year to
 *      /AgendaCenter/UpdateCategoryList returns that category's rows (the landing page only
 *      carries a few categories expanded). Each row has the meeting date, a "Posted" or
 *      "Amended" time, the title, and /AgendaCenter/ViewFile/Agenda/_MMDDYYYY-ID. There is
 *      no separate packet link in Beverly's Agenda Center: the agenda file IS the packet when
 *      backup is attached (the Nov 9 council file is 85 scanned pages, agenda on pages 1-2).
 *      Dates collide across categories (_09082026-2886 is the Council on Aging), so rows are
 *      only ever read per category, and the id is the identity, never the date.
 *   2. The school district's site (Edlio), not the Agenda Center: one page per school year
 *      ("2026-27 Agendas & Minutes"), each file titled "YYYY MM DD <what>". Agendas, minutes
 *      and supporting documents are separate files, some .docx. A revision is a new file
 *      (often "-REVISED"); the upload date is in the file URL.
 *
 * WHAT IT FILES
 *   <vault>/reference/<slug>/YYYY-MM-DD_<slug>_agenda.txt          the agenda pages
 *   <vault>/reference/<slug>/YYYY-MM-DD_<slug>_agenda-packet.txt   the whole posted file
 *   <vault>/reference/<slug>/agendas.tsv                           one row per file
 *   <vault>/reference/agendas/YYYY-MM-DD_agendas.md                the run's report, if new
 *   The packet file is written only when the posting has pages beyond the agenda. Slugs are
 *   the vault registry's. A second agenda for one body on one date takes a registry qualifier
 *   (`_cotw-agenda.txt`, `_special-agenda.txt`), or failing that the Agenda Center id
 *   (`_agenda-2978.txt`, like the minutes' `minutes-<id>`). Files are never renamed.
 *   PDFs stay in .ingest/agendas/files/ (pruned after 120 days); one of 2 MB or less is also
 *   copied next to its text.
 *
 * TEXT
 *   tools/agendas/doc_text.py (Python, PyMuPDF + Tesseract 5.4): each page keeps its text
 *   layer when it has one; pages without one are OCR'd locally at 300 dpi. No API, no Claude.
 *   The manifest records the method and the mean OCR confidence per file. OCR digits and
 *   names can be wrong without looking wrong: check them against the page image before
 *   printing anything.
 *
 * PRIVACY
 *   Packets carry residents' names, home addresses, abutter lists, appointees' contact
 *   details and applicants' details. The text stays in the private vault. Never quote those.
 *   The Conservation Commission's agendas are lists of filings by site address and applicant,
 *   so the run report lists no items for them (`listItems: false`); the text is still filed.
 *
 * WATCH LIST
 *   The report opens with a "Watch list" section when a posting filed this run names a
 *   watched term (WATCH: Flock and license plate readers; an executive session under
 *   §21(a)(4), security personnel or devices), anywhere in the agenda or the backup. Page
 *   numbers only, never a snippet. A lead: OCR can mangle a word and hide a hit.
 *
 * STATE
 *   .ingest/agendas.json. A row is fetched again when its Posted/Amended time or title
 *   changes; a school group when its set of files changes. The first run fetches meetings
 *   from the past 14 days on and records older rows as the baseline. Later runs fetch any
 *   unseen or revised row from the past 60 days on. A failed download is retried next run.
 *
 * USAGE
 *   node beverly_agendas.mjs                     # one weekly pass
 *   node beverly_agendas.mjs --dry-run           # list what would be fetched; write nothing
 *   node beverly_agendas.mjs --since 2026-10-01  # fetch meetings on or after a date
 *   node beverly_agendas.mjs --only city-council # one body (repeatable)
 *   node --test beverly_agendas.test.mjs         # fixture tests, no network
 *
 * REQUIREMENTS
 *   Node 18+, Python with PyMuPDF, Tesseract at C:\Program Files\Tesseract-OCR (override with
 *   TESSERACT; Python with PYTHON). Does not need a home network.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/* ── Config ─────────────────────────────────────────────────────────── */

const SITE = 'https://www.beverlyma.gov';
const LIST_URL = `${SITE}/AgendaCenter/UpdateCategoryList`;
/** Agenda Center categories watched, with the vault registry slug each files under. */
const CATEGORIES = [
  { cat: 49, slug: 'city-council', name: 'City Council', own: /city\s+council/gi },
  { cat: 16, slug: 'planning-board', name: 'Planning Board', own: /planning\s+board/gi },
  { cat: 17, slug: 'zoning-board-of-appeals', name: 'Zoning Board of Appeals', own: /zoning\s+board\s+of\s+appeals/gi },
  { cat: 65, slug: 'deficit-reduction-committee', name: 'Deficit Reduction Committee', own: /deficit\s+reduction\s+committee/gi },
  // ConCom agendas are lists of filings by site address and applicant, many of them homeowners:
  // the report lists no items for it (listItems: false). The text is still filed.
  { cat: 10, slug: 'conservation-commission', name: 'Conservation Commission', own: /conservation\s+commission/gi, listItems: false },
  // `own` must take in "Committee", or isMainMeeting() reads every OSRC agenda as a committee's.
  { cat: 21, slug: 'open-space-recreation', name: 'Open Space and Recreation Committee', own: /open\s+space\s+(?:and|&)\s+recreation\s+committee/gi },
  // Some titles drop "Commission" ("Parks and Recreation Meeting Agenda").
  { cat: 42, slug: 'parks-and-recreation', name: 'Parks and Recreation Commission', own: /parks\s+(?:and|&)\s+recreation(?:\s+commission)?/gi },
];
const SCHOOL = {
  slug: 'school-committee',
  name: 'School Committee',
  index: 'https://www.beverlyschools.org/apps/pages/index.jsp?uREC_ID=2083160&type=d&pREC_ID=2133568',
};
const FIRST_RUN_DAYS = 14;  // the first run fetches meetings this recent; older rows are baseline
const WINDOW_DAYS = 60;     // later runs fetch unseen or revised rows this recent
const KEEP_PDF_DAYS = 120;  // cached PDFs older than this (by meeting date) are deleted
const SMALL_PDF = 2 * 1024 * 1024;  // copied into the vault at or under this size
const SHORT_POSTING = 6;    // a posting this short with no end marker is all agenda
const DELAY_MS = 3000;      // between requests
const USER_AGENT = 'beverly-meeting-digest/1.0 (weekly civic digest; +https://www.jameslaurenti.com/beverly/digest)';
const HERE = dirname(fileURLToPath(import.meta.url));
const VAULT = process.env.BEVERLY_VAULT ||
  join(process.env.USERPROFILE || process.env.HOME || '.',
       'Documents', 'my_google_drive_vault', 'beverly_vault');
const WORK = join(process.cwd(), '.ingest');
const STATE_FILE = join(WORK, 'agendas.json');
const CACHE = join(WORK, 'agendas');

/** Registry qualifiers (vault CLAUDE.md), first match wins. */
const QUALIFIERS = [
  { q: 'cisl', re: /\bCISL\b|curriculum/i, body: 'school-committee' },
  { q: 'finance-facilities', re: /\bF\s*&\s*F\b|finance\s*(?:&|and)\s*facilities/i, body: 'school-committee' },
  { q: 'policy-review', re: /policy/i, body: 'school-committee' },
  { q: 'negotiations', re: /negotiation/i, body: 'school-committee' },
  { q: 'cotw', re: /\bCOTW\b|committee\s+of\s+the\s+whole/i },
  { q: 'public-hearing', re: /public\s+hearing/i },
  { q: 'special', re: /\bspecial\b/i },
];

/* ── Pure helpers (exported for tests) ──────────────────────────────── */

const MONTHS = { January: 1, February: 2, March: 3, April: 4, May: 5, June: 6, July: 7,
  August: 8, September: 9, October: 10, November: 11, December: 12 };
const pad = (n) => String(n).padStart(2, '0');
const localDay = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function decode(s) {
  return String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&nbsp;|&thinsp;/g, ' ').replace(/&mdash;/g, '-').replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&apos;|&rsquo;|&lsquo;/g, "'")
    .replace(/&amp;/g, '&');
}
const clean = (html) => decode(String(html).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** "Posted <abbr title="November">Nov</abbr> 5, 2026 1:08 PM" → { kind, at: '2026-11-05 13:08' }. */
function parseStamp(html) {
  const m = String(html).match(/(Posted|Amended)\s*<abbr title="(\w+)">\w+\.?<\/abbr>\s*(\d{1,2}),\s*(\d{4})\s+(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!m || !MONTHS[m[2]]) return null;
  let h = Number(m[5]) % 12;
  if (/pm/i.test(m[7])) h += 12;
  return { kind: m[1], at: `${m[4]}-${pad(MONTHS[m[2]])}-${pad(m[3])} ${pad(h)}:${m[6]}` };
}

/**
 * Rows of one Agenda Center category listing, as
 * { id, key, date, title, stamp: { kind, at }, url, revised }.
 */
function parseCategoryList(html) {
  const rows = [];
  for (const m of String(html).matchAll(/<tr\b[^>]*class="catAgendaRow"[^>]*>([\s\S]*?)<\/tr>/g)) {
    const row = m[1];
    const link = row.match(/<a\b[^>]*href="(\/AgendaCenter\/ViewFile\/Agenda\/_(\d{2})(\d{2})(\d{4})-(\d+))"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    const [, href, mm, dd, yyyy, id, text] = link;
    rows.push({
      id: Number(id),
      key: `_${mm}${dd}${yyyy}-${id}`,
      date: `${yyyy}-${mm}-${dd}`,
      title: clean(text).replace(/\s*\(PDF\)\s*$/i, ''),
      stamp: parseStamp(row),
      url: SITE + href,
      revised: /\/AgendaCenter\/PreviousVersions\//.test(row),
    });
  }
  return rows;
}

/** School year pages linked from the district's index page, newest first, as { start, url }. */
function schoolYearPages(html) {
  const out = new Map();
  for (const m of String(html).matchAll(/<a\b[^>]*href="([^"]*pREC_ID=\d+[^"]*)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const y = clean(m[2]).match(/^(\d{4})-\d{2}\s+Agendas/i);
    if (!y) continue;
    const url = new URL(decode(m[1]), 'https://www.beverlyschools.org').href;
    out.set(Number(y[1]), url);
  }
  return [...out].sort((a, b) => b[0] - a[0]).map(([start, url]) => ({ start, url }));
}

/** What a school file is, from its title. */
function schoolKind(title) {
  if (/minutes/i.test(title)) return 'minutes';
  if (/supporting|presentation|report|document|budget|slides|memo/i.test(title)) return 'support';
  if (/agenda|meeting/i.test(title)) return 'agenda';
  return 'support';
}

/** Files on a school year page, as { date, title, url, uploaded, kind, ext }. */
function parseSchoolFiles(html) {
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*href="(https:\/\/\d+\.files\.edl\.io\/[^"]+\.(pdf|docx))"[^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of String(html).matchAll(re)) {
    const title = clean(m[3]);
    const d = title.match(/^(\d{4})\s+(\d{2})\s+(\d{2})\s+(.+)$/);
    if (!d || seen.has(m[1])) continue;
    seen.add(m[1]);
    const up = m[1].match(/files\.edl\.io\/[0-9a-f]+\/(\d{2})\/(\d{2})\/(\d{2})\//);
    out.push({
      date: `${d[1]}-${d[2]}-${d[3]}`,
      title: d[4].trim(),
      url: m[1],
      uploaded: up ? `20${up[3]}-${up[1]}-${up[2]}` : null,
      kind: schoolKind(d[4]),
      ext: m[2].toLowerCase(),
    });
  }
  return out;
}

/** The registry qualifier a title carries, or null. */
function qualifierFor(title, slug) {
  for (const { q, re, body } of QUALIFIERS) {
    if (body && body !== slug) continue;
    if (re.test(title)) return q;
  }
  return null;
}

/**
 * Whether a title is the body's own main meeting, as opposed to one of its committees or a
 * qualified session. "City Council Budget Analyst Screening Committee" is not; "Regular City
 * Council Meeting" and "Deficit Reduction Committee Meeting" are.
 */
function isMainMeeting(title, slug) {
  if (qualifierFor(title, slug)) return false;
  const own = CATEGORIES.find((c) => c.slug === slug)?.own;
  const rest = own ? title.replace(own, ' ') : title;
  return !/committee|subcommittee|working group|task force|screening|joint/i.test(rest);
}

/**
 * File names for one posting. `taken` holds the names already used for that body and date.
 * The main meeting gets the bare name; anything else takes a registry qualifier, or failing
 * that the Agenda Center id. Never renamed once filed.
 */
function fileNames({ slug, date, title, id }, taken = new Set()) {
  const stem = `${date}_${slug}_`;
  const names = (part) => ({ agenda: `${stem}${part.agenda}.txt`, packet: `${stem}${part.packet}.txt` });
  const free = (n) => !taken.has(n.agenda) && !taken.has(n.packet);
  const q = qualifierFor(title, slug);
  const bare = names({ agenda: 'agenda', packet: 'agenda-packet' });
  if (!q && isMainMeeting(title, slug) && free(bare)) return bare;
  if (q) {
    const qn = names({ agenda: `${q}-agenda`, packet: `${q}-agenda-packet` });
    if (free(qn)) return qn;
  }
  return names({ agenda: `agenda-${id}`, packet: `agenda-packet-${id}` });
}

/**
 * The line that ends a Beverly agenda, before the packet's backup starts: the council's
 * "matters reasonably anticipated by the President" note, or a line that starts with
 * "Adjournment" (after a number or a bullet). "will adjourn directly from executive session"
 * mid-agenda does not count.
 */
const AGENDA_END = /reasonably\s+anticipated\s+by\s+the|^\s*(?:\S{1,4}\s+)?adjourn/im;

/**
 * How many leading pages are the agenda. A short posting with no end marker is all agenda;
 * a long one with none found is flagged and gets page 1.
 */
function agendaPages(pages) {
  const n = pages.length;
  const hit = pages.slice(0, 8).findIndex((p) => AGENDA_END.test(p.text));
  if (hit >= 0) return { count: n <= SHORT_POSTING ? n : hit + 1, boundary: 'marker' };
  if (n <= SHORT_POSTING) return { count: n, boundary: 'short' };
  return { count: 1, boundary: 'not-found' };
}

/** Text method and mean OCR confidence (mean of page means) for a run of pages. */
function textMethod(pages) {
  const ocr = pages.filter((p) => p.method === 'ocr');
  const confs = ocr.map((p) => p.conf).filter((c) => c != null);
  const mean = confs.length ? Math.round((confs.reduce((a, b) => a + b, 0) / confs.length) * 10) / 10 : null;
  const kinds = new Set(pages.map((p) => p.method));
  let method;
  if (kinds.size === 1 && kinds.has('ocr')) method = 'OCR (Tesseract, 300 dpi)';
  else if (kinds.size === 1 && kinds.has('text')) method = 'PDF text layer';
  else if (kinds.size === 1 && kinds.has('docx')) method = 'Word document text';
  else if (kinds.size === 1 && kinds.has('html')) method = 'HTML agenda';
  else method = `mixed: ${ocr.length} of ${pages.length} pages OCR (Tesseract, 300 dpi), rest text layer`;
  return { method, conf: mean, ocrPages: ocr.length };
}

const OCR_RULE = 'OCR text: check every number, name and tally against the page image before printing it.';
const PRIVACY_RULE = 'Packets name residents, home addresses, abutters, appointees and applicants. Private: never quote those.';

/** A text file: a short header, then each page under a marker that gives its number and method. */
function renderText(pages, { title, body, date, url, stamp, fetched, total, part }) {
  const { method, conf } = textMethod(pages);
  const first = pages[0]?.n ?? 1;
  const last = pages[pages.length - 1]?.n ?? 1;
  const head = [
    `# ${title} (${body}, ${date})`,
    `# Source: ${url}`,
    `# ${stamp ? `${stamp.kind} ${stamp.at}, ` : ''}fetched ${fetched}. ${part}: pages ${first}-${last} of ${total}. ${method}${conf != null ? `, mean OCR confidence ${conf}%` : ''}.`,
    `# ${OCR_RULE}`,
    `# ${PRIVACY_RULE}`,
    '',
  ];
  const body_ = pages.map((p) => {
    const tag = p.method === 'ocr' ? `OCR ${p.conf ?? '?'}%${p.rotated ? `, turned ${p.rotated}°` : ''}` : p.method;
    const doc = p.doc ? ` · ${p.doc}` : '';
    return `=== page ${p.n}${doc} · ${tag} ===\n${String(p.text).replace(/\r/g, '').trimEnd()}\n`;
  });
  return head.join('\n') + '\n' + body_.join('\n');
}

/**
 * Agenda items from agenda text, for the run report: numbered and lettered lines with their
 * continuation lines, and any line naming an order, up to the end-of-agenda line. Each
 * { section, order, text }. Dashes are normalised to hyphens.
 */
function agendaItems(text) {
  const items = [];
  let section = null;
  let cur = null;
  const close = () => { if (cur) { cur.text = cur.text.replace(/\s+/g, ' ').trim().slice(0, 220); items.push(cur); cur = null; } };
  for (const raw of String(text).split(/\n/)) {
    const line = raw.replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
    if (!line || /^===|^#/.test(line)) { close(); continue; }
    if (AGENDA_END.test(line)) { close(); break; }  // what follows is boilerplate or backup
    const start = line.match(/^(?:\d{1,2}|[a-h]|[IVX]{1,4}|Il|Ill|Vl)[.,)]\s+(.{3,})$/);
    const order = line.match(/Order\s*#\s*(\d{2,4})/i);
    if (start || (order && !cur)) {
      close();
      const t = start ? start[1] : line;
      cur = { section, order: order ? Number(order[1]) : null, text: t };
      continue;
    }
    // A section heading ends in a colon (OCR may leave a few stray marks after it), has no
    // digits, and ends in a real word: not "CITY COUNCIL o :" or "November 12, 2026, 6:30pm".
    const heading = line.match(/^([A-Z][^.\d:]{2,80}?[A-Za-z]{3,})\s*:\s*(?:\S{1,3}\s*){0,4}$/);
    if (heading) { close(); section = heading[1]; continue; }
    if (/^(?:[ivx]{1,4}|j)[.,)]\s/.test(line)) { close(); continue; }  // lower case: descriptions under an item
    if (cur && cur.text.length < 220) cur.text += ` ${line}`;
  }
  close();
  if (items.length) return items;
  // Word's automatic numbering leaves no numbers in the text (the school district's .docx
  // agendas): take the short lines under an "Agenda" or "Agenda items" heading instead.
  const lines = String(text).split(/\n/).map((l) => l.replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim());
  const at = lines.findIndex((l) => /^agenda(?:\s+items)?:?$/i.test(l));
  if (at < 0) return items;
  for (const line of lines.slice(at + 1)) {
    if (AGENDA_END.test(line) || /^\*\s/.test(line) || /,\s*(?:chair(?:person)?|superintendent|clerk)\b/i.test(line)) break;
    if (line && line.length <= 150) items.push({ section: null, order: null, text: line });
  }
  return items.slice(0, 40);
}

/**
 * Watched terms, flagged at the top of the run report wherever a filed posting names one, on
 * the agenda or in the backup. Added 2026-11-16 for license plate readers, a topic the Council
 * took up this year. A contract like this can come up only in backup pages, or in an executive
 * session under §21(a)(4), "deployment of security personnel or devices", hence the second
 * term. The report gives page numbers only, never a snippet: backup pages carry residents'
 * letters and addresses. OCR can mangle a word, so no hit is not proof of absence.
 */
const WATCH = [
  { key: 'flock', label: 'Flock / license plate readers',
    re: /\bflock\b|license[\s-]*plate[\s-]*(?:readers?|recognition|cameras?)|\bA?LPRs?\b|plate[\s-]*readers?/i },
  { key: 'security-session', label: 'Executive session on security personnel or devices',
    re: /security\s+personnel\s+or\s+devices|21\s*\(\s*a\s*\)\s*[({]\s*4\s*[)}]/i },
];

/**
 * Watched terms in one posting: [{ key, label, agenda: [page], packet: [page] }], terms with
 * no hit left out. `agenda` and `packet` are page runs; page numbers are the files' markers.
 */
function watchHits(agenda = [], packet = []) {
  const at = (pages, re) => pages.map((p, i) => (re.test(String(p.text)) ? p.n ?? i + 1 : null)).filter((n) => n != null);
  return WATCH.map((w) => ({ key: w.key, label: w.label, agenda: at(agenda, w.re), packet: at(packet, w.re) }))
    .filter((h) => h.agenda.length || h.packet.length);
}

/** "agenda p. 2; packet pp. 14, 15" */
function hitPages(h) {
  const run = (what, ns) => (ns.length ? `${what} p${ns.length > 1 ? 'p' : ''}. ${ns.join(', ')}` : null);
  return [run('agenda', h.agenda), run('packet', h.packet)].filter(Boolean).join('; ');
}

/** Items in `now` whose text was not in `before`, by order number or normalised text. */
function newItems(now, before = []) {
  const key = (i) => (i.order != null ? `#${i.order}` : i.text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').slice(0, 60));
  const had = new Set(before.map(key));
  return now.filter((i) => !had.has(key(i)));
}

const TSV_HEAD = ['file', 'meeting_date', 'title', 'source_url', 'posted', 'pages', 'text_method', 'mean_ocr_conf', 'fetched'];

/** The manifest for one body folder, from state, newest meeting first. */
function manifestTsv(entries) {
  const rows = [];
  const cell = (v) => String(v ?? '').replace(/[\t\n\r]+/g, ' ');
  for (const e of [...entries].sort((a, b) => b.date.localeCompare(a.date) || String(a.files?.agenda).localeCompare(String(b.files?.agenda)))) {
    for (const f of e.manifest || []) {
      rows.push([f.file, e.date, f.title ?? e.title, f.source, e.stamp ? `${e.stamp.kind} ${e.stamp.at}` : (e.uploaded ? `uploaded ${e.uploaded}` : ''),
        f.pages, f.method, f.conf ?? '', e.fetched].map(cell).join('\t'));
    }
  }
  return [TSV_HEAD.join('\t'), ...rows].join('\n') + '\n';
}

/* ── One pass ───────────────────────────────────────────────────────── */

/**
 * One weekly pass. `source` does the I/O: { post, get, download, extract, wait } (the network
 * and Python in main, fixtures in tests). Returns { items, problems, state, writes, planned }:
 * `writes` are { path, text } relative to the vault; nothing is written here.
 */
async function run({ source, state = {}, today = localDay(), since = null, only = null, dryRun = false, cacheDir = CACHE }) {
  const firstRun = !state.agendaCenter && !state.school;
  const floor = since || addDays(today, -(firstRun ? FIRST_RUN_DAYS : WINDOW_DAYS));
  const next = {
    version: 1,
    agendaCenter: { ...(state.agendaCenter || {}) },
    school: { groups: { ...(state.school?.groups || {}) } },
  };
  const items = [];
  const problems = [];
  const writes = [];
  const planned = [];
  const fetched = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const wanted = (slug) => !only || only.includes(slug);
  const vaultHas = source.vaultHas || (() => false);

  const takenFor = (slug, date, selfKey) => {
    const taken = new Set();
    for (const [k, e] of Object.entries(next.agendaCenter)) {
      if (k !== String(selfKey) && e.slug === slug && e.date === date && e.names) Object.values(e.names).forEach((f) => taken.add(f));
    }
    for (const [k, g] of Object.entries(next.school.groups)) {
      if (k !== selfKey && g.slug === slug && g.date === date && g.names) Object.values(g.names).forEach((f) => taken.add(f));
    }
    return taken;
  };

  /* Agenda Center */
  const years = [...new Set([floor.slice(0, 4), today.slice(0, 4), addDays(today, 90).slice(0, 4)])].sort();
  for (const c of CATEGORIES.filter((x) => wanted(x.slug))) {
    const rows = [];
    for (const year of years) {
      await source.wait(DELAY_MS);
      let res;
      try {
        res = await source.post(LIST_URL, { year, catID: c.cat, startDate: '', endDate: '', term: '', prevVersionScreen: 'false' });
      } catch (e) {
        problems.push(`${c.name} ${year}: listing failed (${e.message}).`);
        continue;
      }
      if (res.status !== 200) { problems.push(`${c.name} ${year}: listing answered HTTP ${res.status}.`); continue; }
      const got = parseCategoryList(res.text);
      if (!got.length && /catAgendaRow/.test(res.text)) problems.push(`${c.name} ${year}: rows present but none parsed; the layout may have changed.`);
      rows.push(...got);
    }
    for (const row of rows.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)) {
      const prev = next.agendaCenter[row.id];
      const stampKey = row.stamp ? `${row.stamp.kind} ${row.stamp.at}` : null;
      const prevKey = prev?.stamp ? `${prev.stamp.kind} ${prev.stamp.at}` : null;
      // --since also reaches rows an earlier run only recorded as baseline.
      const changed = !prev || prev.failed || (prev.baseline && since) || prevKey !== stampKey || prev.title !== row.title;
      if (!changed) continue;
      if (row.date < floor) {
        if (!prev || prev.baseline) next.agendaCenter[row.id] = { cat: c.cat, slug: c.slug, date: row.date, title: row.title, stamp: row.stamp, url: row.url, baseline: true };
        continue;
      }
      const revision = Boolean(prev && !prev.baseline && !prev.failed);
      let names = prev?.names;
      if (!names) {
        const taken = takenFor(c.slug, row.date, row.id);
        for (let i = 0; i < 4; i++) {
          names = fileNames({ slug: c.slug, date: row.date, title: row.title, id: row.id }, taken);
          const clash = [names.agenda, names.packet].filter((n) => !taken.has(n) && vaultHas(`reference/${c.slug}/${n}`));
          if (!clash.length) break;
          clash.forEach((n) => taken.add(n));  // a hand-filed file of that name: never overwrite it
        }
      }
      planned.push({ body: c.name, slug: c.slug, date: row.date, title: row.title, stamp: row.stamp, url: row.url, revision, files: names });
      if (dryRun) continue;

      const pdfPath = join(cacheDir, 'files', `${row.key}.pdf`);
      try {
        await source.wait(DELAY_MS);
        const dl = await source.download(row.url, pdfPath);
        if (dl.status !== 200) throw new Error(`HTTP ${dl.status}`);
        if (!/pdf|octet-stream/i.test(dl.type || '')) throw new Error(`expected a PDF, got ${dl.type}`);
        const pages = await source.extract(pdfPath);
        if (!pages.length) throw new Error('no pages');
        const split = agendaPages(pages);
        const agendaText = pages.slice(0, split.count).map((p) => p.text).join('\n');
        const meta = { title: row.title, body: c.name, date: row.date, url: row.url, stamp: row.stamp, fetched, total: pages.length };
        const files = { agenda: names.agenda };
        const manifest = [];
        writes.push({ path: `reference/${c.slug}/${names.agenda}`, text: renderText(pages.slice(0, split.count), { ...meta, part: 'Agenda' }) });
        manifest.push({ file: names.agenda, source: row.url, pages: split.count === pages.length ? `${pages.length}` : `1-${split.count} of ${pages.length}`, ...textMethod(pages.slice(0, split.count)) });
        if (pages.length > split.count) {
          files.packet = names.packet;
          writes.push({ path: `reference/${c.slug}/${names.packet}`, text: renderText(pages, { ...meta, part: 'Whole posting' }) });
          manifest.push({ file: names.packet, source: row.url, pages: `${pages.length}`, ...textMethod(pages) });
        }
        if (dl.bytes <= SMALL_PDF) writes.push({ path: `reference/${c.slug}/${names.agenda.replace(/\.txt$/, '.pdf')}`, copyFrom: pdfPath });
        const withheld = c.listItems === false;
        const list = withheld ? [] : agendaItems(agendaText);
        const tm = textMethod(pages);
        next.agendaCenter[row.id] = {
          cat: c.cat, slug: c.slug, date: row.date, title: row.title, stamp: row.stamp, url: row.url, key: row.key,
          names, files, manifest, pages: pages.length, agendaPages: split.count, boundary: split.boundary,
          method: tm.method, conf: tm.conf, bytes: dl.bytes, fetched, items: list,
        };
        items.push({
          body: c.name, slug: c.slug, date: row.date, title: row.title, stamp: row.stamp, url: row.url, revision,
          files, pages: pages.length, agendaPages: split.count, boundary: split.boundary, method: tm.method, conf: tm.conf,
          agendaItems: list, added: revision ? newItems(list, prev.items) : null, itemsWithheld: withheld,
          watch: watchHits(pages.slice(0, split.count), pages.slice(split.count)),
        });
      } catch (e) {
        problems.push(`${c.name} ${row.date} "${row.title}": ${e.message}. Will retry next run.`);
        next.agendaCenter[row.id] = { ...(prev || {}), cat: c.cat, slug: c.slug, date: row.date, title: row.title, stamp: prev?.stamp ?? null, url: row.url, failed: true, names };
      }
    }
  }

  /* School Committee (district site) */
  if (wanted(SCHOOL.slug)) {
    let files = [];
    try {
      await source.wait(DELAY_MS);
      const idx = await source.get(SCHOOL.index);
      if (idx.status !== 200) throw new Error(`index answered HTTP ${idx.status}`);
      const years = schoolYearPages(idx.text).slice(0, 2);
      if (!years.length) throw new Error('no "YYYY-YY Agendas" year page linked from the index; the layout may have changed');
      for (const y of years) {
        await source.wait(DELAY_MS);
        const page = await source.get(y.url);
        if (page.status !== 200) { problems.push(`School Committee ${y.start}: year page answered HTTP ${page.status}.`); continue; }
        files.push(...parseSchoolFiles(page.text));
      }
    } catch (e) {
      problems.push(`School Committee: ${e.message}.`);
    }
    const groups = new Map();
    for (const f of files) {
      if (f.kind === 'minutes') continue;
      const q = qualifierFor(f.title, SCHOOL.slug);
      const k = `${f.date}|${q || ''}`;
      if (!groups.has(k)) groups.set(k, { date: f.date, q, docs: [] });
      groups.get(k).docs.push(f);
    }
    for (const [k, g] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
      const prev = next.school.groups[k];
      const agendas = g.docs.filter((d) => d.kind === 'agenda')
        .sort((a, b) => String(b.uploaded).localeCompare(String(a.uploaded)) || Number(/revis/i.test(b.title)) - Number(/revis/i.test(a.title)));
      const agenda = agendas[0] || null;
      const support = g.docs.filter((d) => d.kind === 'support').sort((a, b) => a.title.localeCompare(b.title));
      const sig = [agenda?.url, ...support.map((d) => d.url)].filter(Boolean).join(' ');
      if (prev && !prev.failed && !(prev.baseline && since) && prev.sig === sig) continue;
      const title = agenda ? agenda.title : support.map((d) => d.title).join('; ');
      const latest = g.docs.map((d) => d.uploaded).filter(Boolean).sort().pop() || null;
      if (g.date < floor) {
        if (!prev || prev.baseline) next.school.groups[k] = { slug: SCHOOL.slug, date: g.date, q: g.q, title, sig, baseline: true };
        continue;
      }
      const revision = Boolean(prev && !prev.baseline && !prev.failed);
      const part = g.q ? `${g.q}-` : '';
      const names = { agenda: `${g.date}_${SCHOOL.slug}_${part}agenda.txt`, packet: `${g.date}_${SCHOOL.slug}_${part}agenda-packet.txt` };
      planned.push({ body: SCHOOL.name, slug: SCHOOL.slug, date: g.date, title, stamp: null, url: agenda?.url || support[0]?.url, revision, files: { agenda: agenda ? names.agenda : null, packet: support.length ? names.packet : null } });
      if (dryRun) continue;
      try {
        const textOf = async (d) => {
          const path = join(cacheDir, 'files', `school-${createHash('sha1').update(d.url).digest('hex').slice(0, 12)}.${d.ext}`);
          if (!(source.cached && source.cached(path))) {
            await source.wait(DELAY_MS);
            const dl = await source.download(d.url, path);
            if (dl.status !== 200) throw new Error(`${d.title}: HTTP ${dl.status}`);
          }
          return (await source.extract(path)).map((p) => ({ ...p, doc: d.title }));
        };
        const filesOut = {};
        const manifest = [];
        const meta = { body: SCHOOL.name, date: g.date, stamp: null, fetched };
        let list = [];
        let pagesAll = [];
        let agendaRun = [];
        let supportRun = [];
        if (agenda) {
          const pages = await textOf(agenda);
          agendaRun = pages;
          filesOut.agenda = names.agenda;
          writes.push({ path: `reference/${SCHOOL.slug}/${names.agenda}`, text: renderText(pages, { ...meta, title: agenda.title, url: agenda.url, total: pages.length, part: 'Agenda' }) });
          manifest.push({ file: names.agenda, title: agenda.title, source: agenda.url, pages: `${pages.length}`, ...textMethod(pages) });
          list = agendaItems(pages.map((p) => p.text).join('\n'));
          pagesAll = pagesAll.concat(pages);
        }
        if (support.length) {
          let pages = [];
          for (const d of support) pages = pages.concat(await textOf(d));
          const numbered = pages.map((p, i) => ({ ...p, n: i + 1 }));
          supportRun = numbered;
          filesOut.packet = names.packet;
          writes.push({ path: `reference/${SCHOOL.slug}/${names.packet}`, text: renderText(numbered, { ...meta, title: support.map((d) => d.title).join('; '), url: support.map((d) => d.url).join(' '), total: numbered.length, part: `Supporting documents (${support.length})` }) });
          manifest.push({ file: names.packet, title: support.map((d) => d.title).join('; '), source: support.map((d) => d.url).join(' '), pages: `${numbered.length}`, ...textMethod(numbered) });
          pagesAll = pagesAll.concat(pages);
        }
        const tm = textMethod(pagesAll);
        next.school.groups[k] = { slug: SCHOOL.slug, date: g.date, q: g.q, title, sig, uploaded: latest, names, files: filesOut, manifest, fetched, items: list };
        items.push({
          body: SCHOOL.name, slug: SCHOOL.slug, date: g.date, title, stamp: null, uploaded: latest, url: agenda?.url || support[0]?.url,
          revision, files: filesOut, pages: pagesAll.length, method: tm.method, conf: tm.conf, docs: [agenda, ...support].filter(Boolean).map((d) => d.title),
          agendaItems: list, added: revision ? newItems(list, prev.items) : null,
          watch: watchHits(agendaRun, supportRun),
        });
      } catch (e) {
        problems.push(`School Committee ${g.date}${g.q ? ` ${g.q}` : ''}: ${e.message}. Will retry next run.`);
        next.school.groups[k] = { ...(prev || {}), slug: SCHOOL.slug, date: g.date, q: g.q, title, sig: prev?.sig ?? null, names, failed: true };
      }
    }
  }

  /* Manifests, one per body folder touched */
  const touched = new Set(items.map((i) => i.slug));
  for (const slug of touched) {
    const entries = [...Object.values(next.agendaCenter), ...Object.values(next.school.groups)]
      .filter((e) => e.slug === slug && e.manifest && !e.baseline);
    writes.push({ path: `reference/${slug}/agendas.tsv`, text: manifestTsv(entries) });
  }

  return { items, problems, state: next, writes, planned, floor, firstRun };
}

/* ── Report ─────────────────────────────────────────────────────────── */

function itemLine(i) {
  const order = i.order != null && !/Order\s*#/i.test(i.text) ? `Order #${i.order}: ` : '';
  return `${order}${i.text}`;
}

/**
 * A later run on the same day adds to that day's report instead of replacing it: the new
 * report's sections go under "# Later run", and the frontmatter count is the sum.
 */
function appendReport(existing, report, time) {
  const count = (md) => Number(String(md).match(/^agendas: (\d+)$/m)?.[1] || 0);
  const at = report.indexOf('\n## ');
  const body = at >= 0 ? report.slice(at + 1) : '';
  const merged = existing.replace(/^agendas: \d+$/m, `agendas: ${count(existing) + count(report)}`);
  return `${merged.trimEnd()}\n\n# Later run${time ? `, ${time}` : ''}\n\n${body}`;
}

function renderReport({ items, problems }, { runDate }) {
  const out = [
    '---',
    `date: ${runDate}`,
    'type: agendas-watch',
    `agendas: ${items.length}`,
    '---',
    '',
    `# Agendas and packets, run of ${runDate}`,
    '',
    'New and revised postings from the city\'s Agenda Center and the school district\'s site, filed as text in',
    'this vault. Item lists are read from the agenda pages by pattern, often from OCR: a lead, not a source.',
    '',
    `- ${OCR_RULE}`,
    `- ${PRIVACY_RULE}`,
    '',
  ];
  const byDate = [...items].sort((a, b) => a.date.localeCompare(b.date) || a.body.localeCompare(b.body));
  const watched = byDate.filter((it) => it.watch?.length);
  if (watched.length) {
    out.push('## Watch list', '',
      'Postings filed this run that name a watched term. Page numbers only: open the file. OCR can',
      'mangle a word, so a posting not listed here may still mention one.', '');
    for (const w of WATCH) {
      for (const it of watched) {
        const h = it.watch.find((x) => x.key === w.key);
        if (h) out.push(`- **${w.label}**: ${it.body}, ${it.date}, ${it.title}${it.revision ? ' (revised)' : ''}: ${hitPages(h)}`);
      }
    }
    out.push('');
  }
  for (const it of byDate) {
    const when = it.stamp ? `${it.stamp.kind.toLowerCase()} ${it.stamp.at}` : it.uploaded ? `uploaded ${it.uploaded}` : '';
    out.push(`## ${it.body}, ${it.date}: ${it.title}${it.revision ? ' (revised)' : ''}`, '');
    out.push(`- ${when ? `${when[0].toUpperCase()}${when.slice(1)}. ` : ''}[Source](${it.url})`);
    const files = Object.values(it.files).filter(Boolean).map((f) => `\`${f}\``).join(', ');
    out.push(`- Filed: ${files} (${it.pages} page${it.pages === 1 ? '' : 's'}; ${it.method}${it.conf != null ? `, mean OCR confidence ${it.conf}%` : ''})`);
    if (it.docs?.length > 1) out.push(`- Files: ${it.docs.join('; ')}`);
    for (const h of it.watch || []) out.push(`- Watch list: ${h.label} (${hitPages(h)})`);
    if (it.boundary === 'not-found') out.push('- No end-of-agenda line found in the first 8 pages; the agenda file holds page 1 only. Read the packet file.');
    if (it.added?.length) {
      out.push('', `New on this revision (${it.added.length}):`, '');
      for (const i of it.added) out.push(`- ${itemLine(i)}`);
    }
    if (it.itemsWithheld) {
      out.push('', 'Items not listed: this agenda names applicants and site addresses, many of them homes. Open the file.');
    } else if (it.agendaItems?.length) {
      out.push('', 'Items:', '');
      let section = undefined;
      for (const i of it.agendaItems.slice(0, 50)) {
        if (i.section !== section && i.section) out.push(`- **${i.section}**`);
        section = i.section;
        out.push(`${i.section ? '  ' : ''}- ${itemLine(i)}`);
      }
      if (it.agendaItems.length > 50) out.push(`- ... and ${it.agendaItems.length - 50} more; see the agenda file.`);
    } else {
      out.push('', 'No numbered items found on the agenda pages; open the file.');
    }
    out.push('');
  }
  if (problems.length) {
    out.push('## Problems', '');
    for (const p of problems) out.push(`- ${p}`);
    out.push('');
  }
  return out.join('\n');
}

/* ── Main ───────────────────────────────────────────────────────────── */

const PYTHON = process.env.PYTHON || 'python';
const HELPER = join(HERE, 'tools', 'agendas', 'doc_text.py');
const HELPER_VERSION = 2;  // bump when doc_text.py reads pages differently, so cached text is redone

const network = {
  async get(url) {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(120000) });
    return { status: res.status, text: await res.text() };
  },
  async post(url, form) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: new URLSearchParams(Object.entries(form).map(([k, v]) => [k, String(v)])).toString(),
      signal: AbortSignal.timeout(120000),
    });
    return { status: res.status, text: await res.text() };
  },
  async download(url, dest) {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(600000) });
    const type = res.headers.get('content-type') || '';
    if (res.status !== 200) { await res.body?.cancel(); return { status: res.status, type, bytes: 0 }; }
    const buf = Buffer.from(await res.arrayBuffer());
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, buf);
    return { status: 200, type, bytes: buf.length };
  },
  cached: (path) => existsSync(path),
  /** Text of a downloaded file. Reused while the file's bytes are unchanged, so an amended
   *  listing whose PDF did not change is not OCR'd twice. */
  async extract(path) {
    const out = `${path}.json`;
    const sum = createHash('sha1').update(readFileSync(path)).digest('hex');
    const key = `${sum} helper v${HELPER_VERSION}`;
    if (existsSync(out) && existsSync(`${path}.sha1`) && readFileSync(`${path}.sha1`, 'utf8') === key) {
      return JSON.parse(readFileSync(out, 'utf8')).pages;
    }
    await new Promise((ok, fail) => {
      const p = spawn(PYTHON, ['-I', HELPER, path, out], { stdio: ['ignore', 'pipe', 'pipe'] });
      let err = '';
      p.stdout.on('data', (d) => process.stdout.write(`    ${d}`));
      p.stderr.on('data', (d) => { err += d; });
      p.on('error', fail);
      p.on('close', (code) => (code === 0 ? ok() : fail(new Error(`text extraction failed: ${err.trim().split('\n').pop()}`))));
    });
    writeFileSync(`${path}.sha1`, key);
    return JSON.parse(readFileSync(out, 'utf8')).pages;
  },
  vaultHas: (rel) => existsSync(join(VAULT, rel)),
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
};

const flag = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const flags = (name) => process.argv.flatMap((a, i) => (a === `--${name}` ? [process.argv[i + 1]] : []));

/** Delete cached files for meetings older than KEEP_PDF_DAYS. */
function pruneCache(state, today) {
  const dir = join(CACHE, 'files');
  if (!existsSync(dir)) return 0;
  const cutoff = addDays(today, -KEEP_PDF_DAYS);
  let n = 0;
  for (const f of readdirSync(dir)) {
    const m = f.match(/^_(\d{2})(\d{2})(\d{4})-\d+\.pdf/);  // with its .json and .sha1
    if (m && `${m[3]}-${m[1]}-${m[2]}` < cutoff) { unlinkSync(join(dir, f)); n++; }
  }
  return n;
}

async function main() {
  const t0 = Date.now();
  const dryRun = process.argv.includes('--dry-run');
  const since = flag('since') || null;
  const only = flags('only').length ? flags('only') : null;
  const state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {};
  const today = localDay();

  const result = await run({ source: network, state, today, since, only, dryRun });
  console.log(`Window: meetings on or after ${result.floor}${result.firstRun ? ' (first run)' : ''}.`);
  for (const p of result.planned) {
    console.log(`  ${dryRun ? 'would fetch' : 'fetch'}  ${p.date}  ${p.body.padEnd(28)} ${p.title}${p.revision ? '  [revised]' : ''}`);
    console.log(`           -> ${Object.values(p.files).filter(Boolean).join(', ')}`);
  }
  if (!result.planned.length) console.log('  nothing new');
  for (const p of result.problems) console.log(`  problem  ${p}`);

  if (dryRun) {
    console.log(`\nDry run: nothing downloaded, filed or saved. ${((Date.now() - t0) / 1000).toFixed(0)} s.`);
    return;
  }
  for (const w of result.writes) {
    const dest = join(VAULT, w.path);
    mkdirSync(dirname(dest), { recursive: true });
    if (w.copyFrom) copyFileSync(w.copyFrom, dest);
    else writeFileSync(dest, w.text);
  }
  for (const it of result.items) {
    console.log(`  filed  ${it.date} ${it.body}: ${Object.values(it.files).filter(Boolean).join(', ')} (${it.pages} pp, ${it.method}${it.conf != null ? `, ${it.conf}%` : ''}, ${it.itemsWithheld ? 'items not listed' : `${it.agendaItems.length} items`})`);
  }
  const runDate = today;
  if (result.items.length || result.problems.length) {
    const path = join(VAULT, 'reference', 'agendas', `${runDate}_agendas.md`);
    if (result.items.length) {
      mkdirSync(dirname(path), { recursive: true });
      const report = renderReport(result, { runDate });
      const time = new Date().toLocaleTimeString('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit' });
      writeFileSync(path, existsSync(path) ? appendReport(readFileSync(path, 'utf8'), report, time) : report);
      console.log(`\nReport: ${path}`);
    }
  }
  mkdirSync(WORK, { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(result.state, null, 2));
  const pruned = pruneCache(result.state, today);
  if (pruned) console.log(`Pruned ${pruned} cached PDF${pruned === 1 ? '' : 's'} older than ${KEEP_PDF_DAYS} days.`);
  console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(0)} s.`);
}

export {
  addDays, agendaItems, appendReport, agendaPages, fileNames, isMainMeeting, manifestTsv, newItems, parseCategoryList,
  parseSchoolFiles, parseStamp, qualifierFor, renderReport, renderText, run, schoolKind, schoolYearPages,
  textMethod, watchHits, CATEGORIES, LIST_URL, SCHOOL, USER_AGENT, WATCH,
};

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
