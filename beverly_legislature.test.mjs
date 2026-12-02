/**
 * beverly_legislature.test.mjs — tests for the State House watch. Stdlib only.
 *
 *   node --test beverly_legislature.test.mjs
 *
 * Runs against saved Legislature responses in fixtures/legislature/ (captured 2026-10-10).
 * Never touches the network, the vault or .ingest/.
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  chapterText, cityTownBills, classifyAction, currentSession, redraftTarget, renderReport, run,
  titleBills,
} from './beverly_legislature.mjs';

const FIX = join(import.meta.dirname, 'fixtures', 'legislature');
const read = (f) => readFileSync(join(FIX, f), 'utf8');
const json = (f) => JSON.parse(read(f));

/** Serves fixture files for the paths run() asks for. Unknown paths fail loudly. */
function fixtures({ courts = json('courts.json'), session = 194, cityTown = read('citytown.html'), docs } = {}) {
  const routes = {
    '/api/GeneralCourts/Documents': () => courts,
    '/Bills/CityTown': () => cityTown,
    [`/api/GeneralCourts/${session}/Documents`]: () => docs ?? json(`docs_${session}.json`),
    '/Laws/SessionLaws/Acts/2026/Chapter218': () => read('chapter_218.html'),
    '/Laws/SessionLaws/Acts/2026/Chapter233': () => read('chapter_233.html'),
  };
  for (const b of ['H5248', 'S1876', 'H3713', 'H5278']) {
    routes[`/api/GeneralCourts/194/Documents/${b}`] = () => json(`doc_${b}.json`);
    routes[`/api/GeneralCourts/194/Documents/${b}/DocumentHistoryActions`] = () => json(`hist_${b}.json`);
  }
  const get = (path) => {
    if (!routes[path]) throw new Error(`no fixture for ${path}`);
    return routes[path]();
  };
  return { json: async (p) => get(p), text: async (p) => get(p) };
}

describe('parsing', () => {
  test('current session comes from the "(Current)" marker, not a constant', () => {
    assert.equal(currentSession(json('courts.json')), 194);
    assert.equal(currentSession([
      { Name: '195th (Current)', Number: 195 }, { Name: '194th (2025 - 2026)', Number: 194 },
    ]), 195);
  });

  test("City/Town page: Beverly's section only, not the neighbors'", () => {
    assert.deepEqual(cityTownBills(read('citytown.html')), [
      { session: 194, bill: 'S1876' }, { session: 194, bill: 'H5248' },
    ]);
  });

  test('title search adds bills filed without local approval', () => {
    assert.deepEqual(titleBills(json('docs_194.json')).sort(), ['H3713', 'H5248', 'H5278', 'S1876']);
  });

  test('a redraft points to the new bill', () => {
    assert.equal(redraftTarget(json('hist_H3713.json')), 'H5278');
    assert.equal(redraftTarget(json('hist_H5248.json')), null);
  });

  test('signing is read with its chapter', () => {
    assert.deepEqual(classifyAction('Signed by the Governor, Chapter 233 of the Acts of 2026'),
      { kind: 'signed', chapter: 233, year: 2026 });
    assert.equal(classifyAction('Enacted and laid before the Governor').kind, 'enacted');
    assert.equal(classifyAction('Hearing scheduled for 07/22/2025').kind, 'minor');
  });

  test('enacted text comes from the session law, not the bill as filed', () => {
    const t = chapterText(read('chapter_233.html'));
    assert.match(t, /^SECTION 1\. /);
    assert.match(t, /\(ii\) were employed as fire alarm operators upon hire/);
    assert.match(t, /Approved, October 5, 2026/);
  });
});

describe('a pass', () => {
  test('backfill from mid-September surfaces both signings, with chapters', async () => {
    const { items } = await run({ source: fixtures(), since: '2026-09-15' });
    const signed = items
      .flatMap((it) => it.actions.filter((a) => a.kind === 'signed').map((a) => [it.bill, a.chapter, a.date]))
      .sort();
    assert.deepEqual(signed, [['H5248', 218, '2026-09-22'], ['S1876', 233, '2026-10-05']]);
    const s1876 = items.find((it) => it.bill === 'S1876');
    assert.equal(s1876.textKind, 'enacted');
    assert.equal(s1876.localApproval, true);
  });

  test('the airport noise bill is followed to its redraft', async () => {
    const { state } = await run({ source: fixtures(), since: '2026-09-15' });
    assert.ok(state.bills['194/H5278']);
    assert.match(state.bills['194/H5278'].via, /H3713|title/);
  });

  test('first run with no state is a baseline: tracking, no history', async () => {
    const { items } = await run({ source: fixtures() });
    assert.ok(items.length >= 4);
    assert.ok(items.every((it) => it.event === 'tracking' && it.actions.length === 0));
  });

  test('a second run with nothing new reports nothing', async () => {
    const first = await run({ source: fixtures() });
    const second = await run({ source: fixtures(), state: first.state });
    assert.deepEqual(second.items, []);
  });

  test('a new action on a tracked bill is reported, and only that action', async () => {
    const { state } = await run({ source: fixtures() });
    const key = '194/H5278';
    state.bills[key].seen = state.bills[key].seen.slice(0, -1);
    const { items } = await run({ source: fixtures(), state });
    assert.equal(items.length, 1);
    assert.equal(items[0].bill, 'H5278');
    assert.equal(items[0].actions.length, 1);
  });

  test('session rollover: unsigned bills die once, signed ones drop quietly', async () => {
    const { state } = await run({ source: fixtures() });
    const courts = [{ Name: '195th (Current)', Number: 195 }, { Name: '194th (2025 - 2026)', Number: 194 }];
    const { items, state: next } = await run({
      source: fixtures({ courts, session: 195, cityTown: '<html></html>', docs: [] }),
      state,
    });
    const died = items.filter((it) => it.event === 'died').map((it) => it.bill).sort();
    assert.deepEqual(died, ['H3713', 'H5278']);
    assert.equal(next.session, 195);
    assert.deepEqual(next.bills, {});
  });

  test('the report leads with signings and links the history and the chapter', async () => {
    const { items } = await run({ source: fixtures(), since: '2026-09-15' });
    const md = renderReport(items, { runDate: '2026-10-12', since: '2026-09-15' });
    assert.match(md, /^---\ndate: 2026-10-12/);
    assert.match(md, /review_status: unreviewed/);
    assert.ok(md.indexOf('Chapter 218') < md.indexOf('H.3713'));
    assert.match(md, /https:\/\/malegislature\.gov\/Bills\/194\/S1876\/BillHistory/);
    assert.match(md, /https:\/\/malegislature\.gov\/Laws\/SessionLaws\/Acts\/2026\/Chapter233/);
    assert.match(md, /_to write_/);
  });
});
