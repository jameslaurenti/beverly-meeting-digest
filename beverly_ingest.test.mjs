/**
 * beverly_ingest.test.mjs — filing-decision tests. Stdlib only.
 *
 *   node --test beverly_ingest.test.mjs
 *
 * Works in a throwaway temp directory. Never reads or writes the vault, never calls
 * yt-dlp or the network.
 */

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  classify, filedVideoId, parseQualifier, parseSubtype, placement, releaseParked, renderTranscript,
} from './beverly_ingest.mjs';

const scratch = mkdtempSync(join(tmpdir(), 'beverly-ingest-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

let n = 0;
const freshDir = () => mkdtempSync(join(scratch, `case${n++}-`));

// The two real recordings behind the bug: both School Committee, both 2026-09-23.
const FNF = {
  videoId: '9CEKkFRbIEg', slug: 'school-committee', date: '2026-09-23',
  title: 'School Committee: Finance & Facilities/Committee of the Whole Mtg 09/23/2026 (hybrid with captions)',
  subtype: 'Committee of the Whole, hybrid', lang: 'en-orig', duration: '02:54:25',
};
const CISL = {
  videoId: 'raCv_1lA-Uc', slug: 'school-committee', date: '2026-09-23',
  title: 'Beverly School Committee: CISL Meeting 09/23/2026',
  subtype: null, lang: 'en-orig', duration: '01:00:00',
};

// The two real recordings of 2026-10-19: the regular Council meeting and the joint
// committee meeting on the Flock cameras, whose title never says "City Council".
const COUNCIL = {
  videoId: 'Oh_fs6QibXs', slug: 'city-council', date: '2026-10-19',
  title: 'Beverly City Council Meeting 10/19/2026',
  subtype: null, lang: 'en-orig', duration: '03:00:00',
};
const JOINT = {
  videoId: 'x_567bYRlvc', slug: 'city-council', date: '2026-10-19',
  title: 'Joint Meeting of Legal Affairs / Public Services / Committee of the Whole 10/19/2026',
  subtype: 'Committee of the Whole', lang: 'en-orig', duration: '02:00:00',
};

// Real School Committee Committee of the Whole titles, all filed as school-committee.
const SC_COTW = [
  'School Committee: Committee of the Whole Mtg 08/26/2026 (hybrid with captions)',
  'School Committee: Committee of the Whole Mtg 06/24/2026 (hybrid with captions)',
  FNF.title,
];

/** Writes a transcript exactly as ingest would, so the test reads what ingest writes. */
function fileAsIngest(dir, name, item) {
  const parsed = { blocks: [{ t: 0, words: ['test'] }], wordCount: 1, lastMs: 0 };
  writeFileSync(join(dir, name), renderTranscript(item, parsed));
}

/** A hand-filed Granola transcript: no source_video_id, `source` URL or null. */
function fileAsGranola(dir, name, source) {
  writeFileSync(join(dir, name),
    `---\ndate: 2026-09-09\nbody: school-committee\nsource: ${source}\ntranscript_source: Granola\n---\n\nThem: test\n`);
}

describe('classify', () => {
  test('a joint Council committee meeting is the Council, though its title never says so', () => {
    assert.equal(classify(JOINT.title), 'city-council');
    assert.equal(classify(COUNCIL.title), 'city-council');
  });

  test('Council standing committees on their own, in either spelling', () => {
    assert.equal(classify('Legal Affairs Committee Meeting 11/09/2026'), 'city-council');
    assert.equal(classify('Public Service Committee Meeting 11/09/2026'), 'city-council');
    assert.equal(classify('Public Services Committee Meeting 11/09/2026'), 'city-council');
  });

  test('Financial Forecast Committee has its own slug, not finance-committee', () => {
    assert.equal(classify('Financial Forecast Committee Meeting 11/17/2026'), 'financial-forecast-committee');
  });

  test('a School Committee Committee of the Whole stays school-committee', () => {
    for (const title of SC_COTW) assert.equal(classify(title), 'school-committee', title);
  });

  test('Finance & Property alone is unchanged, still finance-committee', () => {
    assert.equal(classify('Finance & Property Committee Meeting 11/09/2026'), 'finance-committee');
  });

  test('the Department of Public Services is not a Council committee', () => {
    assert.equal(classify('Department of Public Services Budget Hearing 11/09/2026'), 'unclassified');
  });

  test('Commission on Disabilities, including BevCam\'s "Commision" misspelling', () => {
    assert.equal(classify('Commission on Disabilities Meeting: 09-24-2026'), 'commission-on-disabilities');
    assert.equal(classify('Commision on Disabilities Meeting 10/22/2026'), 'commission-on-disabilities');
  });

  test('the Varian PIP meeting files under the site, not a city body', () => {
    assert.equal(classify('Former Varian Site Public Involvement Plan (PIP) Meeting of 09/30/2026'), 'former-varian-site');
  });
});

describe('releaseParked', () => {
  test('a parked item whose title now classifies is queued; the rest stay parked', () => {
    const items = {
      [JOINT.videoId]: { status: 'unclassified', videoId: JOINT.videoId, title: JOINT.title, date: JOINT.date },
      BBBBBBBBBBB: {
        status: 'unclassified', videoId: 'BBBBBBBBBBB', date: '2026-11-09',
        title: 'Department of Public Services Budget Hearing 11/09/2026',
      },
    };
    const released = releaseParked(items);
    assert.deepEqual(released.map((i) => i.videoId), [JOINT.videoId]);
    assert.equal(items[JOINT.videoId].status, 'waiting');
    assert.equal(items[JOINT.videoId].slug, 'city-council');
    assert.equal(items[JOINT.videoId].subtype, 'Committee of the Whole');
    assert.equal(items.BBBBBBBBBBB.status, 'unclassified');
    assert.equal(items.BBBBBBBBBBB.slug, undefined);
  });
});

describe('parseQualifier', () => {
  test('a joint Council committee meeting qualifies as cotw; the regular meeting does not', () => {
    assert.equal(parseQualifier(JOINT.title, 'city-council'), 'cotw');
    assert.equal(parseQualifier(COUNCIL.title, 'city-council'), null);
  });

  test('School Committee subcommittees', () => {
    assert.equal(parseQualifier(CISL.title, 'school-committee'), 'cisl');
    assert.equal(parseQualifier(FNF.title, 'school-committee'), 'finance-facilities');
    assert.equal(parseQualifier('School Committee: Policy Review Subcommittee 10/01/2026', 'school-committee'), 'policy-review');
  });

  test('a subcommittee comes before a generic form', () => {
    assert.equal(parseQualifier('School Committee: CISL Special Meeting 10/01/2026', 'school-committee'), 'cisl');
  });

  test('subcommittee names are scoped to their body', () => {
    assert.equal(parseQualifier('Beverly City Council Negotiations Update 10/01/2026', 'city-council'), null);
    assert.equal(parseQualifier('Beverly City Council Special Meeting 06/25/2026', 'city-council'), 'special');
  });

  test('no match is null, not a guess', () => {
    assert.equal(parseQualifier('Beverly City Council Meeting 09/08/2026', 'city-council'), null);
  });
});

describe('parseSubtype', () => {
  test('names a School Committee subcommittee', () => {
    assert.equal(parseSubtype(CISL.title, 'school-committee'), 'CISL subcommittee');
    assert.equal(parseSubtype(FNF.title, 'school-committee'),
      'Finance & Facilities subcommittee, Committee of the Whole, hybrid');
  });

  test('titles without a subcommittee are unchanged', () => {
    assert.equal(
      parseSubtype('School Committee: Reg. School Committee Meeting 09/09/2026 (hybrid with captions)', 'school-committee'),
      'hybrid, Regular');
    assert.equal(parseSubtype('Beverly City Council Meeting 09/08/2026', 'city-council'), null);
  });

  test('subcommittee labels are scoped to their body', () => {
    assert.equal(parseSubtype('Beverly City Council Negotiations Update 10/01/2026', 'city-council'), null);
  });
});

describe('filedVideoId', () => {
  test('reads source_video_id from a transcript ingest wrote', () => {
    const dir = freshDir();
    fileAsIngest(dir, 'a.md', FNF);
    assert.equal(filedVideoId(join(dir, 'a.md')), '9CEKkFRbIEg');
  });

  test('handles ids that start with a hyphen or contain an underscore', () => {
    const dir = freshDir();
    fileAsIngest(dir, 'a.md', { ...CISL, videoId: '-CClCziEWoo' });
    fileAsIngest(dir, 'b.md', CISL);
    assert.equal(filedVideoId(join(dir, 'a.md')), '-CClCziEWoo');
    assert.equal(filedVideoId(join(dir, 'b.md')), 'raCv_1lA-Uc');
  });

  test('falls back to the source URL on a Granola transcript', () => {
    const dir = freshDir();
    fileAsGranola(dir, 'a.md', 'https://www.youtube.com/watch?v=aO3GZE4uYMs');
    assert.equal(filedVideoId(join(dir, 'a.md')), 'aO3GZE4uYMs');
  });

  test('is null when the file does not say', () => {
    const dir = freshDir();
    fileAsGranola(dir, 'a.md', 'null');
    assert.equal(filedVideoId(join(dir, 'a.md')), null);
  });

  test('tolerates CRLF line endings', () => {
    const dir = freshDir();
    writeFileSync(join(dir, 'a.md'), '---\r\ndate: 2026-09-23\r\nsource_video_id: 9CEKkFRbIEg\r\n---\r\n');
    assert.equal(filedVideoId(join(dir, 'a.md')), '9CEKkFRbIEg');
  });
});

describe('placement', () => {
  test('empty date files under the bare name', () => {
    assert.deepEqual(placement(FNF, freshDir()), { action: 'file', name: '2026-09-23_school-committee.md' });
  });

  test('the same video already filed is skipped', () => {
    const dir = freshDir();
    fileAsIngest(dir, '2026-09-23_school-committee.md', FNF);
    assert.deepEqual(placement(FNF, dir), { action: 'skip', name: '2026-09-23_school-committee.md' });
  });

  test('REGRESSION 2026-09-23: a second recording of the same body and date is filed, not dropped', () => {
    const dir = freshDir();
    fileAsIngest(dir, '2026-09-23_school-committee.md', FNF);
    assert.deepEqual(placement(CISL, dir), { action: 'file', name: '2026-09-23_school-committee_cisl.md' });
  });

  test('once filed under a qualified name, it is skipped on the next run', () => {
    const dir = freshDir();
    fileAsIngest(dir, '2026-09-23_school-committee.md', FNF);
    fileAsIngest(dir, '2026-09-23_school-committee_cisl.md', CISL);
    assert.deepEqual(placement(CISL, dir), { action: 'skip', name: '2026-09-23_school-committee_cisl.md' });
    assert.deepEqual(placement(FNF, dir), { action: 'skip', name: '2026-09-23_school-committee.md' });
  });

  test('another body on the same date does not collide', () => {
    const dir = freshDir();
    fileAsIngest(dir, '2026-09-23_school-committee.md', FNF);
    const council = { ...CISL, videoId: 'AAAAAAAAAAA', slug: 'city-council', title: 'Beverly City Council Meeting 09/23/2026' };
    assert.deepEqual(placement(council, dir), { action: 'file', name: '2026-09-23_city-council.md' });
  });

  test('an existing file with no video id is a collision, not "already filed"', () => {
    const dir = freshDir();
    fileAsGranola(dir, '2026-09-23_school-committee.md', 'null');
    const r = placement(CISL, dir);
    assert.equal(r.action, 'collision');
    assert.match(r.reason, /no source_video_id/);
  });

  test('a different video whose title matches no qualifier is a collision', () => {
    const dir = freshDir();
    fileAsIngest(dir, '2026-09-23_school-committee.md', FNF);
    const r = placement({ ...CISL, title: 'Beverly School Committee Meeting 09/23/2026' }, dir);
    assert.equal(r.action, 'collision');
    assert.match(r.reason, /no registered qualifier/);
  });

  test('a qualified name held by a third video is a collision, never an overwrite', () => {
    const dir = freshDir();
    fileAsIngest(dir, '2026-09-23_school-committee.md', FNF);
    fileAsIngest(dir, '2026-09-23_school-committee_cisl.md', { ...CISL, videoId: 'BBBBBBBBBBB' });
    const r = placement(CISL, dir);
    assert.equal(r.action, 'collision');
    assert.match(r.reason, /_cisl\.md already holds BBBBBBBBBBB/);
  });

  test('dry run: two new same-day recordings get distinct names via `claimed`', () => {
    const dir = freshDir(); // nothing on disk, as in a dry run
    const claimed = new Map();
    const first = placement(FNF, dir, claimed);
    claimed.set(first.name, FNF.videoId);
    const second = placement(CISL, dir, claimed);
    assert.deepEqual(first, { action: 'file', name: '2026-09-23_school-committee.md' });
    assert.deepEqual(second, { action: 'file', name: '2026-09-23_school-committee_cisl.md' });
  });
});

describe('placement, 2026-10-19: regular Council meeting and joint committee meeting', () => {
  const BARE = '2026-10-19_city-council.md';
  const COTW = '2026-10-19_city-council_cotw.md';

  test('regular meeting files first, then the joint meeting takes cotw', () => {
    const dir = freshDir();
    assert.deepEqual(placement(COUNCIL, dir, new Map(), [COUNCIL, JOINT]), { action: 'file', name: BARE });
    fileAsIngest(dir, BARE, COUNCIL);
    assert.deepEqual(placement(JOINT, dir, new Map(), [JOINT]), { action: 'file', name: COTW });
  });

  test('joint meeting captions first: it takes cotw and leaves the bare name to the regular meeting', () => {
    const dir = freshDir();
    assert.deepEqual(placement(JOINT, dir, new Map(), [COUNCIL, JOINT]), { action: 'file', name: COTW });
    fileAsIngest(dir, COTW, JOINT);
    assert.deepEqual(placement(COUNCIL, dir, new Map(), [COUNCIL]), { action: 'file', name: BARE });
    fileAsIngest(dir, BARE, COUNCIL);
    assert.deepEqual(placement(JOINT, dir, new Map(), []), { action: 'skip', name: COTW });
    assert.deepEqual(placement(COUNCIL, dir, new Map(), []), { action: 'skip', name: BARE });
  });

  test('dry run, joint meeting first in queue order: same two names', () => {
    const dir = freshDir();
    const claimed = new Map();
    const pending = [JOINT, COUNCIL];
    const first = placement(JOINT, dir, claimed, pending);
    claimed.set(first.name, JOINT.videoId);
    const second = placement(COUNCIL, dir, claimed, pending);
    assert.deepEqual(first, { action: 'file', name: COTW });
    assert.deepEqual(second, { action: 'file', name: BARE });
  });

  test('with no regular meeting pending, the joint meeting takes the bare name as before', () => {
    assert.deepEqual(placement(JOINT, freshDir(), new Map(), [JOINT]), { action: 'file', name: BARE });
  });

  test('no hold when both titles are qualified: 2026-09-23 files as it did', () => {
    const dir = freshDir();
    assert.deepEqual(placement(FNF, dir, new Map(), [FNF, CISL]),
      { action: 'file', name: '2026-09-23_school-committee.md' });
  });
});
