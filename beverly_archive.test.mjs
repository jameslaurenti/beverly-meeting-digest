/**
 * beverly_archive.test.mjs — tests for the Laserfiche archive reader. Stdlib only.
 *
 *   node --test beverly_archive.test.mjs
 *
 * Runs against WebLink answers saved in fixtures/archive/ on 2026-11-19: the Planning Board
 * folder (3480), its 2021 subfolder (29031), the City Council 2026 subfolder (393050, scans
 * named by scan time), document info and two pages of text for the 2021-03-30 minutes
 * (391551), and page 1 of a 2026 Council scan with no text layer (393051). Never touches the
 * network, the vault or .ingest/: pulls write to a temporary folder.
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  BOARDS, PINNED_SHA256, docDate, docKind, entryFromRow, fileNameFor, findIn, folderYear, parseTsv,
  parseYears, proxyFromEnv, pull, renderDoc, target, tidy, tlsVerdict,
} from './beverly_archive.mjs';

const FIX = join(import.meta.dirname, 'fixtures', 'archive');
const json = (f) => JSON.parse(readFileSync(join(FIX, f), 'utf8'));
const listing = (f) => json(f).data;

describe('tlsVerdict', () => {
  test('a certificate that verifies is accepted', () => {
    assert.equal(tlsVerdict({ authorizationError: null, fingerprint256: 'X' }).ok, true);
  });
  test('the pinned certificate is accepted when expiry is its only fault', () => {
    const v = tlsVerdict({ authorizationError: 'CERT_HAS_EXPIRED', fingerprint256: PINNED_SHA256 });
    assert.equal(v.ok, true);
    assert.match(v.reason, /pinned/);
  });
  test('an expired certificate with another fingerprint is refused', () => {
    assert.equal(tlsVerdict({ authorizationError: 'CERT_HAS_EXPIRED', fingerprint256: 'AA:BB' }).ok, false);
  });
  test('the pinned certificate is refused for any fault other than expiry', () => {
    for (const err of ['SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'CERT_REVOKED']) {
      assert.equal(tlsVerdict({ authorizationError: err, fingerprint256: PINNED_SHA256 }).ok, false, err);
    }
  });
  test('a certificate for another host is refused even if pinned and otherwise fine', () => {
    assert.equal(tlsVerdict({ authorizationError: null, fingerprint256: PINNED_SHA256, identityError: new Error('x') }).ok, false);
    assert.equal(tlsVerdict({ authorizationError: 'CERT_HAS_EXPIRED', fingerprint256: PINNED_SHA256, identityError: new Error('x') }).ok, false);
  });
});

describe('proxyFromEnv', () => {
  const H = 'lfserver.beverlyma.gov';
  test('none set means a direct connection', () => {
    assert.equal(proxyFromEnv({}, H), null);
  });
  test('reads host, port and credentials', () => {
    const p = proxyFromEnv({ HTTPS_PROXY: 'http://user:p%40ss@proxy.internal:3128' }, H);
    assert.equal(p.host, 'proxy.internal');
    assert.equal(p.port, 3128);
    assert.equal(p.auth, `Basic ${Buffer.from('user:p@ss').toString('base64')}`);
  });
  test('no credentials, no header', () => {
    assert.equal(proxyFromEnv({ https_proxy: 'http://10.0.0.1:8080' }, H).auth, null);
  });
  test('NO_PROXY covering the host means direct', () => {
    assert.equal(proxyFromEnv({ HTTPS_PROXY: 'http://p:1', NO_PROXY: 'localhost,.beverlyma.gov' }, H), null);
    assert.equal(proxyFromEnv({ HTTPS_PROXY: 'http://p:1', NO_PROXY: 'beverlyma.gov' }, H), null);
    assert.equal(proxyFromEnv({ HTTPS_PROXY: 'http://p:1', NO_PROXY: '*' }, H), null);
    assert.notEqual(proxyFromEnv({ HTTPS_PROXY: 'http://p:1', NO_PROXY: 'notbeverlyma.gov,example.com' }, H), null);
  });
  test('an https:// proxy is refused rather than half-supported', () => {
    assert.throws(() => proxyFromEnv({ HTTPS_PROXY: 'https://p:1' }, H));
  });
});

describe('listing rows', () => {
  test('year folders and documents with page counts and dates', () => {
    const years = listing('folder_3480_planning-board.json').results.map(entryFromRow);
    assert.equal(years.length, 30);
    assert.ok(years.every((e) => e.folder));
    assert.deepEqual(years.slice(0, 2).map((e) => [e.id, e.name]), [[3498, '1996'], [3517, '1997']]);
    const docs = listing('folder_29031_pb-2021.json').results.map(entryFromRow);
    const mar9 = docs.find((e) => e.id === 391550);
    assert.equal(mar9.folder, false);
    assert.equal(mar9.name, '03.09.2021 BPD Minutes');
    assert.equal(mar9.pages, 6);
    assert.equal(mar9.modified, '4/28/2021 3:40:30 PM');
  });
  test('folderYear reads a year folder and ignores others', () => {
    assert.equal(folderYear('2021'), 2021);
    assert.equal(folderYear('2006-2007'), 2006);
    assert.equal(folderYear('Committee of the Whole'), null);
  });
});

describe('docDate and docKind', () => {
  const cases = [
    ['03.09.2021 BPD Minutes', 2021, '2021-03-09'],
    ['05.04.2021 BPB Minutes', 2021, '2021-05-04'],
    ['1998-01-05', 1998, '1998-01-05'],
    ['5-4-21 minutes', 2021, '2021-05-04'],
    ['March 9, 2021 Meeting', 2021, '2021-03-09'],
    ['Sept. 22, 2021', 2021, '2021-09-22'],
    ['20260203114429368', 2026, null],
    ['20260909092505083 (1)', 2026, null],
    ['03.09.2012 minutes', 2021, null],
    ['Annual report', null, null],
  ];
  for (const [name, year, want] of cases) {
    test(`${name} -> ${want}`, () => assert.equal(docDate(name, year), want));
  }
  test('every 2021 Planning Board name gives its date', () => {
    for (const e of listing('folder_29031_pb-2021.json').results.map(entryFromRow)) {
      assert.match(docDate(e.name, 2021) || '', /^2021-\d\d-\d\d$/, e.name);
    }
  });
  test('kinds', () => {
    assert.equal(docKind('03.09.2021 BPD Minutes'), 'minutes');
    assert.equal(docKind('1998-01-05'), 'minutes');
    assert.equal(docKind('Agenda 3-9-21'), 'agenda');
    assert.equal(docKind('Decision 38 Standley'), 'decision');
    assert.equal(docKind('20260203114429368'), 'minutes');
    assert.equal(docKind('Capital Improvement Plan 2004-2'), 'doc');
  });
});

describe('file names and targets', () => {
  test('a dated document takes the bare name, a second one its id', () => {
    const taken = new Set();
    const a = fileNameFor({ id: 1, date: '2021-03-09', year: 2021, kind: 'minutes', prefix: 'planning-board' }, taken);
    assert.equal(a, '2021-03-09_planning-board_minutes.txt');
    taken.add(a);
    assert.equal(fileNameFor({ id: 2, date: '2021-03-09', year: 2021, kind: 'minutes', prefix: 'planning-board' }, taken),
      '2021-03-09_planning-board_minutes-2.txt');
  });
  test('an undated document files under its folder year with its id', () => {
    assert.equal(fileNameFor({ id: 393051, date: null, year: 2026, kind: 'minutes', prefix: 'city-council' }),
      '2026_city-council_minutes-393051.txt');
  });
  test('registry slugs file under reference/<slug>/archive, other folders under reference/laserfiche', () => {
    const t = target('planning-board', 'V');
    assert.equal(t.folderId, 3480);
    assert.match(t.dir.replaceAll('\\', '/'), /V\/reference\/planning-board\/archive$/);
    assert.equal(target('3480', 'V').slug, 'planning-board');
    const raw = target('1082', 'V');
    assert.equal(raw.slug, null);
    assert.equal(raw.prefix, 'lf1082');
    assert.match(raw.dir.replaceAll('\\', '/'), /V\/reference\/laserfiche\/1082$/);
    assert.throws(() => target('design-review', 'V'), /neither a registry slug/);
  });
  test('every mapped slug is in the vault registry', () => {
    const registry = ['city-council', 'school-committee', 'finance-committee', 'deficit-reduction-committee',
      'community-preservation-committee', 'commission-on-disabilities', 'solid-waste-recycling', 'planning-board',
      'zoning-board-of-appeals', 'conservation-commission', 'board-of-health', 'licensing-board', 'parks-and-recreation',
      'historic-district-commission', 'harbor-management', 'council-on-aging', 'human-rights-committee',
      'library-trustees', 'airport-commission', 'open-space-recreation', 'financial-forecast-committee', 'former-varian-site'];
    for (const s of Object.keys(BOARDS)) assert.ok(registry.includes(s), s);
  });
  test('parseYears', () => {
    assert.deepEqual(parseYears('2019-2021'), [2019, 2021]);
    assert.deepEqual(parseYears('2021'), [2021, 2021]);
    assert.equal(parseYears(undefined), null);
    assert.throws(() => parseYears('last year'));
  });
});

describe('text', () => {
  test('tidy keeps lines and drops the tab padding Laserfiche stores', () => {
    const raw = json('text_391551_p1.json').data.text;
    const t = tidy(raw);
    assert.match(t, /^Beverly Planning Board$/m);
    assert.doesNotMatch(t, /\t/);
    assert.match(t, /38 Standlev Street/);   // the archive's own OCR slip, kept as stored
  });
  test('findIn gives page and line', () => {
    const doc = renderDoc({ path: 'p', name: 'n', id: 1, date: null, kind: 'minutes', method: 'layer', modified: '', retrieved: 'r' },
      [{ n: 1, text: 'nothing here' }, { n: 2, text: 'a\nOSRD Waiver Request, 38 Standley Street\nb' }]);
    assert.deepEqual(findIn(doc, 'standley street'), [{ page: 2, line: 'OSRD Waiver Request, 38 Standley Street' }]);
    assert.deepEqual(findIn(doc, 'Laserfiche'), [], 'the header is not searched');
  });
});

/** A fake archive built from the fixtures. */
function fakeSource({ pb2021 = listing('folder_29031_pb-2021.json') } = {}) {
  const pages = { 1: json('text_391551_p1.json').data.text, 2: json('text_391551_p2.json').data.text };
  const calls = [];
  return {
    calls,
    async list(id) {
      calls.push(`list ${id}`);
      if (id === 3480) return { ...pick(listing('folder_3480_planning-board.json')) };
      if (id === 29031) return { ...pick(pb2021) };
      if (id === 393050) return { ...pick(listing('folder_393050_cc-2026.json')) };
      return { name: String(id), path: `\\x\\${id}`, entries: [] };
    },
    async info() { return { pages: 2 }; },
    async page(id, n) {
      calls.push(`page ${id} ${n}`);
      if (id > 393000) return n <= 2 ? json('text_393051_p1_scan.json').data.text : null;   // 2026 scans
      return n <= 2 ? pages[n] : null;
    },
    async file() { return null; },
  };
}
const pick = (d) => ({ name: d.name, path: d.path, entries: d.results.map(entryFromRow) });

describe('pull', () => {
  const quiet = () => {};
  test('files each 2021 document once, writes archive.tsv, and skips unchanged documents next time', async () => {
    const vault = mkdtempSync(join(tmpdir(), 'archive-test-'));
    try {
      const tgt = target('planning-board', vault);
      const state = {};
      const src = fakeSource();
      const c = await pull({ source: src, tgt, state, years: [2021, 2021], today: '2026-11-19', log: quiet });
      assert.equal(c.filed, 14);
      assert.ok(!src.calls.includes('list 3498'), '1996 folder is not opened');
      const files = readdirSync(tgt.dir).sort();
      assert.ok(files.includes('2021-03-30_planning-board_minutes.txt'));
      assert.ok(files.includes('archive.tsv'));
      const text = readFileSync(join(tgt.dir, '2021-03-30_planning-board_minutes.txt'), 'utf8');
      assert.match(text, /View: https:\/\/lfserver\.beverlyma\.gov\/WebLink\/DocView\.aspx\?id=391551/);
      assert.match(text, /=== page 2 ===/);
      const rows = parseTsv(readFileSync(join(tgt.dir, 'archive.tsv'), 'utf8'));
      assert.equal(rows.size, 14);
      assert.equal(rows.get('391551').date, '2021-03-30');

      const again = await pull({ source: fakeSource(), tgt, state, years: [2021, 2021], today: '2026-11-20', log: quiet });
      assert.equal(again.filed, 0);
      assert.equal(again.unchanged, 14);
    } finally { rmSync(vault, { recursive: true, force: true }); }
  });

  test('a scan with no text layer is OCR\'d from a WebLink PDF and filed with its confidence', async () => {
    const vault = mkdtempSync(join(tmpdir(), 'archive-test-'));
    try {
      const tgt = { folderId: 393050, slug: 'city-council', prefix: 'city-council', dir: join(vault, 'cc') };
      const src = fakeSource();
      const asked = [];
      const c = await pull({
        source: { ...src, list: async () => pick(listing('folder_393050_cc-2026.json')),
          pdf: async (id, n) => { asked.push([id, n]); return { body: Buffer.from('%PDF'), ext: 'pdf' }; } },
        readText: (id, file) => (file?.ext === 'pdf'
          ? [{ n: 1, text: `City Council minutes, scanned document ${id}, read by OCR here`, method: 'ocr', conf: 88 },
             { n: 2, text: 'second page of the scan, also read by OCR', method: 'ocr', conf: 92 }]
          : null),
        tgt, state: {}, log: quiet });
      assert.equal(c.filed, 8);
      assert.equal(c.ocr, 8);
      assert.deepEqual(asked[0], [393051, 2], 'asks WebLink for every page');
      const text = readFileSync(join(tgt.dir, '2026_city-council_minutes-393051.txt'), 'utf8');
      assert.match(text, /^Text: ocr \(doc_text\.py, mean 90%\)/m);
      assert.match(text, /^=== page 2 · OCR 92% ===$/m);
      assert.deepEqual(findIn(text, 'second page'), [{ page: 2, line: 'second page of the scan, also read by OCR' }]);
    } finally { rmSync(vault, { recursive: true, force: true }); }
  });

  test('with OCR off, a scan with no text layer is recorded, not filed, and picked up later', async () => {
    const vault = mkdtempSync(join(tmpdir(), 'archive-test-'));
    try {
      const tgt = { folderId: 393050, slug: 'city-council', prefix: 'city-council', dir: join(vault, 'cc') };
      const src = fakeSource();
      const state = {};
      const c = await pull({ source: { ...src, list: async () => pick(listing('folder_393050_cc-2026.json')) },
        tgt, state, ocr: false, log: quiet });
      assert.equal(c.filed, 0);
      assert.equal(c.noText, 8);
      assert.deepEqual(readdirSync(tgt.dir), ['archive.tsv']);
      const rows = parseTsv(readFileSync(join(tgt.dir, 'archive.tsv'), 'utf8'));
      assert.equal(rows.get('393051').text, 'none');

      const later = await pull({
        source: { ...src, list: async () => pick(listing('folder_393050_cc-2026.json')),
          pdf: async () => ({ body: Buffer.from('%PDF'), ext: 'pdf' }) },
        readText: () => [{ n: 1, text: 'minutes text recovered by OCR on the second run', conf: 90 }],
        tgt, state, log: quiet });
      assert.equal(later.filed, 8, 'unfiled scans are retried once OCR is on');
    } finally { rmSync(vault, { recursive: true, force: true }); }
  });

  test('a file the script did not write is never overwritten', async () => {
    const vault = mkdtempSync(join(tmpdir(), 'archive-test-'));
    try {
      const tgt = target('planning-board', vault);
      mkdirSync(tgt.dir, { recursive: true });
      writeFileSync(join(tgt.dir, '2021-03-30_planning-board_minutes.txt'), 'hand-filed');
      const c = await pull({ source: fakeSource(), tgt, state: {}, years: [2021, 2021], log: quiet });
      assert.equal(readFileSync(join(tgt.dir, '2021-03-30_planning-board_minutes.txt'), 'utf8'), 'hand-filed');
      assert.ok(readdirSync(tgt.dir).includes('2021-03-30_planning-board_minutes-391551.txt'));
      assert.equal(c.filed, 14);
    } finally { rmSync(vault, { recursive: true, force: true }); }
  });

  test('a dry run lists and writes nothing', async () => {
    const vault = mkdtempSync(join(tmpdir(), 'archive-test-'));
    try {
      const tgt = target('planning-board', vault);
      const lines = [];
      const src = fakeSource();
      await pull({ source: src, tgt, state: {}, years: [2021, 2021], dryRun: true, log: (l) => lines.push(l) });
      assert.equal(lines.length, 14);
      assert.ok(!src.calls.some((c) => c.startsWith('page')));
      assert.throws(() => readdirSync(tgt.dir));
    } finally { rmSync(vault, { recursive: true, force: true }); }
  });
});
