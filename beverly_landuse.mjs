#!/usr/bin/env node
/**
 * beverly_landuse.mjs — weekly watch for early signs of Beverly land-use activity.
 *
 * The digest mostly learns of projects from agendas and recordings, which come late: a
 * project page and its packet go up two to four weeks before a hearing, and ZBA minutes
 * had not been posted since the May 27 meeting as of Oct 23. These sources move first.
 * All four were checked by hand on 2026-10-23.
 *
 * WHERE SIGNALS COME FROM
 *   1. The city site's page-edit feed (RSSFeed.aspx?ModID=76, the 50 newest edits, about
 *      seven weeks on Oct 23). Pages under Projects / Development, and pages for land-use
 *      boards and housing, are fetched when they change, and the files newly linked on
 *      them are listed with the titles the page gives them.
 *   2. The Document Center. Uploads get sequential ids. A GET for /DocumentCenter/View/{N}
 *      without following the redirect returns a Location header that carries the file name,
 *      often date-prefixed; the file itself is never downloaded. (HEAD answers 404 there.)
 *      The walk starts after the last id seen and stops after a run of empty ids. An empty
 *      id below a later upload is rechecked for a few weeks, since ids are not always filled
 *      in order.
 *   3. eCode360's New Laws page: ordinances adopted but not yet folded into the code, each
 *      with a data-updated-on stamp. On 2026-10-23 it answered this script with a Cloudflare
 *      bot check. The pass tries once a run, reports the block, and never works around it.
 *      Save the page from a browser and pass --laws-file to read it that way.
 *   4. The city's ArcGIS parcel layer, LAST_EDIT (a lot-line edit date, stored as an integer
 *      YYYYMMDD). Counts per date only: no owner fields, no addresses. An edit dated before
 *      the last run can be published after it, so the pass diffs counts per date for the
 *      past year rather than asking only for dates after the last run.
 *
 * WHAT IT REPORTS
 *   New project pages; edits to project, land-use and housing pages with their newly linked
 *   files; new uploads, land-use file names first; new or restamped eCode360 entries; new
 *   parcel edits by date. Other page edits and uploads are listed, folded, at the end.
 *
 * WHAT IT DOES NOT DO
 *   It does not open the files or say what a project is. A page edit or a file name says
 *   something was posted, not what it says. The writer opens the document. It does not see
 *   OpenGov permit filings (behind a human check), newspaper legal notices, Agenda Center
 *   agendas and minutes, or the Registry of Deeds.
 *
 * MANNERS
 *   A User-Agent that names the project and links the digest, a few seconds between
 *   requests, file bodies never downloaded, a cap on ids per run, and a full stop at bot
 *   checks and unexpected answers.
 *
 * OUTPUT
 *   <vault>/reference/land-use/YYYY-MM-DD_land-use.md, only when there is something to
 *   report. State between runs: .ingest/landuse.json.
 *
 * USAGE
 *   node beverly_landuse.mjs                      # one weekly pass
 *   node beverly_landuse.mjs --dry-run            # print the report, write nothing
 *   node beverly_landuse.mjs --since 2026-10-07   # also report page edits on or after a date
 *   node beverly_landuse.mjs --from-id 7690       # walk the Document Center from this id
 *   node beverly_landuse.mjs --laws-file laws.html  # read a saved eCode360 page
 *   node --test beverly_landuse.test.mjs          # fixture tests, no network
 *
 * The first run with no saved state reports the past week of page edits, any uploads after
 * the newest id known on 2026-10-23, and the eCode360 list as it stands, then records the
 * rest as the baseline.
 *
 * REQUIREMENTS
 *   Node 18+. No other dependencies; it does not need a home network.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/* ── Config ─────────────────────────────────────────────────────────── */

const SITE = 'https://www.beverlyma.gov';
const PAGES_FEED = `${SITE}/RSSFeed.aspx?ModID=76&CID=All-0`;
const PROJECTS_PAGE = `${SITE}/338/Projects-Development`;
const PROJECTS_ID = 338;
const ECODE_LAWS = 'https://ecode360.com/BE3208/laws';
const PARCELS = 'https://services1.arcgis.com/IVwtHDf2UjOF6PcX/arcgis/rest/services/Combined_gdb/FeatureServer/5/query';
const SEED_DOC_ID = 7719;   // newest Document Center id on 2026-10-23
const MAX_MISSES = 10;      // consecutive empty ids that end a walk
const MAX_WALK = 150;       // ids per run, at most
const GAP_DAYS = 28;        // how long an empty id below a later upload is rechecked
const DELAY_MS = 3000;      // between requests
const FIRST_LOOK_MAX = 15;  // files listed the first time a page is opened
const USER_AGENT = 'beverly-meeting-digest/1.0 (weekly civic digest; +https://www.jameslaurenti.com/beverly/digest)';
const VAULT = process.env.BEVERLY_VAULT ||
  join(process.env.USERPROFILE || process.env.HOME || '.',
       'Documents', 'my_google_drive_vault', 'beverly_vault');
const OUT_DIR = join(VAULT, 'reference', 'land-use');
const WORK = join(process.cwd(), '.ingest');
const STATE_FILE = join(WORK, 'landuse.json');

const flag = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

/* ── Pure helpers (exported for tests) ──────────────────────────────── */

const pageUrl = (id) => `${SITE}/${id}`;
const docUrl = (id) => `${SITE}/DocumentCenter/View/${id}`;
const day = (s) => String(s).slice(0, 10);

/** Today in Beverly, as YYYY-MM-DD. */
const localDay = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function decode(s) {
  return String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&apos;|&rsquo;|&lsquo;/g, "'").replace(/&amp;/g, '&');
}

/** Visible text of an HTML fragment, on one line. */
const clean = (html) => decode(String(html).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

const MONTHS = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06',
  Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };

/**
 * "Fri, 9 Oct 2026 08:51 -0500" → "2026-10-09 08:51". The feed prints Beverly wall-clock
 * time and labels it -0500 even in summer, so the offset is ignored.
 */
function feedTime(pubDate) {
  const m = String(pubDate).match(/(\d{1,2}) (\w{3}) (\d{4}) (\d{2}):(\d{2})/);
  return m && MONTHS[m[2]] ? `${m[3]}-${MONTHS[m[2]]}-${m[1].padStart(2, '0')} ${m[4]}:${m[5]}` : null;
}

/** Page edits in the feed, newest edit per page, as { id, title, edited }. */
function parseFeed(xml) {
  const byId = new Map();
  for (const m of String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const tag = (t) => decode(m[1].match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`))?.[1] ?? '').trim();
    const id = Number(tag('link').match(/beverlyma\.gov\/(\d+)/)?.[1]);
    const edited = feedTime(tag('pubDate'));
    if (!id || !edited) continue;
    const prev = byId.get(id);
    if (!prev || edited > prev.edited) byId.set(id, { id, title: tag('title'), edited });
  }
  return [...byId.values()].sort((a, b) => b.edited.localeCompare(a.edited));
}

/** Pages listed in the Projects / Development side menu, as { id, title }. */
function projectPages(html) {
  const at = html.indexOf('id="secondaryNav"');
  if (at < 0) return [];
  const nav = html.slice(at, html.indexOf('</nav>', at));
  const out = new Map();
  for (const m of nav.matchAll(/<a\b[^>]*href="\/(\d+)\/[^"]*"[^>]*>([\s\S]*?)<\/a>/g)) {
    if (!out.has(Number(m[1]))) out.set(Number(m[1]), clean(m[2]));
  }
  return [...out].map(([id, title]) => ({ id, title }));
}

/** Document Center files linked in a page's content, as { id, title }, page order. */
function pageDocs(html) {
  const a = html.indexOf('id="page"');
  const b = html.indexOf('id="secondaryNav"', Math.max(a, 0));
  const body = html.slice(Math.max(a, 0), b < 0 ? undefined : b);
  const out = new Map();
  const re = /<a\b[^>]*href="(?:https?:\/\/www\.beverlyma\.gov)?\/DocumentCenter\/View\/(\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of body.matchAll(re)) {
    if (!out.has(Number(m[1]))) out.set(Number(m[1]), clean(m[2]) || null);
  }
  return [...out].map(([id, title]) => ({ id, title }));
}

/**
 * What a Document Center id answered. A redirect to /DocumentCenter/View/{id}/{name} is an
 * upload; 404 is empty. Anything else is null: the walk stops rather than guess.
 */
function docAnswer({ status, location }, id) {
  if (status === 404) return { hit: false };
  if (status === 200) return { hit: true, name: null, date: null };
  if (status < 300 || status >= 400) return null;
  const m = String(location || '').match(/\/DocumentCenter\/View\/(\d+)(?:\/([^?#]*))?/i);
  if (!m || Number(m[1]) !== id) return { hit: false };
  let name = m[2] || null;
  try { name = name && decodeURIComponent(name); } catch { /* keep it encoded */ }
  const d = name?.match(/^(\d{4})-(\d{2})-(\d{2})(?!\d)/);
  return { hit: true, name, date: d ? `${d[1]}-${d[2]}-${d[3]}` : null };
}

/** File-name codes that mark a land-use document. Matched as whole words only. */
const FILE_CODES = new Set(['SPR', 'SP', 'INCL', 'ZBA', 'PB', 'ANR', 'OSRD', 'NOI', 'ORAD',
  'OOC', 'DRB', 'HDC', 'SPGA', '40B']);
const FILE_WORDS = /hearing|variance|special permit|site plan|subdivision|inclusionary|aff housing|affordable|zoning|rezon|conservation|wetland|stormwater|traffic impact|regulatory agreement|legal (notice|ad)|design review|planning board|plan set|definitive|frontage|comprehensive permit|decision/i;

function isLandUseFile(name) {
  if (!name) return false;
  const words = name.replace(/[-_.]+/g, ' ');
  return words.split(/\s+/).some((w) => FILE_CODES.has(w.toUpperCase())) || FILE_WORDS.test(words);
}

/** Page titles for land-use boards, planning, housing and preservation. */
const PAGE_WORDS = /\b(zoning|planning|conservation|design review|historic|housing|inclusionary|subdivision|OSRD|special permit|site plan|community preservation|CPA)\b/i;
const isLandUsePage = (title) => PAGE_WORDS.test(title || '');

/** A bot check rather than the page. */
const isBotCheck = (html) => /cf_chl|challenge-platform|<title>Just a moment/i.test(html || '');

/** A data-updated-on value as YYYY-MM-DD, whatever form it comes in. */
function stampDay(v) {
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  if (/^\d{10}$|^\d{13}$/.test(s)) return new Date(Number(s) * (s.length === 10 ? 1000 : 1)).toISOString().slice(0, 10);
  return s;
}

/**
 * eCode360 New Laws entries, as { title, updated, url }. Read loosely, since the live markup
 * could not be saved: each element that carries data-updated-on, up to the next one. The
 * title is its first link's text, or all its text when it has no link.
 */
function parseLaws(html) {
  const hits = [...String(html).matchAll(/data-updated-on="([^"]+)"/g)];
  return hits.map((m, i) => {
    const from = html.lastIndexOf('<', m.index);
    const to = i + 1 < hits.length ? html.lastIndexOf('<', hits[i + 1].index) : m.index + 2000;
    const chunk = html.slice(from, to);
    const link = chunk.match(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    let url = ECODE_LAWS;
    try { if (link) url = new URL(decode(link[1]), ECODE_LAWS).href; } catch { /* keep the list page */ }
    const title = (link && clean(link[2])) || clean(chunk);
    return { title: title.slice(0, 200), updated: stampDay(m[1]), url };
  }).filter((l) => l.title);
}

function parcelsQuery(floor) {
  return `${PARCELS}?${new URLSearchParams({
    where: `LAST_EDIT >= ${floor}`,
    outStatistics: JSON.stringify([{ statisticType: 'count', onStatisticField: 'OBJECTID', outStatisticFieldName: 'parcels' }]),
    groupByFieldsForStatistics: 'LAST_EDIT',
    orderByFields: 'LAST_EDIT DESC',
    f: 'json',
  })}`;
}

/** { 'YYYYMMDD': parcels } from the grouped count query. */
function parcelCounts(json) {
  const out = {};
  for (const f of json.features || []) out[f.attributes.LAST_EDIT] = f.attributes.parcels;
  return out;
}

const editDay = (yyyymmdd) => String(yyyymmdd).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');

/* ── One pass ───────────────────────────────────────────────────────── */

/**
 * One weekly pass. `source` does the fetching (the network in main, fixtures in tests):
 * get(url) → { status, text }, locate(url) → { status, location } without following the
 * redirect, wait(ms). Returns the report items, source problems, a status summary and the
 * new state; writes nothing. A source that fails keeps its old state and is reported.
 */
async function run({ source, state = {}, since = null, fromId = null, lawsHtml = null, today = localDay() }) {
  const window = since || (state.lastRun ? null : addDays(today, -7));
  const items = [];
  const problems = [];
  const status = {};
  const next = {
    lastRun: today,
    projects: { ...(state.projects || {}) },
    pages: { ...(state.pages || {}) },
    docs: { lastId: state.docs?.lastId ?? SEED_DOC_ID, gaps: { ...(state.docs?.gaps || {}) } },
    laws: state.laws || null,
    parcels: state.parcels || null,
  };

  let calls = 0;
  const polite = async (fn) => {
    if (calls++) await source.wait(DELAY_MS);
    try { return await fn(); } catch (err) { return { status: 0, text: '', error: err.message || String(err) }; }
  };
  const get = (url) => polite(() => source.get(url));
  const locate = (url) => polite(() => source.locate(url));
  const why = (r) => (r.status ? `HTTP ${r.status}` : r.error);

  // 1. Which pages are projects. A page newly listed there is news on its own.
  const index = await get(PROJECTS_PAGE);
  const projects = index.status === 200 ? projectPages(index.text) : [];
  if (projects.length) {
    if (state.projects) {
      for (const p of projects) {
        if (!state.projects[p.id]) items.push({ kind: 'project', ...p, url: pageUrl(p.id) });
      }
    }
    next.projects = Object.fromEntries(projects.map((p) => [p.id, p.title]));
  } else {
    problems.push(`Projects / Development: ${index.status === 200 ? 'no project list in the page; the layout may have changed' : why(index)}.`);
  }
  const category = (e) =>
    (e.id === PROJECTS_ID || next.projects[e.id] ? 'project' : isLandUsePage(e.title) ? 'land use' : 'other');

  // 2. Page edits. Project and land-use pages are opened to see what files they now link.
  const linkedOn = new Map();
  const feed = await get(PAGES_FEED);
  const entries = feed.status === 200 ? parseFeed(feed.text) : [];
  if (entries.length) {
    const oldest = entries[entries.length - 1].edited;
    status.feed = { edits: entries.length, from: oldest, to: entries[0].edited };
    if (state.lastRun && day(oldest) > state.lastRun) {
      problems.push(`Page-edit feed: its oldest entry (${oldest}) is newer than the last run (${state.lastRun}), so edits in between may be missing.`);
    }
    for (const e of entries) {
      const prev = state.pages?.[e.id];
      const changed = state.pages ? !prev || e.edited > prev.edited : false;
      const fresh = changed || (window && day(e.edited) >= window);
      next.pages[e.id] = { title: e.title, edited: e.edited, ...(prev?.docs ? { docs: prev.docs } : {}) };
      if (!fresh) continue;
      const item = { kind: 'page', category: category(e), ...e, url: pageUrl(e.id) };
      if (item.category !== 'other') {
        const res = await get(pageUrl(e.id));
        if (res.status === 200) {
          const docs = pageDocs(res.text);
          const known = new Set(prev?.docs || []);
          item.firstLook = !prev?.docs;
          item.newDocs = docs.filter((d) => !known.has(d.id));
          next.pages[e.id].docs = docs.map((d) => d.id);
          for (const d of docs) if (!linkedOn.has(d.id)) linkedOn.set(d.id, { id: e.id, title: e.title });
        } else {
          problems.push(`${e.title} (${pageUrl(e.id)}): ${why(res)}.`);
        }
      }
      items.push(item);
    }
  } else {
    problems.push(`Page-edit feed: ${feed.status === 200 ? 'no entries' : why(feed)}.`);
  }

  // 3. Document Center. Recheck recent gaps, then walk forward from the last id seen.
  const start = fromId ?? next.docs.lastId + 1;
  const docItem = (id, a, extra = {}) => ({
    kind: 'doc', id, name: a.name, date: a.date, url: docUrl(id),
    landUse: isLandUseFile(a.name), linkedOn: linkedOn.get(id) || null, ...extra,
  });
  let halted = null;
  for (const [key, first] of Object.entries(next.docs.gaps)) {
    const id = Number(key);
    if (addDays(first, GAP_DAYS) < today || id >= start) { delete next.docs.gaps[key]; continue; }
    const r = await locate(docUrl(id));
    const a = docAnswer(r, id);
    if (!a) { halted = `Document Center: ${why(r)} at id ${id}; stopped.`; break; }
    if (a.hit) { items.push(docItem(id, a, { late: true })); delete next.docs.gaps[key]; }
  }
  let id = start;
  let empty = [];
  let walked = 0;
  let lastHit = null;
  while (!halted && empty.length < MAX_MISSES) {
    if (walked >= MAX_WALK) { halted = `Document Center: stopped at the ${MAX_WALK}-id cap; the walk resumes after id ${lastHit ?? start - 1} next run.`; break; }
    const r = await locate(docUrl(id));
    walked++;
    const a = docAnswer(r, id);
    if (!a) { halted = `Document Center: ${why(r)} at id ${id}; stopped.`; break; }
    if (a.hit) {
      items.push(docItem(id, a));
      for (const g of empty) if (g > (state.docs?.lastId ?? SEED_DOC_ID)) next.docs.gaps[g] = today;
      empty = [];
      lastHit = id;
    } else {
      empty.push(id);
    }
    id++;
  }
  if (halted) problems.push(halted);
  if (lastHit) next.docs.lastId = Math.max(next.docs.lastId, lastHit);
  status.docs = { newest: next.docs.lastId, from: start, to: id - 1, walked, gaps: Object.keys(next.docs.gaps).length };

  // 4. eCode360 New Laws. One try; a bot check is reported, not worked around.
  const laws = lawsHtml != null ? { status: 200, text: lawsHtml } : await get(ECODE_LAWS);
  if (laws.status === 200 && !isBotCheck(laws.text)) {
    const list = parseLaws(laws.text);
    if (!list.length) problems.push('eCode360 New Laws: no data-updated-on stamps found; the page layout may have changed.');
    for (const l of list) {
      const prev = next.laws?.[l.title];
      const change = !next.laws ? 'listed' : !prev ? 'new' : prev !== l.updated ? 'restamped' : null;
      if (change || (window && l.updated >= window)) items.push({ kind: 'law', ...l, change: change || 'listed' });
    }
    if (list.length) {
      for (const [title, updated] of Object.entries(next.laws || {})) {
        if (!list.some((l) => l.title === title)) {
          items.push({ kind: 'law', title, updated, url: ECODE_LAWS, change: 'no longer listed' });
        }
      }
      next.laws = Object.fromEntries(list.map((l) => [l.title, l.updated]));
    }
    status.laws = { count: list.length };
  } else {
    const blocked = isBotCheck(laws.text) || laws.status === 403;
    problems.push(blocked
      ? `eCode360 New Laws: blocked by a bot check (HTTP ${laws.status}); not worked around. Check ${ECODE_LAWS} by hand, or save it from a browser and pass --laws-file.`
      : `eCode360 New Laws: ${why(laws)}.`);
    status.laws = { blocked: true };
  }

  // 5. Parcel edits, counted by LAST_EDIT date over the past year.
  const floor = Number(`${Number(today.slice(0, 4)) - 1}0101`);
  const pr = await get(parcelsQuery(floor));
  let pj = null;
  try { pj = pr.status === 200 ? JSON.parse(pr.text) : null; } catch { /* reported below */ }
  if (pj && !pj.error) {
    const counts = parcelCounts(pj);
    const prev = next.parcels?.counts;
    for (const [d, n] of Object.entries(counts)) {
      const added = prev ? n - (prev[d] || 0) : 0;
      if (added > 0 || (window && editDay(d) >= window)) {
        items.push({ kind: 'parcels', day: editDay(d), parcels: prev ? added : n });
      }
    }
    next.parcels = { floor, counts };
    const newest = Object.keys(counts).sort().pop();
    status.parcels = {
      floor: editDay(floor), total: Object.values(counts).reduce((s, n) => s + n, 0),
      newest: newest ? { day: editDay(newest), parcels: counts[newest] } : null,
    };
  } else {
    problems.push(`City ArcGIS parcels: ${pj?.error?.message || why(pr) || 'unreadable answer'}.`);
  }

  status.projects = Object.keys(next.projects).length;
  return { items, problems, status, state: next };
}

/* ── Report ─────────────────────────────────────────────────────────── */

const docLine = (d) => {
  const label = d.name ? `\`${d.name}\`` : '(no file name given)';
  const where = d.linkedOn ? `, linked on [${d.linkedOn.title}](${pageUrl(d.linkedOn.id)})` : '';
  return `- [${d.id}](${d.url}) ${label}${where}${d.late ? ' (this id was empty on an earlier pass)' : ''}`;
};

const short = (s, n = 120) => (s.length > n ? `${s.slice(0, n).replace(/\s+\S*$/, '')}...` : s);

function pageBlock(p) {
  const out = [`### [${p.title}](${p.url}), edited ${p.edited}`, ''];
  if (!p.newDocs) return out;
  if (p.newDocs.length) {
    // A first look at a long page shows its newest uploads only (highest ids), in page order.
    let shown = p.newDocs;
    if (p.firstLook && shown.length > FIRST_LOOK_MAX) {
      const floor = shown.map((d) => d.id).sort((a, b) => b - a)[FIRST_LOOK_MAX - 1];
      shown = shown.filter((d) => d.id >= floor);
    }
    out.push(p.firstLook ? 'Files linked on the page (first look):' : 'Files newly linked on the page:', '');
    for (const d of shown) out.push(`- [${short(d.title || `File ${d.id}`)}](${docUrl(d.id)}) (id ${d.id})`);
    const hidden = p.newDocs.length - shown.length;
    if (hidden) out.push(`- and ${hidden} older file${hidden === 1 ? '' : 's'}, not listed`);
  } else {
    out.push(p.firstLook ? 'No Document Center files linked on the page.' : 'No new files linked.');
  }
  out.push('');
  return out;
}

function renderReport({ items, problems, status }, { runDate, since }) {
  const of = (kind) => items.filter((it) => it.kind === kind);
  const pages = of('page');
  const docs = of('doc');
  const out = [
    '---',
    `date: ${runDate}`,
    'source: City of Beverly website (page-edit feed, Projects / Development, Document Center), eCode360 New Laws, City of Beverly ArcGIS parcels',
    `retrieved: ${runDate}`,
    since ? `since: ${since}` : null,
    'review_status: unreviewed',
    'processing: "filed by beverly_landuse.mjs. Titles, file names and times are as the sources print them. These are signs that something was posted, not what it says: open the document before writing anything."',
    '---',
    '',
    `# Beverly land-use signals, as of ${runDate}`,
    '',
  ].filter((l) => l !== null);

  const projects = of('project');
  if (projects.length) {
    out.push('## Newly listed under Projects / Development', '');
    for (const p of projects) out.push(`- [${p.title}](${p.url})`);
    out.push('');
  }
  const section = (title, list) => {
    if (!list.length) return;
    out.push(`## ${title}`, '');
    for (const p of list) out.push(...pageBlock(p));
  };
  section('Project pages edited', pages.filter((p) => p.category === 'project'));
  section('Land-use and housing pages edited', pages.filter((p) => p.category === 'land use'));

  const landDocs = docs.filter((d) => d.landUse || d.linkedOn);
  const otherDocs = docs.filter((d) => !d.landUse && !d.linkedOn);
  if (docs.length) {
    out.push('## Document Center uploads', '');
    if (landDocs.length) out.push(...landDocs.map(docLine), '');
    if (otherDocs.length) {
      out.push(`<details><summary>Other uploads (${otherDocs.length})</summary>`, '', ...otherDocs.map(docLine), '', '</details>', '');
    }
  }

  const laws = of('law');
  if (laws.length) {
    out.push('## Adopted, not yet in the code (eCode360 New Laws)', '');
    for (const l of laws) out.push(`- [${l.title}](${l.url}), stamped ${l.updated}${l.change === 'listed' ? '' : ` (${l.change})`}`);
    out.push('');
  }

  const parcels = of('parcels');
  if (parcels.length) {
    out.push('## Parcel map edits (city ArcGIS, counts only)', '');
    for (const p of parcels) out.push(`- ${p.day}: ${p.parcels} parcel${p.parcels === 1 ? '' : 's'} with a lot-line edit on this date`);
    out.push('', 'LAST_EDIT marks a lot-line edit. It does not say what changed; MassGIS parcels or the Registry of Deeds say more.', '');
  }

  const other = pages.filter((p) => p.category === 'other');
  if (other.length) {
    out.push(`<details><summary>Other page edits (${other.length})</summary>`, '');
    for (const p of other) out.push(`- [${p.title}](${p.url}), ${p.edited}`);
    out.push('', '</details>', '');
  }

  out.push('## Where things stand', '');
  if (status.feed) out.push(`- Page-edit feed: ${status.feed.edits} pages, edited ${status.feed.from} to ${status.feed.to}.`);
  if (status.projects) out.push(`- Projects / Development lists ${status.projects} pages.`);
  if (status.docs) {
    const d = status.docs;
    out.push(`- Document Center: newest id ${d.newest}` +
      (d.walked ? `; this pass checked ids ${d.from} to ${d.to}` : '; this pass checked no new ids') +
      (d.gaps ? `, and ${d.gaps} empty id${d.gaps === 1 ? '' : 's'} below the newest wait${d.gaps === 1 ? 's' : ''} to be rechecked.` : '.'));
  }
  if (status.laws?.count != null) out.push(`- eCode360 New Laws: ${status.laws.count} entr${status.laws.count === 1 ? 'y' : 'ies'}.`);
  if (status.parcels?.newest) {
    out.push(`- Parcels: ${status.parcels.total} with a lot-line edit dated ${status.parcels.floor} or later, the newest ${status.parcels.newest.day} (${status.parcels.newest.parcels}).`);
  }
  for (const p of problems) out.push(`- ${p}`);
  out.push('', '---', '',
    'Not covered: OpenGov permit filings (behind a human check), newspaper legal notices, Agenda Center agendas and minutes, and the Registry of Deeds.', '');
  return out.join('\n');
}

/* ── Main ───────────────────────────────────────────────────────────── */

const network = {
  async get(url) {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(120000),
    });
    return { status: res.status, text: await res.text() };
  },
  async locate(url) {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      redirect: 'manual',
      signal: AbortSignal.timeout(60000),
    });
    await res.body?.cancel();
    return { status: res.status, location: res.headers.get('location') };
  },
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
};

function summaryLine(it) {
  switch (it.kind) {
    case 'project': return `project  newly listed: ${it.title}`;
    case 'page': return `page     ${it.category.padEnd(9)} ${it.title} (${it.edited})` +
      (it.newDocs?.length ? `, ${it.newDocs.length} file${it.newDocs.length === 1 ? '' : 's'}` : '');
    case 'doc': return `doc      ${String(it.id).padEnd(6)} ${it.name || '(no name)'}${it.landUse ? '  [land use]' : ''}`;
    case 'law': return `law      ${it.updated} ${it.title} (${it.change})`;
    case 'parcels': return `parcels  ${it.day} ${it.parcels}`;
    default: return it.kind;
  }
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const since = flag('since') || null;
  const fromId = flag('from-id') ? Number(flag('from-id')) : null;
  const lawsHtml = flag('laws-file') ? readFileSync(flag('laws-file'), 'utf8') : null;
  const state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {};

  const result = await run({ source: network, state, since, fromId, lawsHtml });
  const runDate = localDay();

  for (const it of result.items) console.log(`  ${summaryLine(it)}`);
  if (!result.items.length) console.log('  nothing new');
  for (const p of result.problems) console.log(`  problem  ${p}`);

  const report = result.items.length ? renderReport(result, { runDate, since }) : null;
  if (dryRun) {
    if (report) console.log(`\n${report}`);
    console.log('\nDry run: no report filed, state not saved.');
    return;
  }
  mkdirSync(WORK, { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(result.state, null, 2));
  if (report) {
    mkdirSync(OUT_DIR, { recursive: true });
    const path = join(OUT_DIR, `${runDate}_land-use.md`);
    writeFileSync(path, report);
    console.log(`\nFiled ${path}`);
  }
}

export {
  addDays, docAnswer, feedTime, isBotCheck, isLandUseFile, isLandUsePage, pageDocs, parcelCounts,
  parcelsQuery, parseFeed, parseLaws, projectPages, renderReport, run, stampDay,
  ECODE_LAWS, PAGES_FEED, PROJECTS_PAGE, SEED_DOC_ID, USER_AGENT,
};

const isMain = process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
