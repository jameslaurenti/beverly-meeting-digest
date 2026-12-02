/**
 * beverly_landuse.test.mjs — tests for the land-use watch. Stdlib only.
 *
 *   node --test beverly_landuse.test.mjs
 *
 * Runs against city pages saved in fixtures/landuse/ (captured 2026-10-23, trimmed to the
 * content and side menu). Document Center answers are the real Location headers from that
 * day. ecode_laws_sample.html is hand-written, because eCode360 answered with a bot check;
 * ecode_blocked.html is that bot check. Never touches the network, the vault or .ingest/.
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  docAnswer, ECODE_LAWS, feedTime, isBotCheck, isLandUseFile, isLandUsePage, PAGES_FEED, pageDocs,
  parcelCounts, parseFeed, parseLaws, projectPages, PROJECTS_PAGE, renderReport, run, stampDay,
  USER_AGENT,
} from './beverly_landuse.mjs';

const FIX = join(import.meta.dirname, 'fixtures', 'landuse');
const read = (f) => readFileSync(join(FIX, f), 'utf8');
const TODAY = '2026-10-23';

/** Location headers the Document Center gave on 2026-10-23. */
const UPLOADS = {
  7697: '/DocumentCenter/View/7697/2026-10-07-37-Enon-SPR-SP-INCL-Set-Public-Hearing-STAMPED?bidId=',
  7716: '/DocumentCenter/View/7716/PTC-2026-Meeting-Schedule_REV-2?bidId=',
  7718: '/DocumentCenter/View/7718/Beverly-Landing-Aff-Housing-Application-10826-v2?bidId=',
  7719: '/DocumentCenter/View/7719/Library-PT-Page-Childrens-Dept-Oct26-PDF?bidId=',
};

/**
 * Serves fixtures for the URLs run() asks for, and logs them. City pages without a fixture
 * answer as a page with no files; anything else fails loudly.
 */
function fixtures({ uploads = UPLOADS, docStatus = {}, laws = read('ecode_blocked.html'), lawsStatus = 403,
  parcels = read('parcels.json') } = {}) {
  const pages = {
    [PROJECTS_PAGE]: read('projects.html'),
    [PAGES_FEED]: read('pages.xml'),
    'https://www.beverlyma.gov/1311': read('page_1311.html'),
    'https://www.beverlyma.gov/723': read('page_723.html'),
    'https://www.beverlyma.gov/338': read('projects.html'),
  };
  return {
    log: [],
    waits: 0,
    async get(url) {
      this.log.push(url);
      if (url === ECODE_LAWS) return { status: lawsStatus, text: laws };
      if (url.includes('/FeatureServer/5/query?')) return { status: 200, text: parcels };
      if (pages[url] != null) return { status: 200, text: pages[url] };
      if (/^https:\/\/www\.beverlyma\.gov\/\d+$/.test(url)) return { status: 200, text: '<div id="page"></div>' };
      throw new Error(`no fixture for ${url}`);
    },
    async locate(url) {
      this.log.push(url);
      const id = Number(url.split('/').pop());
      if (docStatus[id]) return { status: docStatus[id], location: null };
      return uploads[id] ? { status: 301, location: uploads[id] } : { status: 404, location: null };
    },
    async wait() { this.waits++; },
  };
}

const docIds = (log) => log.filter((u) => u.includes('/DocumentCenter/View/')).map((u) => Number(u.split('/').pop()));
const baseline = () => run({ source: fixtures(), today: TODAY });

describe('parsing', () => {
  test('feed times are Beverly wall-clock time; the -0500 label is ignored', () => {
    assert.equal(feedTime('Fri, 9 Oct 2026 08:51 -0500'), '2026-10-09 08:51');
  });

  test('the page-edit feed: 50 pages, newest first, entities decoded', () => {
    const feed = parseFeed(read('pages.xml'));
    assert.equal(feed.length, 50);
    assert.deepEqual(feed[0], { id: 195, title: 'Street Paving', edited: '2026-10-23 14:06' });
    assert.equal(feed.find((e) => e.id === 1311).edited, '2026-10-09 08:51');
    assert.match(feed.find((e) => e.id === 853).title, /Traffic & Safety/);
  });

  test('project pages come from the Projects / Development side menu only', () => {
    const projects = projectPages(read('projects.html'));
    assert.equal(projects.length, 27);
    assert.ok(projects.some((p) => p.id === 1311 && p.title === '37 Enon Street'));
    assert.ok(projects.some((p) => p.title === 'Briscoe Village for Living & the Arts'));
    assert.ok(!projects.some((p) => p.id === 27 || p.id === 571), 'site menu links are not projects');
  });

  test("a project page's files, with the titles the page gives them", () => {
    const docs = pageDocs(read('page_1311.html'));
    assert.equal(docs.length, 13);
    assert.deepEqual(docs[0], { id: 7697, title: '37 Enon Street Public Hearing Notice (pdf)' });
    assert.ok(pageDocs(read('page_723.html')).some((d) => d.id === 7718));
    assert.ok(pageDocs(read('projects.html')).some((d) => /children's play center/.test(d.title)), 'entities decoded');
  });

  test('a Document Center redirect gives the file name and its date prefix', () => {
    assert.deepEqual(docAnswer({ status: 301, location: UPLOADS[7697] }, 7697), {
      hit: true, name: '2026-10-07-37-Enon-SPR-SP-INCL-Set-Public-Hearing-STAMPED', date: '2026-10-07',
    });
    assert.equal(docAnswer({ status: 301, location: UPLOADS[7718] }, 7718).date, null);
    assert.deepEqual(docAnswer({ status: 404 }, 7720), { hit: false });
    assert.equal(docAnswer({ status: 403 }, 7720), null, 'an unexpected answer stops the walk');
    assert.equal(docAnswer({ status: 0 }, 7720), null, 'so does a network error');
  });

  test('land-use file names, by code or by word', () => {
    assert.ok(isLandUseFile('2026-10-07-37-Enon-SPR-SP-INCL-Set-Public-Hearing-STAMPED'));
    assert.ok(isLandUseFile('Beverly-Landing-Aff-Housing-Application-10826-v2'));
    assert.ok(isLandUseFile('ZBA-Decision-12-Main-St'));
    assert.ok(isLandUseFile('Beverly-Landing-Affordable-Homeownership-Flyer_V2'));
    assert.ok(!isLandUseFile('Library-PT-Page-Childrens-Dept-Oct26-PDF'));
    assert.ok(!isLandUseFile('PTC-2026-Meeting-Schedule_REV-2'));
    assert.ok(!isLandUseFile('Spring-Concert-Flyer'), 'SP matches only as a whole word');
  });

  test('land-use and housing page titles', () => {
    for (const t of ['Zoning Board of Appeals', 'Affordable Housing Opportunities and Information',
      'Conservation Commission', 'Current CPA Funding Round (Round 14)', 'Planning Board']) {
      assert.ok(isLandUsePage(t), t);
    }
    for (const t of ['Street Paving', 'Economic & Community Development Council', 'Fire']) {
      assert.ok(!isLandUsePage(t), t);
    }
  });

  test('the bot check is recognized, and a city page is not mistaken for one', () => {
    assert.ok(isBotCheck(read('ecode_blocked.html')));
    assert.ok(!isBotCheck(read('page_1311.html')));
  });

  test('eCode360 entries: title from the link, stamp as a date', () => {
    const laws = parseLaws(read('ecode_laws_sample.html'));
    assert.equal(laws.length, 2);
    assert.equal(laws[0].title, 'Inclusionary Housing Regulations Amendment');
    assert.equal(laws[0].updated, '2026-10-13');
    assert.equal(laws[0].url, 'https://ecode360.com/laws/BE3208-ord-2026-212.pdf');
    assert.equal(laws[1].updated, '2026-08-04');
    assert.equal(stampDay('1792790990'), '2026-10-23');
  });

  test('parcel counts by LAST_EDIT date: 34 since Jan 1, the newest two on Sep 30', () => {
    const counts = parcelCounts(JSON.parse(read('parcels.json')));
    assert.equal(counts[20260930], 2);
    assert.equal(Object.values(counts).reduce((s, n) => s + n, 0), 34);
  });
});

describe('a pass', () => {
  test('first run: the past week of page edits, land-use pages opened, nothing else invented', async () => {
    const source = fixtures();
    const { items, problems, state } = await run({ source, today: TODAY });
    const pages = items.filter((it) => it.kind === 'page');
    assert.equal(pages.length, 11, 'edits from Oct 16 to 23');
    const housing = pages.find((p) => p.id === 723);
    assert.equal(housing.category, 'land use');
    assert.equal(housing.firstLook, true);
    assert.ok(housing.newDocs.some((d) => d.id === 7718));
    assert.equal(pages.find((p) => p.id === 195).category, 'other');
    assert.ok(!items.some((it) => it.kind === 'project'), 'no "newly listed" projects on a first run');
    assert.ok(!items.some((it) => it.kind === 'doc'), 'nothing after the newest id known on Oct 23');
    assert.ok(problems.some((p) => /eCode360.*bot check/.test(p)));
    assert.equal(state.laws, null);
    assert.equal(state.docs.lastId, 7719);
    assert.equal(Object.keys(state.projects).length, 27);
  });

  test('the walk stops after ten empty ids, and every request after the first waits', async () => {
    const source = fixtures();
    await run({ source, today: TODAY });
    assert.deepEqual(docIds(source.log), [7720, 7721, 7722, 7723, 7724, 7725, 7726, 7727, 7728, 7729]);
    assert.equal(source.waits, source.log.length - 1);
    assert.match(USER_AGENT, /beverly-meeting-digest/);
    assert.match(USER_AGENT, /https:\/\/www\.jameslaurenti\.com\/beverly\/digest/);
  });

  test('a second run with nothing new reports nothing', async () => {
    const first = await baseline();
    const second = await run({ source: fixtures(), state: first.state, today: TODAY });
    assert.deepEqual(second.items, []);
  });

  test('new uploads are named; an empty id between them is kept to recheck', async () => {
    const { state } = await baseline();
    state.docs = { lastId: 7716, gaps: {} };
    const source = fixtures();
    const { items, state: next } = await run({ source, state, today: TODAY });
    const docs = items.filter((it) => it.kind === 'doc');
    assert.deepEqual(docs.map((d) => [d.id, d.landUse]), [[7718, true], [7719, false]]);
    assert.deepEqual(Object.keys(next.docs.gaps), ['7717']);
    assert.equal(next.docs.lastId, 7719);
    assert.equal(docIds(source.log).at(-1), 7729);
  });

  test('an id that was empty and now has a file is reported once; old gaps are dropped', async () => {
    const { state } = await baseline();
    state.docs = { lastId: 7719, gaps: { 7717: '2026-10-20', 7650: '2026-09-01' } };
    const source = fixtures({ uploads: { ...UPLOADS, 7717: '/DocumentCenter/View/7717/ZBA-Legal-Notice?bidId=' } });
    const { items, state: next } = await run({ source, state, today: TODAY });
    const late = items.find((it) => it.kind === 'doc');
    assert.equal(late.id, 7717);
    assert.equal(late.late, true);
    assert.deepEqual(next.docs.gaps, {});
    assert.ok(!docIds(source.log).includes(7650));
  });

  test('an unexpected answer stops the walk where it is', async () => {
    const source = fixtures({ uploads: { ...UPLOADS, 7720: '/DocumentCenter/View/7720/PB-Agenda?bidId=' }, docStatus: { 7721: 429 } });
    const { items, problems, state } = await run({ source, today: TODAY });
    assert.deepEqual(items.filter((it) => it.kind === 'doc').map((d) => d.id), [7720]);
    assert.ok(problems.some((p) => /HTTP 429 at id 7721/.test(p)));
    assert.equal(state.docs.lastId, 7720);
    assert.equal(docIds(source.log).at(-1), 7721);
  });

  test('a run of uploads stops at the per-run cap', async () => {
    const many = {};
    for (let id = 7720; id < 8000; id++) many[id] = `/DocumentCenter/View/${id}/File-${id}?bidId=`;
    const { problems, state } = await run({ source: fixtures({ uploads: many }), today: TODAY });
    assert.equal(state.docs.lastId, 7869);
    assert.ok(problems.some((p) => /150-id cap/.test(p)));
  });

  test('a project page edit lists only the files new since the last look', async () => {
    const { state } = await baseline();
    state.pages[1311] = { title: '37 Enon Street', edited: '2026-10-01 09:00', docs: [7688, 7689, 7690, 7691, 7692, 7693, 7694, 7695, 7696] };
    const { items } = await run({ source: fixtures(), state, today: TODAY });
    const enon = items.find((it) => it.id === 1311);
    assert.equal(enon.category, 'project');
    assert.equal(enon.firstLook, false);
    assert.deepEqual(enon.newDocs.map((d) => d.id), [7697, 7698, 7700, 7699]);
  });

  test('a page newly listed under Projects / Development is reported', async () => {
    const { state } = await baseline();
    delete state.projects[1311];
    const { items } = await run({ source: fixtures(), state, today: TODAY });
    assert.deepEqual(items.filter((it) => it.kind === 'project').map((p) => p.title), ['37 Enon Street']);
  });

  test('--since re-reports older edits: the 37 Enon page, the index and the ZBA page', async () => {
    const { state } = await baseline();
    const { items } = await run({ source: fixtures(), state, since: '2026-10-07', today: TODAY });
    const byId = Object.fromEntries(items.filter((it) => it.kind === 'page').map((p) => [p.id, p.category]));
    assert.equal(byId[1311], 'project');
    assert.equal(byId[338], 'project');
    assert.equal(byId[326], 'land use');
  });

  test('eCode360 from a saved page: listed first, then new, restamped and dropped entries', async () => {
    const sample = read('ecode_laws_sample.html');
    const first = await run({ source: fixtures(), lawsHtml: sample, today: TODAY });
    assert.deepEqual(first.items.filter((it) => it.kind === 'law').map((l) => l.change), ['listed', 'listed']);
    const changed = sample
      .replace('data-updated-on="08/04/2026"', 'data-updated-on="10/20/2026"')
      .replace('>Inclusionary Housing Regulations Amendment<', '>Accessory Dwelling Units Amendment<');
    const second = await run({ source: fixtures(), state: first.state, lawsHtml: changed, today: TODAY });
    const laws = Object.fromEntries(second.items.filter((it) => it.kind === 'law').map((l) => [l.title, l.change]));
    assert.deepEqual(laws, {
      'Accessory Dwelling Units Amendment': 'new',
      'Sample Ordinance For Tests': 'restamped',
      'Inclusionary Housing Regulations Amendment': 'no longer listed',
    });
  });

  test('a blocked eCode360 keeps what was known', async () => {
    const first = await run({ source: fixtures(), lawsHtml: read('ecode_laws_sample.html'), today: TODAY });
    const second = await run({ source: fixtures(), state: first.state, today: TODAY });
    assert.deepEqual(second.state.laws, first.state.laws);
    assert.ok(!second.items.some((it) => it.kind === 'law'));
  });

  test('parcel edits are counted per date against the last run', async () => {
    const { state } = await baseline();
    state.parcels.counts[20260930] = 1;
    const { items } = await run({ source: fixtures(), state, today: TODAY });
    assert.deepEqual(items.filter((it) => it.kind === 'parcels'), [{ kind: 'parcels', day: '2026-09-30', parcels: 1 }]);
  });

  test('a feed that no longer reaches back to the last run is flagged', async () => {
    const { state } = await baseline();
    state.lastRun = '2026-08-01';
    const { problems } = await run({ source: fixtures(), state, today: TODAY });
    assert.ok(problems.some((p) => /edits in between may be missing/.test(p)));
  });
});

describe('the report', () => {
  test('front matter, land-use uploads ahead of the rest, links, and no em dashes', async () => {
    const { state } = await baseline();
    state.docs = { lastId: 7716, gaps: {} };
    const result = await run({ source: fixtures(), state, since: '2026-10-07', today: TODAY });
    const md = renderReport(result, { runDate: TODAY, since: '2026-10-07' });
    assert.match(md, /^---\ndate: 2026-10-23/);
    assert.match(md, /review_status: unreviewed/);
    assert.match(md, /### \[37 Enon Street\]\(https:\/\/www\.beverlyma\.gov\/1311\), edited 2026-10-09 08:51/);
    assert.match(md, /\[7718\]\(https:\/\/www\.beverlyma\.gov\/DocumentCenter\/View\/7718\)/);
    assert.ok(md.indexOf('Beverly-Landing') < md.indexOf('Other uploads'));
    assert.ok(md.indexOf('Other uploads') < md.indexOf('Library-PT-Page'));
    assert.match(md, /eCode360 New Laws: blocked by a bot check/);
    assert.match(md, /- and 16 older files, not listed/, 'a first look at a long page shows its newest files');
    assert.match(md, /Not covered: OpenGov/);
    assert.ok(!md.includes('—'), 'no em dashes');
  });
});
