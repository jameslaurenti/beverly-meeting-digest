/**
 * beverly_agendas.test.mjs — tests for the agenda-and-packet watch. Stdlib only.
 *
 *   node --test beverly_agendas.test.mjs
 *
 * Runs against listings saved in fixtures/agendas/ on 2026-11-12: Agenda Center category
 * rows (trimmed to the first few rows of 2026), the school district's index and 2026-27 year
 * page (trimmed to the file blocks). council_2991_pages.json is the text the extractor gave
 * for the Nov 9 council posting: pages 1-2 (the agenda) are the real OCR output; the packet
 * pages after them are stand-ins, so no resident's details sit in the repo. planning_3000_pages
 * is the real OCR of the 3-page Nov 17 Planning Board agenda, cut to the agenda lines;
 * screening_2978_pages is the real OCR of the one-page Nov 9 Budget Analyst Screening agenda;
 * school_ff_docx_pages is the text of the district's Oct 28 F&F agenda (.docx), trimmed.
 * Never touches the network, the vault, Python or .ingest/.
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  agendaItems, agendaPages, appendReport, fileNames, isMainMeeting, LIST_URL, manifestTsv, newItems, parseCategoryList,
  parseSchoolFiles, parseStamp, qualifierFor, renderReport, renderText, run, SCHOOL, schoolKind,
  schoolYearPages, textMethod, watchHits,
} from './beverly_agendas.mjs';

const FIX = join(import.meta.dirname, 'fixtures', 'agendas');
const read = (f) => readFileSync(join(FIX, f), 'utf8');
const json = (f) => JSON.parse(read(f));
const TODAY = '2026-11-12';
const COUNCIL = json('council_2991_pages.json');
const PLANNING = json('planning_3000_pages.json');
const YEAR_URL = 'https://www.beverlyma.gov/AgendaCenter/ViewFile/Agenda/';

/** A one-page typed agenda, for postings without their own fixture. */
const onePager = (title) => [{ n: 1, method: 'text', conf: null, text: `${title}\n1. Call to order\n2. Old business\nAdjournment\n` }];

/**
 * Serves fixtures for what run() asks for, and logs it. Listings are served for 2026 only;
 * other years answer an empty table. `lists` overrides a category's HTML; `pages` a file's text.
 */
function fixtures({ lists = {}, pages = {}, failDownload = new Set() } = {}) {
  return {
    log: [],
    downloads: [],
    async post(url, form) {
      assert.equal(url, LIST_URL);
      this.log.push(`POST ${form.catID} ${form.year}`);
      if (String(form.year) !== '2026') return { status: 200, text: '<table></table>' };
      return { status: 200, text: lists[form.catID] ?? read(`category_${form.catID}.html`) };
    },
    async get(url) {
      this.log.push(`GET ${url}`);
      if (url === SCHOOL.index) return { status: 200, text: read('school_index.html') };
      if (/pREC_ID=2756436/.test(url)) return { status: 200, text: read('school_2026-27.html') };
      throw new Error(`no fixture for ${url}`);
    },
    async download(url, dest) {
      this.downloads.push(url);
      if (failDownload.has(url)) return { status: 500, type: 'text/html', bytes: 0 };
      return { status: 200, type: 'application/pdf', bytes: /2991/.test(url) ? 9913109 : 200000, dest };
    },
    cached: () => false,
    async extract(path) {
      const key = Object.keys(pages).find((k) => path.includes(k));
      if (key) return pages[key];
      if (path.includes('_11092026-2991')) return COUNCIL;
      if (path.includes('_11172026-3000')) return PLANNING;
      return onePager(path);
    },
    async wait() {},
  };
}

const firstRun = (opts = {}) => run({ source: fixtures(opts), today: TODAY, cacheDir: 'cache', ...opts.run });

describe('parsing', () => {
  test('Posted and Amended times, in 24-hour Beverly time', () => {
    assert.deepEqual(parseStamp('Posted <abbr title="November">Nov</abbr> 5, 2026 1:08 PM'), { kind: 'Posted', at: '2026-11-05 13:08' });
    assert.deepEqual(parseStamp('Amended <abbr title="October">Oct</abbr> 21, 2026 12:09 AM'), { kind: 'Amended', at: '2026-10-21 00:09' });
    assert.equal(parseStamp('no stamp here'), null);
  });

  test('a category listing: id, date from the file key, title without "(PDF)", stamp', () => {
    const rows = parseCategoryList(read('category_49.html'));
    assert.equal(rows.length, 8);
    const regular = rows.find((r) => r.id === 2991);
    assert.deepEqual(regular, {
      id: 2991, key: '_11092026-2991', date: '2026-11-09', title: 'Regular City Council Meeting Agenda',
      stamp: { kind: 'Posted', at: '2026-11-05 13:08' }, url: `${YEAR_URL}_11092026-2991`, revised: false,
    });
    const special = rows.find((r) => r.id === 2971);
    assert.equal(special.stamp.kind, 'Amended');
    assert.equal(special.revised, true, 'a Previous Versions link marks a revised agenda');
    assert.equal(rows.filter((r) => r.date === '2026-11-09').length, 2, 'two council postings share Nov 9');
  });

  test('the school index links its year pages; the newest comes first', () => {
    const years = schoolYearPages(read('school_index.html'));
    assert.equal(years.length, 1);
    assert.equal(years[0].start, 2026);
    assert.match(years[0].url, /^https:\/\/www\.beverlyschools\.org\/.*pREC_ID=2756436/);
  });

  test('school files: date from the title, upload date from the URL, kind, extension', () => {
    const files = parseSchoolFiles(read('school_2026-27.html'));
    assert.equal(files.length, 18);
    assert.deepEqual(files.find((f) => f.title === 'F&F Agenda'), {
      date: '2026-10-28', title: 'F&F Agenda', kind: 'agenda', ext: 'docx', uploaded: '2026-10-24',
      url: 'https://4.files.edl.io/0ab9/10/24/26/191658-67d71f24-aa08-43fa-b5f2-8c29313eac49.docx',
    });
    assert.equal(files.find((f) => f.title === 'Superintendent Report').uploaded, '2026-11-05', 'posted after the meeting');
    assert.equal(schoolKind('COTW Meeting Minutes'), 'minutes');
    assert.equal(schoolKind('CISL Presentation'), 'support');
    assert.equal(schoolKind('Additional School Committee Meeting-Revised'), 'agenda');
  });
});

describe('file names', () => {
  const name = (title, id = 1, taken) => fileNames({ slug: 'city-council', date: '2026-11-09', title, id }, taken).agenda;

  test('the main meeting gets the bare name; committees take their id', () => {
    assert.equal(name('Regular City Council Meeting Agenda'), '2026-11-09_city-council_agenda.txt');
    assert.equal(name('City Council Budget Analyst Screening Committee Meeting Agenda', 2978), '2026-11-09_city-council_agenda-2978.txt');
    assert.ok(isMainMeeting('Deficit Reduction Committee Meeting Agenda', 'deficit-reduction-committee'), "the body's own name does not count");
    assert.ok(!isMainMeeting('Finance & Property Subcommittee Meeting Agenda', 'city-council'));
  });

  test('registry qualifiers, and school-only ones stay with the School Committee', () => {
    assert.equal(name('Revised Special City Council Meeting Agenda'), '2026-11-09_city-council_special-agenda.txt');
    assert.equal(name('Joint Meeting Legal Affairs/Public Services/Committee of the Whole Meeting Agenda'), '2026-11-09_city-council_cotw-agenda.txt');
    assert.equal(qualifierFor('Policy Subcommittee Agenda', 'school-committee'), 'policy-review');
    assert.equal(qualifierFor('Ordinance policy review', 'city-council'), null);
    assert.equal(qualifierFor('F&F Supporting Documents', 'school-committee'), 'finance-facilities');
  });

  test('a name already taken falls back to the id, never overwriting', () => {
    const taken = new Set(['2026-11-09_city-council_agenda.txt']);
    assert.equal(name('Regular City Council Meeting Agenda', 2999, taken), '2026-11-09_city-council_agenda-2999.txt');
    const packet = fileNames({ slug: 'city-council', date: '2026-11-09', title: 'Special City Council Meeting', id: 7 }).packet;
    assert.equal(packet, '2026-11-09_city-council_special-agenda-packet.txt');
  });

  test('open space, conservation and parks titles as the Agenda Center writes them', () => {
    const n = (slug, title, id = 1) => fileNames({ slug, date: '2026-11-04', title, id }).agenda;
    assert.equal(n('open-space-recreation', 'Open Space and Recreation Committee Meeting Agenda'), '2026-11-04_open-space-recreation_agenda.txt',
      '"Committee" is part of the body\'s name, not a subcommittee');
    assert.equal(n('open-space-recreation', 'Open Space and Recreation Committee Regular Meeting Agenda'), '2026-11-04_open-space-recreation_agenda.txt');
    assert.equal(n('open-space-recreation', 'Open Space and Recreation Committee Special Meeting Agenda'), '2026-11-04_open-space-recreation_special-agenda.txt');
    assert.equal(n('parks-and-recreation', 'Parks and Recreation Meeting Agenda'), '2026-11-04_parks-and-recreation_agenda.txt', 'without "Commission"');
    assert.equal(n('parks-and-recreation', 'Special Meeting Parks and Recreation Commission Agenda'), '2026-11-04_parks-and-recreation_special-agenda.txt');
    assert.equal(n('conservation-commission', 'Conservation Commission 10/6/2026 Meeting Agenda'), '2026-11-04_conservation-commission_agenda.txt');
    assert.equal(n('conservation-commission', 'Conservation Commission Regular Meeting Agenda'), '2026-11-04_conservation-commission_agenda.txt');
  });
});

describe('agenda pages and items', () => {
  test('the council agenda ends at the "reasonably anticipated" line, page 2 of 7', () => {
    assert.deepEqual(agendaPages(COUNCIL), { count: 2, boundary: 'marker' });
  });

  test('a short posting is all agenda, marker or not', () => {
    assert.deepEqual(agendaPages(PLANNING), { count: 3, boundary: 'marker' });
    assert.deepEqual(agendaPages(onePager('x').map((p) => ({ ...p, text: 'no end line' }))), { count: 1, boundary: 'short' });
  });

  test('a long posting with no end line is flagged and gets page 1', () => {
    const pages = Array.from({ length: 10 }, (_, i) => ({ n: i + 1, method: 'ocr', conf: 90, text: 'backup' }));
    assert.deepEqual(agendaPages(pages), { count: 1, boundary: 'not-found' });
  });

  test('council items: order numbers and titles, with their sections', () => {
    const items = agendaItems(COUNCIL.slice(0, 2).map((p) => p.text).join('\n'));
    const orders = items.map((i) => i.order).filter(Boolean);
    for (const n of [283, 250, 284, 288, 290, 299, 300, 301]) assert.ok(orders.includes(n), `Order #${n}`);
    const grant = items.find((i) => i.order === 286);
    assert.match(grant.text, /\$100,000 MassDEP CHaRM Facility Grant/);
    assert.equal(grant.section, 'Communications from His Honor the Mayor');
    assert.equal(items.find((i) => i.order === 283).section, 'Resolutions', 'OCR junk after a heading colon is allowed');
    assert.ok(!items.some((i) => /\d/.test(i.section || '')), 'a page-header time is not a heading');
    const hearing = items.find((i) => i.order === 250);
    assert.match(hearing.text, /Moratorium on Data Center Use/, 'continuation lines are joined');
  });

  test('planning items: numbered and lettered lines, descriptions left out', () => {
    const items = agendaItems(PLANNING.map((p) => p.text).join('\n'));
    assert.ok(items.some((i) => /^Subdivision Approval Not Required Plans/.test(i.text)));
    assert.ok(items.some((i) => /37 Enon Street/.test(i.text)));
    assert.ok(!items.some((i) => /^Applicant will demolish/.test(i.text)), 'the "i." description is not an item');
  });

  test('roman-numeral items; "will adjourn" mid-agenda does not end the list', () => {
    const pages = JSON.parse(read('screening_2978_pages.json'));
    const items = agendaItems(pages.map((p) => p.text).join('\n'));
    assert.deepEqual(items.map((i) => i.text.split(' ').slice(0, 3).join(' ')),
      ['CALL TO ORDER', 'OPEN SESSION Review', 'MOTION TO ENTER', 'EXECUTIVE SESSION Review']);
    assert.deepEqual(agendaPages(pages), { count: 1, boundary: 'marker' });
  });

  test('a .docx agenda has no literal numbers: lines under "AGENDA ITEMS", up to the signatures', () => {
    const [page] = JSON.parse(read('school_ff_docx_pages.json'));
    const items = agendaItems(page.text).map((i) => i.text);
    assert.equal(items[0], 'Call to Order and Pledge');
    assert.ok(items.includes('Budget Transfers *'));
    assert.equal(items.at(-1), 'Expenses', 'the chair and superintendent lines are not items');
  });

  test('new items on a revision, by order number', () => {
    const before = [{ order: 1, text: 'a' }, { order: null, text: 'Call to order' }];
    const now = [{ order: 1, text: 'a, retitled' }, { order: 2, text: 'b' }, { order: null, text: 'Call to Order' }];
    assert.deepEqual(newItems(now, before), [{ order: 2, text: 'b' }]);
  });
});

describe('text and manifest', () => {
  test('text method and mean OCR confidence', () => {
    assert.deepEqual(textMethod(COUNCIL.slice(0, 2)), { method: 'OCR (Tesseract, 300 dpi)', conf: 89.7, ocrPages: 2 });
    const mixed = textMethod([{ method: 'text' }, { method: 'ocr', conf: 90 }]);
    assert.equal(mixed.method, 'mixed: 1 of 2 pages OCR (Tesseract, 300 dpi), rest text layer');
    assert.equal(textMethod(onePager('x')).conf, null);
  });

  test('a text file says where it came from, how it was read, and the two rules', () => {
    const t = renderText(COUNCIL.slice(0, 2), {
      title: 'Regular City Council Meeting Agenda', body: 'City Council', date: '2026-11-09', url: `${YEAR_URL}_11092026-2991`,
      stamp: { kind: 'Posted', at: '2026-11-05 13:08' }, fetched: '2026-11-12 19:50', total: 7, part: 'Agenda',
    });
    assert.match(t, /^# Regular City Council Meeting Agenda \(City Council, 2026-11-09\)\n# Source: https:/);
    assert.match(t, /Posted 2026-11-05 13:08, fetched 2026-11-12 19:50\. Agenda: pages 1-2 of 7\./);
    assert.match(t, /check every number, name and tally against the page image/);
    assert.match(t, /never quote those/);
    assert.match(t, /=== page 2 · OCR \d+(\.\d)?% ===/);
  });

  test('the manifest has a row per file', () => {
    const tsv = manifestTsv([{ date: '2026-11-09', title: 'T', stamp: { kind: 'Posted', at: 'x' }, fetched: 'f',
      manifest: [{ file: 'a.txt', source: 'u', pages: '1-2 of 7', method: 'm', conf: 90 }, { file: 'b.txt', source: 'u', pages: '7', method: 'm', conf: 91 }] }]);
    const lines = tsv.trim().split('\n');
    assert.equal(lines[0], 'file\tmeeting_date\ttitle\tsource_url\tposted\tpages\ttext_method\tmean_ocr_conf\tfetched');
    assert.equal(lines.length, 3);
    assert.equal(lines[1], 'a.txt\t2026-11-09\tT\tu\tPosted x\t1-2 of 7\tm\t90\tf');
  });
});

describe('a run', () => {
  test('the first run fetches the past two weeks on and baselines the rest', async () => {
    const src = fixtures();
    const r = await run({ source: src, today: TODAY, cacheDir: 'cache' });
    assert.equal(r.firstRun, true);
    assert.equal(r.floor, '2026-10-29');
    const fetchedIds = src.downloads.map((u) => u.split('-').pop());
    assert.deepEqual(fetchedIds.sort(), ['2978', '2979', '2984', '2990', '2991', '2992', '3000', '3001']);
    assert.ok(r.state.agendaCenter[2958].baseline, 'Oct 19 is older than the window');
    assert.ok(r.state.agendaCenter[2976].baseline, 'the Oct 27 ConCom agenda too');
    assert.ok(!src.downloads.some((u) => /edl\.io/.test(u)), 'no school meeting since Oct 29');
    assert.deepEqual(r.problems, []);

    const paths = r.writes.map((w) => w.path);
    assert.ok(paths.includes('reference/city-council/2026-11-09_city-council_agenda.txt'));
    assert.ok(paths.includes('reference/city-council/2026-11-09_city-council_agenda-packet.txt'));
    assert.ok(paths.includes('reference/city-council/2026-11-09_city-council_agenda-2978.txt'));
    assert.ok(!paths.includes('reference/city-council/2026-11-09_city-council_agenda-packet-2978.txt'), 'a one-page posting has no packet file');
    assert.ok(!paths.includes('reference/city-council/2026-11-09_city-council_agenda.pdf'), 'a 9.9 MB scan stays out of the vault');
    assert.ok(paths.includes('reference/city-council/2026-11-09_city-council_agenda-2978.pdf'), 'a small one is copied');
    assert.ok(paths.includes('reference/city-council/agendas.tsv'));
    assert.ok(paths.includes('reference/planning-board/2026-11-17_planning-board_agenda.txt'));

    const tsv = r.writes.find((w) => w.path === 'reference/city-council/agendas.tsv').text;
    assert.match(tsv, /2026-11-09_city-council_agenda-packet\.txt\t2026-11-09\tRegular City Council Meeting Agenda\thttps:\S+_11092026-2991\tPosted 2026-11-05 13:08\t7\tmixed: 6 of 7 pages OCR/);

    const council = r.items.find((i) => i.files.agenda === '2026-11-09_city-council_agenda.txt');
    assert.equal(council.agendaPages, 2);
    assert.ok(council.agendaItems.some((i) => i.order === 301));
  });

  test('a second run with nothing changed fetches nothing', async () => {
    const r1 = await firstRun();
    const src = fixtures();
    const r2 = await run({ source: src, state: r1.state, today: TODAY, cacheDir: 'cache' });
    assert.equal(r2.firstRun, false);
    assert.equal(r2.floor, '2026-09-13');
    assert.deepEqual(src.downloads, []);
    assert.deepEqual(r2.items, []);
    assert.deepEqual(r2.writes, []);
  });

  test('an amended agenda is fetched again, keeps its file names, and reports what is new', async () => {
    const r1 = await firstRun();
    const amended = read('category_49.html')
      .replace('Posted <abbr title="November">Nov</abbr> 5, 2026 1:08 PM', 'Amended <abbr title="November">Nov</abbr> 6, 2026 9:15 AM')
      .replace('Regular City Council Meeting Agenda (PDF)', 'Revised Regular City Council Meeting Agenda (PDF)');
    const extra = COUNCIL.map((p, i) => (i === 1 ? { ...p, text: p.text.replace('Unfinished Business', '13. Order #302-City Clerk-New business added.\nUnfinished Business') } : p));
    const src = fixtures({ lists: { 49: amended }, pages: { '_11092026-2991': extra } });
    const r2 = await run({ source: src, state: r1.state, today: TODAY, cacheDir: 'cache' });
    assert.deepEqual(src.downloads.map((u) => u.split('-').pop()), ['2991']);
    const it = r2.items[0];
    assert.equal(it.revision, true);
    assert.equal(it.files.agenda, '2026-11-09_city-council_agenda.txt', 'a retitled revision keeps its name');
    assert.deepEqual(it.added.map((i) => i.order), [302]);
    assert.match(renderReport(r2, { runDate: TODAY }), /\(revised\)[\s\S]*New on this revision \(1\)[\s\S]*Order #302/);
  });

  test('--since on a later run reaches rows the first run only baselined', async () => {
    const r1 = await firstRun();
    const src = fixtures();
    const r2 = await run({ source: src, state: r1.state, today: TODAY, cacheDir: 'cache', since: '2026-10-19', only: ['city-council'] });
    assert.deepEqual(src.downloads.map((u) => u.split('-').pop()).sort(), ['2927', '2941', '2958', '2970', '2971']);
    assert.ok(r2.items.every((i) => !i.revision), 'never filed before, so not a revision');
    assert.ok(r2.items.some((i) => i.files.agenda === '2026-10-26_city-council_cotw-agenda.txt'));
    assert.ok(r2.items.some((i) => i.files.agenda === '2026-10-26_city-council_special-agenda.txt'));
  });

  test('a failed download is reported and retried next run', async () => {
    const url = `${YEAR_URL}_11122026-2992`;
    const r1 = await firstRun({ failDownload: new Set([url]) });
    assert.match(r1.problems.join('\n'), /Deficit Reduction Committee 2026-11-12 .*HTTP 500\. Will retry next run\./);
    assert.ok(r1.state.agendaCenter[2992].failed);
    const src = fixtures();
    const r2 = await run({ source: src, state: r1.state, today: TODAY, cacheDir: 'cache' });
    assert.deepEqual(src.downloads, [url]);
    assert.equal(r2.items[0].files.agenda, '2026-11-12_deficit-reduction-committee_agenda.txt');
    assert.ok(!r2.state.agendaCenter[2992].failed);
  });

  test('a hand-filed vault file of the same name is never overwritten', async () => {
    const src = { ...fixtures(), vaultHas: (rel) => rel === 'reference/planning-board/2026-11-17_planning-board_agenda.txt' };
    const r = await run({ source: src, today: TODAY, cacheDir: 'cache', only: ['planning-board'] });
    assert.equal(r.items[0].files.agenda, '2026-11-17_planning-board_agenda-3000.txt');
  });

  test('a dry run plans but downloads and writes nothing', async () => {
    const src = fixtures();
    const r = await run({ source: src, today: TODAY, cacheDir: 'cache', dryRun: true });
    assert.equal(r.planned.length, 8);
    assert.deepEqual(src.downloads, []);
    assert.deepEqual(r.writes, []);
  });

  test('--only limits the bodies asked about', async () => {
    const src = fixtures();
    await run({ source: src, today: TODAY, cacheDir: 'cache', only: ['city-council'] });
    assert.ok(src.log.every((l) => l.startsWith('POST 49 ')));
  });

  test('school groups: one per date and qualifier, the newest agenda, supporting files as the packet', async () => {
    const src = fixtures();
    const r = await run({ source: src, today: TODAY, cacheDir: 'cache', since: '2026-09-16', only: ['school-committee'] });
    const files = r.items.flatMap((i) => Object.values(i.files)).sort();
    assert.ok(files.includes('2026-09-16_school-committee_agenda.txt'));
    assert.ok(files.includes('2026-09-23_school-committee_cotw-agenda-packet.txt'));
    assert.ok(files.includes('2026-10-28_school-committee_finance-facilities-agenda.txt'));
    assert.ok(files.includes('2026-10-28_school-committee_agenda-packet.txt'), 'the Superintendent Report, no qualifier');
    assert.ok(!src.downloads.some((u) => /173617-951cfcfd/.test(u)), 'no minutes or unrelated files');
    assert.ok(src.downloads.includes('https://4.files.edl.io/081b/09/14/26/162413-87677834-4a91-48e6-ac9d-769abc360abf.pdf'), 'the revised Sep 16 agenda');
    assert.ok(!src.downloads.includes('https://4.files.edl.io/131b/09/11/26/193300-34bf1f02-22a5-4eb6-9dd0-c303a1941edc.pdf'), 'not the superseded one');
    assert.equal(src.downloads.filter((u) => /edl\.io/.test(u)).length, src.downloads.length);
    assert.ok(r.writes.some((w) => w.path === 'reference/school-committee/agendas.tsv'));
  });

  test('a new school file for a meeting already filed rebuilds that group only', async () => {
    const r1 = await run({ source: fixtures(), today: TODAY, cacheDir: 'cache', since: '2026-10-01', only: ['school-committee'] });
    const more = read('school_2026-27.html') + '<a class="attachment-type-pdf" href="https://4.files.edl.io/aaaa/11/10/26/1-x.pdf">2026 10 14 Regular School Committee Presentation</a>';
    const src = { ...fixtures(), async get(url) { return url === SCHOOL.index ? { status: 200, text: read('school_index.html') } : { status: 200, text: more }; } };
    src.downloads = [];
    const r2 = await run({ source: src, state: r1.state, today: TODAY, cacheDir: 'cache', only: ['school-committee'] });
    assert.equal(r2.items.length, 1);
    assert.equal(r2.items[0].date, '2026-10-14');
    assert.equal(r2.items[0].revision, true);
    assert.deepEqual(Object.values(r2.items[0].files).sort(), ['2026-10-14_school-committee_agenda-packet.txt', '2026-10-14_school-committee_agenda.txt']);
  });

  test("a second run on the same day adds to that day's report", async () => {
    const r1 = await firstRun();
    const first = renderReport(r1, { runDate: TODAY });
    const r2 = await run({ source: fixtures(), today: TODAY, cacheDir: 'cache', since: '2026-10-28', only: ['school-committee'] });
    const merged = appendReport(first, renderReport(r2, { runDate: TODAY }), '15:05');
    assert.ok(merged.startsWith(first.replace('agendas: 8', `agendas: ${8 + r2.items.length}`).trimEnd()), 'the first run is kept as it was');
    assert.match(merged, /\n# Later run, 15:05\n\n## School Committee, 2026-10-28/);
    assert.equal((merged.match(/^---$/gm) || []).length, 2, 'one frontmatter block');
  });

  test('a turned page says so in its marker', () => {
    const t = renderText([{ n: 4, method: 'ocr', conf: 79.5, rotated: 270, text: 'x' }], { title: 'T', body: 'B', date: 'd', url: 'u', fetched: 'f', total: 9, part: 'P' });
    assert.match(t, /=== page 4 · OCR 79\.5%, turned 270° ===/);
  });

  test('the report lists items and carries the two rules', async () => {
    const r = await firstRun();
    const md = renderReport(r, { runDate: TODAY });
    assert.match(md, /^---\ndate: 2026-11-12\ntype: agendas-watch\nagendas: 8\n---/);
    assert.match(md, /## City Council, 2026-11-09: Regular City Council Meeting Agenda/);
    assert.match(md, /Order #286-\$100,000 MassDEP CHaRM Facility Grant/);
    assert.match(md, /never quote those/);
    assert.doesNotMatch(md, /—/, 'no em dashes');
  });

  test('ConCom agendas are filed, but the report lists none of their items', async () => {
    const concom = [{ n: 1, method: 'ocr', conf: 90, text: 'Conservation Commission\na. Cont.: 12 Example Avenue, DEP File #5-0000, request to amend Order of Conditions\nb. New: 3 Sample Road, Notice of Intent\nAdjournment\n' }];
    const r = await firstRun({ pages: { '_11172026-3001': concom } });
    const item = r.items.find((i) => i.slug === 'conservation-commission');
    assert.equal(item.itemsWithheld, true);
    assert.deepEqual(item.agendaItems, []);
    assert.deepEqual(r.state.agendaCenter[3001].items, [], 'no addresses kept in state either');
    const text = r.writes.find((w) => w.path === 'reference/conservation-commission/2026-11-17_conservation-commission_agenda.txt').text;
    assert.match(text, /12 Example Avenue/, 'the vault copy keeps the full text');
    const md = renderReport(r, { runDate: TODAY });
    assert.match(md, /## Conservation Commission, 2026-11-17[\s\S]*?Items not listed: this agenda names applicants/);
    assert.doesNotMatch(md, /Example Avenue|Sample Road/);
    const osrc = r.items.find((i) => i.slug === 'open-space-recreation');
    assert.equal(osrc.files.agenda, '2026-11-04_open-space-recreation_agenda.txt');
    assert.ok(osrc.agendaItems.length > 0, 'other bodies keep their item lists');
  });
});

describe('watch list', () => {
  const page = (n, text) => ({ n, method: 'ocr', conf: 85, text });

  test('Flock and plate readers, as the Nov 9 packet OCR reads them', () => {
    const hits = (t) => watchHits([page(1, t)]).map((h) => h.key);
    assert.deepEqual(hits('#120 nn use of and contracts for Automated License Plate Readers and\nassociated software including Flock Safety cameras.'), ['flock']);
    assert.deepEqual(hits('License-plate recognition units on Rantoul St'), ['flock']);
    assert.deepEqual(hits('ALPR policy, GO 2026-02'), ['flock']);
    assert.deepEqual(hits('Order #286 MassDEP CHaRM Facility Grant'), []);
    assert.deepEqual(hits('license renewals; parking plate fees'), [], 'license and plate alone are not enough');
  });

  test('an executive session under 21(a)(4), by number or by purpose', () => {
    const hits = (t) => watchHits([page(1, t)]).map((h) => h.key);
    assert.deepEqual(hits('Motion to enter executive session pursuant to M.G.L. c. 30A, § 21(a){4), to discuss'), ['security-session'], 'OCR brace');
    assert.deepEqual(hits('to discuss the deployment of security personnel or devices'), ['security-session']);
    assert.deepEqual(hits('pursuant to M.G.L. c. 30A, § 21(a)(7), to comply with'), [], 'minutes review is (a)(7)');
  });

  test('pages are split between agenda and backup, by their marker numbers', () => {
    const [h] = watchHits([page(1, 'Agenda'), page(2, 'Order #120 Flock cameras')], [page(3, 'x'), page(14, 'Flock Safety contract'), page(15, 'flock renewal')]);
    assert.deepEqual(h, { key: 'flock', label: 'Flock / license plate readers', agenda: [2], packet: [14, 15] });
  });

  test('the report opens with the watch list, page numbers only, never the text', async () => {
    const council = [...COUNCIL.slice(0, 2), ...COUNCIL.slice(2).map((p, i) => (i === 1 ? { ...p, text: 'Letter from a resident at 9 Example Lane about the Flock cameras' } : p))];
    const r = await firstRun({ pages: { '_11092026-2991': council } });
    const item = r.items.find((i) => i.url.includes('_11092026-2991'));
    assert.deepEqual(item.watch.map((h) => [h.key, h.agenda, h.packet]), [['flock', [], [COUNCIL[3].n ?? 4]]]);
    assert.equal(r.items.filter((i) => i.watch.length).length, 1, 'other postings have no hits');
    const md = renderReport(r, { runDate: TODAY });
    const watchAt = md.indexOf('## Watch list');
    assert.ok(watchAt > 0 && watchAt < md.indexOf('## City Council'), 'before the postings');
    assert.match(md, /- \*\*Flock \/ license plate readers\*\*: City Council, 2026-11-09, Regular City Council Meeting Agenda: packet p\. 4/);
    assert.match(md, /## City Council, 2026-11-09: Regular[\s\S]*?- Watch list: Flock \/ license plate readers \(packet p\. 4\)/);
    assert.doesNotMatch(md, /Example Lane/, 'no snippet from the backup');
  });

  test('no hits, no section', async () => {
    const md = renderReport(await firstRun(), { runDate: TODAY });
    assert.doesNotMatch(md, /Watch list/);
  });

  test('school postings are checked too, agenda and supporting documents apart', async () => {
    const r = await firstRun({ pages: { school: [page(1, 'Presentation: police technology, plate readers near schools')] }, run: { since: '2026-09-01', only: ['school-committee'] } });
    const school = r.items.filter((i) => i.slug === 'school-committee' && i.watch.length);
    assert.ok(school.length > 0);
    assert.ok(school.every((i) => i.watch[0].key === 'flock'));
  });
});
