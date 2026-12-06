#!/usr/bin/env node
/**
 * beverly_archive.mjs — reads the city's archived board minutes into the vault.
 *
 * Beverly keeps past minutes on a Laserfiche WebLink server, lfserver.beverlyma.gov, repository
 * BPL. Each board page on beverlyma.gov links its folder as "View Archived Agendas and Minutes".
 * The root, "City Meeting Minutes" (folder 9095), holds about 77 board folders with one subfolder
 * per year: City Council and Planning Board from the mid-1990s, School Committee from 1885-1888
 * and 1997 on, plus bodies that no longer exist (Board of Aldermen, Town Meetings, the 1999
 * Charter Commission).
 *
 * WHAT IT DOES
 *   boards                 list the root's board folders, with the vault slug each files under
 *   ls <slug|folder id>    list a folder: subfolders, and documents with page counts
 *   pull <slug|folder id>  file the text of every document under that board into the vault
 *        --years 2019-2021   only these year subfolders (a single year works too)
 *        --all               also non-year subfolders (e.g. School Committee "Committee of the Whole")
 *        --force             fetch documents again even when the archive says they have not changed
 *        --no-ocr            leave scans without a text layer unfiled (OCR is slow: about 2 s a page)
 *        --dry-run           list what would be fetched, fetch and write nothing
 *        --delay 1000        milliseconds between requests (default 1000)
 *   find <text> [slug...]  search the text already pulled into the vault; prints file, page, line
 *
 * WHERE TEXT COMES FROM
 *   Laserfiche stores each page with a text layer: typed minutes have their own, scans carry
 *   Laserfiche's OCR (the 1885 School Committee ledger reads cleanly; OCR slips like "Standlev"
 *   happen). Text is read page by page through WebLink's own JSON services, the same calls the
 *   browser viewer makes. Recent scans (2025 on for the Planning Board and HDC, the 2026 City
 *   Council files named by scan time) have no text layer. For those, WebLink is asked for a PDF
 *   (GeneratePDF10.aspx, the viewer's own Download button), and the PDF is OCR'd here with
 *   tools/agendas/doc_text.py: Tesseract at 300 dpi, locally, no Claude. Their page markers carry
 *   the OCR confidence (`=== page 3 · OCR 91.2% ===`). --no-ocr skips that and records them in
 *   archive.tsv as "none", unfiled; a later run without --no-ocr picks them up. An electronic
 *   document (a PDF or Word file stored as-is) is downloaded to .ingest/archive/files and read
 *   with tools/agendas/doc_text.py: the PDF text layer, else Tesseract OCR, locally.
 *   The archive's own full-text search answered 0 hits for every query on 2026-11-19, so this
 *   lists and reads rather than searches; `find` searches what has been pulled.
 *
 * THE CERTIFICATE
 *   The city's *.beverlyma.gov certificate (DigiCert) expired on 2026-06-01, and plain HTTP
 *   redirects to HTTPS. James approved reading the archive anyway on 2026-11-19, on these terms:
 *   a connection is accepted when the certificate verifies normally (the city renewed it), or
 *   when its only fault is expiry AND it is that exact leaf certificate (SHA-256 pinned below)
 *   AND it names this host. Anything else stops the run. TLS session reuse is off, so every
 *   connection is checked. Never widen this to a general verification bypass.
 *   In a cloud session (HTTPS_PROXY set) the script reaches the archive through a CONNECT
 *   tunnel; the TLS handshake and the check above run end to end with the archive, unchanged.
 *   A proxy that substituted its own certificate fails the check and stops the run.
 *
 * OUTPUT
 *   <vault>/reference/<slug>/archive/YYYY-MM-DD_<slug>_<kind>.txt   one document, page-marked
 *   <vault>/reference/<slug>/archive/archive.tsv                    one row per document seen
 *   <kind> is minutes, agenda, decision or doc, from the document's name. A second document for
 *   the same board, date and kind takes its Laserfiche id (_minutes-391550.txt); one with no
 *   date in its name files under the folder year (2026_city-council_minutes-393051.txt). A
 *   folder with no registry slug files under reference/laserfiche/<folder id>/, named lf<id>.
 *   An existing file this script did not write is never overwritten.
 *   State: .ingest/archive.json (each document's Laserfiche modified time and file).
 *
 * RULES THAT TRAVEL WITH THE TEXT
 *   Minutes are documents, so the vault's reference rules apply: OCR'd numbers and names get
 *   checked against the page image (the DocView link in archive.tsv, at the page the marker
 *   gives) before anything is printed. Minutes name residents who spoke and applicants' home
 *   addresses: the text stays in the vault, and none of that is quoted. Roll-call votes in
 *   minutes may be attributed by name; voice and hand votes may not (vault VOTE RULES).
 *
 * USAGE
 *   node beverly_archive.mjs boards
 *   node beverly_archive.mjs ls planning-board
 *   node beverly_archive.mjs pull planning-board --years 2020-2026
 *   node beverly_archive.mjs find "Standley Street" planning-board historic-district-commission
 *   node --test beverly_archive.test.mjs        # fixture tests, no network
 *
 * MANNERS
 *   The digest's User-Agent, one request a second, documents fetched only when new or changed.
 *   A Planning Board year (about 15 documents, 80 pages) takes a minute or two.
 *
 * REQUIREMENTS
 *   Node 20+. Python with PyMuPDF and Tesseract only for electronic documents.
 */
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/* ── Config ─────────────────────────────────────────────────────────── */

const HOST = 'lfserver.beverlyma.gov';
const REPO = 'BPL';
const ROOT_FOLDER = 9095;
/** The city's *.beverlyma.gov leaf certificate, expired 2026-06-01. Approved by James 2026-11-19. */
const PINNED_SHA256 = 'A6:66:9A:AE:35:60:B2:5E:59:1F:FA:59:A5:22:B8:31:20:17:A0:CE:73:6E:7A:07:A4:46:7D:36:1C:19:FF:D8';
const USER_AGENT = 'beverly-meeting-digest/1.0 (weekly civic digest; +https://www.jameslaurenti.com/beverly/digest)';
const MAX_PAGES = 400;

/**
 * Laserfiche folder for each vault registry slug that has one (read 2026-11-19). Bodies with no
 * registry slug are pulled by folder id. Solid waste is left out on purpose: the archive has a
 * Solid Waste Advisory Committee (5542), a Trash and Recycling Study Committee (5524) and a Waste
 * Reduction Committee (9283), and which of them `solid-waste-recycling` means is not settled.
 */
const BOARDS = {
  'city-council': 444,
  'school-committee': 3600,
  'planning-board': 3480,
  'zoning-board-of-appeals': 101,
  'conservation-commission': 687,
  'historic-district-commission': 1385,
  'community-preservation-committee': 7859,
  'commission-on-disabilities': 615,
  'board-of-health': 231,
  'licensing-board': 3234,
  'parks-and-recreation': 3403,
  'harbor-management': 1264,
  'council-on-aging': 941,
  'human-rights-committee': 9012,
  'library-trustees': 1415,
  'airport-commission': 7008,
  'open-space-recreation': 5365,
  'financial-forecast-committee': 8939,
};

const HERE = dirname(fileURLToPath(import.meta.url));
const VAULT = process.env.BEVERLY_VAULT ||
  join(process.env.USERPROFILE || process.env.HOME || '.',
       'Documents', 'my_google_drive_vault', 'beverly_vault');
const WORK = join(process.cwd(), '.ingest');
const STATE_FILE = join(WORK, 'archive.json');
const FILES_DIR = join(WORK, 'archive', 'files');
const HELPER = join(HERE, 'tools', 'agendas', 'doc_text.py');

/* ── Pure helpers (exported for tests) ──────────────────────────────── */

/** Today in Beverly, as YYYY-MM-DD. */
const localDay = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

/**
 * Whether to trust a TLS connection to the archive. `identityError` is what
 * tls.checkServerIdentity said about the host name (undefined when it matches).
 */
function tlsVerdict({ authorizationError, fingerprint256, identityError }) {
  if (identityError) return { ok: false, reason: `certificate does not name ${HOST}` };
  if (!authorizationError) return { ok: true, reason: 'verified' };
  if (authorizationError === 'CERT_HAS_EXPIRED' && fingerprint256 === PINNED_SHA256) {
    return { ok: true, reason: 'pinned (expired 2026-06-01)' };
  }
  if (authorizationError === 'CERT_HAS_EXPIRED') {
    return { ok: false, reason: `expired certificate with an unknown fingerprint ${fingerprint256}` };
  }
  return { ok: false, reason: String(authorizationError) };
}

/**
 * The HTTPS proxy to tunnel through, from the environment, as {host, port, auth}; null when none
 * is set or NO_PROXY covers the archive host. Cloud sessions set HTTPS_PROXY; home runs do not.
 */
function proxyFromEnv(env = process.env, host = HOST) {
  const raw = env.HTTPS_PROXY || env.https_proxy;
  if (!raw) return null;
  const skip = String(env.NO_PROXY || env.no_proxy || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const h = host.toLowerCase();
  if (skip.some((e) => e === '*' || h === e.replace(/^\./, '') || h.endsWith(e.startsWith('.') ? e : `.${e}`))) return null;
  const u = new URL(raw);
  if (u.protocol !== 'http:') throw new Error(`unsupported proxy scheme ${u.protocol}`);
  const auth = u.username
    ? `Basic ${Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64')}`
    : null;
  return { host: u.hostname, port: Number(u.port) || 80, auth };
}

/** One row of a folder listing, as {id, name, folder, pages, created, modified, edoc, ext}. */
function entryFromRow(row) {
  const d = row.data || [];
  return {
    id: row.entryId,
    name: String(row.name || '').trim(),
    folder: row.type === 0,
    pages: typeof d[1] === 'number' ? d[1] : null,
    created: d[10] || null,
    modified: d[11] || null,
    edoc: !!row.isEdoc,
    ext: row.extension || '',
  };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n) => String(n).padStart(2, '0');

/**
 * The meeting date a document's name gives, as YYYY-MM-DD, or null. Names seen: "03.09.2021
 * BPD Minutes", "1998-01-05", "5-4-21 minutes", "March 9, 2021". A name that is only a long
 * digit run ("20260203114429368") is a scanner timestamp, not a meeting date. A year more than
 * one off the folder's year is distrusted (a typo or a different document).
 */
function docDate(name, folderYear = null) {
  const n = String(name);
  if (/^\d{12,}/.test(n.trim())) return null;
  const ok = (y, m, d) => {
    if (y < 100) y += y > 50 ? 1900 : 2000;
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    if (folderYear && Math.abs(y - folderYear) > 1) return null;
    return `${y}-${pad(m)}-${pad(d)}`;
  };
  let m = n.match(/(?<!\d)(\d{4})[-._](\d{1,2})[-._](\d{1,2})(?!\d)/);
  if (m) return ok(+m[1], +m[2], +m[3]);
  m = n.match(/(?<!\d)(\d{1,2})[-._/](\d{1,2})[-._/](\d{4}|\d{2})(?!\d)/);
  if (m) return ok(+m[3], +m[1], +m[2]);
  m = n.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/i);
  if (m) return ok(+m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]);
  return null;
}

/** What a document is, from its name. Minutes is the default for a bare date. */
function docKind(name) {
  const n = String(name);
  if (/agenda/i.test(n)) return 'agenda';
  if (/decision/i.test(n)) return 'decision';
  if (/minute/i.test(n) || /^[\d\s.\-_/]+$/.test(n.trim())) return 'minutes';
  return 'doc';
}

/** The four-digit year a year folder's name starts with, or null. */
const folderYear = (name) => (/^(\d{4})\b/.exec(String(name).trim()) || [])[1] * 1 || null;

/** "2019-2021" or "2021" → [2019, 2021]; nothing → null (all years). */
function parseYears(s) {
  if (!s) return null;
  const m = String(s).match(/^(\d{4})(?:\s*-\s*(\d{4}))?$/);
  if (!m) throw new Error(`--years wants 2021 or 2019-2021, not "${s}"`);
  const a = +m[1], b = m[2] ? +m[2] : a;
  return [Math.min(a, b), Math.max(a, b)];
}

/**
 * The vault file name for a document. `taken` holds names already used this run or on disk by
 * other documents. Prefix is the registry slug, or lf<folder id> for a folder with none.
 */
function fileNameFor({ id, date, year, kind, prefix }, taken = new Set()) {
  const bare = date ? `${date}_${prefix}_${kind}.txt` : `${year}_${prefix}_${kind}-${id}.txt`;
  if (!taken.has(bare)) return bare;
  return date ? `${date}_${prefix}_${kind}-${id}.txt` : bare;
}

const docViewUrl = (id) => `https://${HOST}/WebLink/DocView.aspx?id=${id}&dbid=0&repo=${REPO}`;

/** Page text as Laserfiche gives it, tidied: tabs and runs of spaces to one, ends trimmed. */
const tidy = (s) => String(s || '').replace(/\r\n?/g, '\n').replace(/[ \t ]+/g, ' ')
  .split('\n').map((l) => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();

/** The filed text: a header, then each page under an `=== page N ===` marker. */
function renderDoc(meta, pages) {
  const lines = [
    `Source: Beverly Laserfiche archive (${HOST}, repository ${REPO})`,
    `Path: ${meta.path}`,
    `Document: ${meta.name} (Laserfiche id ${meta.id})`,
    `View: ${docViewUrl(meta.id)}`,
    `Date in name: ${meta.date || 'none'}  ·  Kind: ${meta.kind}  ·  Pages: ${pages.length}`,
    `Text: ${meta.method}  ·  Archive modified: ${meta.modified || 'unknown'}  ·  Retrieved: ${meta.retrieved}`,
    '',
    'Text layer as stored in the archive; scans carry OCR. Check numbers and names against the',
    'page image (View link, page marker) before printing anything from this file.',
    '',
  ];
  for (const p of pages) {
    lines.push(typeof p.conf === 'number' ? `=== page ${p.n} · OCR ${p.conf}% ===` : `=== page ${p.n} ===`, p.text, '');
  }
  return lines.join('\n');
}

const TSV_COLS = ['laserfiche_id', 'date', 'kind', 'name', 'pages', 'text', 'file', 'archive_modified', 'retrieved', 'path', 'view'];

function parseTsv(text) {
  const rows = new Map();
  const lines = String(text || '').split(/\r?\n/).filter(Boolean);
  for (const l of lines.slice(1)) {
    const v = l.split('\t');
    const r = Object.fromEntries(TSV_COLS.map((c, i) => [c, v[i] ?? '']));
    rows.set(String(r.laserfiche_id), r);
  }
  return rows;
}

function renderTsv(rows) {
  const clean = (s) => String(s ?? '').replace(/[\t\r\n]+/g, ' ');
  const sorted = [...rows.values()].sort((a, b) =>
    (a.date || a.path).localeCompare(b.date || b.path) || String(a.laserfiche_id).localeCompare(String(b.laserfiche_id)));
  return [TSV_COLS.join('\t'), ...sorted.map((r) => TSV_COLS.map((c) => clean(r[c])).join('\t'))].join('\n') + '\n';
}

/** Lines in filed archive text that contain `term` (case-insensitive), with their page. */
function findIn(text, term) {
  const needle = String(term).toLowerCase();
  const hits = [];
  let page = null;
  for (const line of String(text).split('\n')) {
    const m = /^=== page (\d+)\b.*===$/.exec(line);
    if (m) { page = +m[1]; continue; }
    if (page !== null && line.toLowerCase().includes(needle)) hits.push({ page, line: line.trim() });
  }
  return hits;
}

/** Where a board's documents file, and the name prefix they take. */
function target(arg, vault = VAULT) {
  if (BOARDS[arg]) return { folderId: BOARDS[arg], slug: arg, prefix: arg, dir: join(vault, 'reference', arg, 'archive') };
  const id = Number(arg);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error(`"${arg}" is neither a registry slug with an archive folder nor a folder id. Try: boards`);
  }
  const slug = Object.keys(BOARDS).find((k) => BOARDS[k] === id);
  if (slug) return target(slug, vault);
  return { folderId: id, slug: null, prefix: `lf${id}`, dir: join(vault, 'reference', 'laserfiche', String(id)) };
}

/* ── Network ────────────────────────────────────────────────────────── */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A WebLink session: a cookie jar, the TLS check above, and a pause before every request. */
function weblink({ delay = 1000, log = () => {} } = {}) {
  const jar = {};
  const agent = new https.Agent({ keepAlive: false, maxCachedSessions: 0 });
  const proxy = proxyFromEnv();
  if (proxy) {
    // Open a CONNECT tunnel, then TLS to the archive inside it. The socket handed back is the
    // TLS socket, so the 'secureConnect' check below sees the archive's own certificate.
    agent.createConnection = (_opts, done) => {
      const creq = http.request({
        host: proxy.host, port: proxy.port, method: 'CONNECT', path: `${HOST}:443`,
        headers: { Host: `${HOST}:443`, ...(proxy.auth ? { 'Proxy-Authorization': proxy.auth } : {}) },
      });
      creq.on('connect', (res, socket) => {
        if (res.statusCode !== 200) { socket.destroy(); done(new Error(`proxy refused ${HOST}: HTTP ${res.statusCode}`)); return; }
        done(null, tls.connect({ socket, servername: HOST, rejectUnauthorized: false }));
      });
      creq.on('error', done);
      creq.end();
    };
  }
  let said = false;

  function request(path, { method = 'GET', json = null } = {}) {
    return new Promise((resolveReq, reject) => {
      const body = json ? JSON.stringify(json) : null;
      const cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
      const req = https.request({
        host: HOST, path, method, agent, rejectUnauthorized: false, servername: HOST,
        headers: {
          'User-Agent': USER_AGENT,
          ...(cookie ? { Cookie: cookie } : {}),
          ...(body ? { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) } : {}),
        },
      }, (res) => {
        for (const c of res.headers['set-cookie'] || []) {
          const kv = c.split(';')[0]; const i = kv.indexOf('=');
          jar[kv.slice(0, i)] = kv.slice(i + 1);
        }
        const chunks = [];
        res.on('data', (d) => chunks.push(d));
        res.on('end', () => resolveReq({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      req.on('socket', (s) => s.once('secureConnect', () => {
        const cert = s.getPeerCertificate();
        const v = tlsVerdict({
          authorizationError: s.authorizationError,
          fingerprint256: cert?.fingerprint256,
          identityError: cert?.subject ? tls.checkServerIdentity(HOST, cert) : new Error('no certificate'),
        });
        if (!v.ok) { req.destroy(new Error(`TLS refused for ${HOST}: ${v.reason}`)); return; }
        if (!said) { log(`  connection: ${v.reason}`); said = true; }
      }));
      req.on('error', reject);
      if (body) req.write(body);
      req.end();
    });
  }

  async function get(path) {
    for (let i = 0; i < 6; i++) {
      await sleep(delay);
      const r = await request(path);
      if (r.status >= 300 && r.status < 400 && r.headers.location) {
        path = r.headers.location.replace(/^https?:\/\/[^/]+/i, ''); continue;
      }
      return r;
    }
    throw new Error(`too many redirects at ${path}`);
  }

  async function post(path, json) {
    await sleep(delay);
    const r = await request(path, { method: 'POST', json });
    if (r.status !== 200) return { status: r.status, data: null, error: r.body.toString().slice(0, 200) };
    try { return { status: 200, data: JSON.parse(r.body.toString()).data }; }
    catch { return { status: 200, data: null, error: 'not JSON' }; }
  }

  let ready = null;
  const open = () => (ready ||= get(`/WebLink/Browse.aspx?id=${ROOT_FOLDER}&dbid=0&repo=${REPO}`).then((r) => {
    if (r.status !== 200) throw new Error(`archive answered ${r.status} to the browse page`);
  }));

  return {
    async list(folderId) {
      await open();
      const out = []; let path = '', name = '', total = Infinity;
      for (let start = 0; start < total; start += 500) {
        const r = await post('/WebLink/FolderListingService.aspx/GetFolderListing2',
          { repoName: REPO, folderId, getNewListing: true, start, end: start + 500, sortColumn: '', sortAscending: true });
        if (!r.data) throw new Error(`folder ${folderId}: ${r.status} ${r.error || ''}`);
        total = r.data.totalEntries; path = r.data.path; name = r.data.name;
        out.push(...r.data.results.map(entryFromRow));
        if (!r.data.results.length) break;
      }
      return { name, path, entries: out };
    },
    async info(docId) {
      await open();
      const r = await post('/WebLink/DocumentService.aspx/GetBasicDocumentInfo', { repoName: REPO, entryId: docId });
      return r.data ? { pages: r.data.pageCount ?? null, path: r.data.metadata?.path ?? null, modified: r.data.metadata?.modified ?? null } : null;
    },
    async page(docId, n) {
      await open();
      const r = await post('/WebLink/DocumentService.aspx/GetTextHtmlForPage',
        { repoName: REPO, documentId: docId, pageNum: n, showAnn: false, searchUuid: '' });
      return r.data ? String(r.data.text ?? '') : null;
    },
    /** A PDF of an imaged document, made by WebLink the way the viewer's Download button does. */
    async pdf(docId, pages) {
      await open();
      await sleep(delay);
      const range = encodeURIComponent(`1 - ${pages}`);
      const g = await request(`/WebLink/GeneratePDF10.aspx?key=${docId}&PageRange=${range}&Watermark=0&repo=${REPO}`,
        { method: 'POST', json: {} });
      const key = g.body.toString().split('\n')[0].trim();
      if (g.status !== 200 || !/^[0-9a-f-]{36}$/i.test(key)) return null;
      for (let i = 0; i < 120; i++) {
        const p = await post('/WebLink/DocumentService.aspx/PDFTransition', { Key: key });
        if (p.data?.finished) { if (!p.data.success) return null; break; }
      }
      const r = await get(`/WebLink/PDF10/${key}/${docId}`);
      if (r.status !== 200 || !/pdf/i.test(String(r.headers['content-type']))) return null;
      return { body: r.body, ext: 'pdf' };
    },
    async file(docId) {
      await open();
      const r = await get(`/WebLink/ElectronicFile.aspx?docid=${docId}&dbid=0&repo=${REPO}`);
      const type = String(r.headers['content-type'] || '');
      if (r.status !== 200 || /text\/html/.test(type)) return null;
      const cd = String(r.headers['content-disposition'] || '');
      const ext = (/\.(pdf|docx)\b/i.exec(cd) || /(pdf|wordprocessingml)/i.exec(type) || [])[1] || '';
      return { body: r.body, ext: /word/i.test(ext) ? 'docx' : ext.toLowerCase() };
    },
  };
}

/** Text of an electronic document via tools/agendas/doc_text.py, as [{n, text}], or null. */
function electronicText(id, file) {
  if (!file?.ext) return null;
  mkdirSync(FILES_DIR, { recursive: true });
  const src = join(FILES_DIR, `${id}.${file.ext}`);
  const out = join(FILES_DIR, `${id}.json`);
  writeFileSync(src, file.body);
  const r = spawnSync('python', ['-I', HELPER, src, out], { encoding: 'utf8' });
  if (r.status !== 0 || !existsSync(out)) return null;
  const j = JSON.parse(readFileSync(out, 'utf8'));
  return j.pages.map((p) => ({ n: p.n, text: tidy(p.text), method: p.method, conf: p.conf ?? null }));
}

/** Mean OCR confidence over the pages that were OCR'd, or null. */
function meanConf(pages) {
  const c = pages.filter((p) => typeof p.conf === 'number').map((p) => p.conf);
  return c.length ? Math.round((c.reduce((a, b) => a + b, 0) / c.length) * 10) / 10 : null;
}

/* ── Pull ───────────────────────────────────────────────────────────── */

/**
 * Files every document under a board folder. `source` is weblink() or a fake for tests;
 * `readText` reads an electronic document (electronicText, or a fake).
 */
async function pull({ source, tgt, state, years = null, all = false, force = false, dryRun = false, ocr = true,
  today = localDay(), log = console.log, readText = electronicText }) {
  state.docs ||= {};
  const top = await source.list(tgt.folderId);
  const jobs = [];
  const direct = top.entries.filter((e) => !e.folder);
  if (direct.length) jobs.push({ path: top.path, year: folderYear(top.name), docs: direct });
  for (const f of top.entries.filter((e) => e.folder)) {
    const y = folderYear(f.name);
    if (y === null && !all) continue;
    if (y !== null && years && (y < years[0] || y > years[1])) continue;
    const sub = await source.list(f.id);
    jobs.push({ path: sub.path, year: y, docs: sub.entries.filter((e) => !e.folder) });
  }

  const tsvPath = join(tgt.dir, 'archive.tsv');
  const rows = parseTsv(existsSync(tsvPath) ? readFileSync(tsvPath, 'utf8') : '');
  const onDisk = new Set(existsSync(tgt.dir) ? readdirSync(tgt.dir) : []);
  const ours = new Set(Object.values(state.docs).map((d) => d.file).filter(Boolean));
  const taken = new Set([...onDisk].filter((f) => !ours.has(f)));
  for (const d of Object.values(state.docs)) if (d.dir === tgt.dir && d.file) taken.add(d.file);
  const counts = { filed: 0, unchanged: 0, noText: 0, failed: 0 };

  for (const job of jobs) {
    for (const e of job.docs) {
      const prev = state.docs[e.id];
      const retryScan = prev && !prev.file && prev.text === 'none' && ocr;
      if (!force && !retryScan && prev && prev.modified === e.modified && (!prev.file || existsSync(join(tgt.dir, prev.file)))) {
        counts.unchanged++; continue;
      }
      const date = docDate(e.name, job.year);
      const kind = docKind(e.name);
      const year = job.year || (date ? +date.slice(0, 4) : 'undated');
      if (prev?.file) taken.delete(prev.file);
      const file = prev?.file || fileNameFor({ id: e.id, date, year, kind, prefix: tgt.prefix }, taken);
      if (dryRun) { log(`  would fetch ${e.id} ${e.name} (${e.pages ?? '?'} p) -> ${file}`); continue; }

      let pages = [], method = 'layer';
      try {
        if (e.edoc) {
          pages = readText(e.id, await source.file(e.id)) || [];
          method = pages.length ? 'electronic file (doc_text.py)' : 'none';
        } else {
          const n = e.pages ?? (await source.info(e.id))?.pages ?? MAX_PAGES;
          for (let p = 1; p <= Math.min(n, MAX_PAGES); p++) {
            const t = await source.page(e.id, p);
            if (t === null) break;
            pages.push({ n: p, text: tidy(t) });
          }
          if (!pages.some((p) => p.text.length >= 40)) method = 'none';
          // A scan with no text layer: have WebLink make a PDF and OCR it here.
          if (method === 'none' && ocr && pages.length) {
            const scanned = readText(e.id, await source.pdf(e.id, pages.length)) || [];
            if (scanned.some((p) => p.text.length >= 40)) {
              pages = scanned;
              const conf = meanConf(pages);
              method = `ocr (doc_text.py${conf !== null ? `, mean ${conf}%` : ''})`;
            }
          }
        }
      } catch (err) {
        log(`  failed   ${e.id} ${e.name}: ${err.message}`); counts.failed++; continue;
      }
      if (method.startsWith('ocr')) counts.ocr = (counts.ocr || 0) + 1;

      const row = { laserfiche_id: e.id, date: date || '', kind, name: e.name, pages: pages.length,
        text: method, file: '', archive_modified: e.modified || '', retrieved: today,
        path: `${job.path}\\${e.name}`, view: docViewUrl(e.id) };
      if (method === 'none') {
        rows.set(String(e.id), row);
        state.docs[e.id] = { modified: e.modified, file: null, dir: tgt.dir, text: 'none' };
        counts.noText++; log(`  no text  ${e.id} ${e.name} (${pages.length} p): scan without a text layer`);
        continue;
      }
      if (onDisk.has(file) && !ours.has(file)) {
        log(`  skipped  ${e.id} ${e.name}: ${file} exists and was not filed by this script`);
        counts.failed++; continue;
      }
      mkdirSync(tgt.dir, { recursive: true });
      writeFileSync(join(tgt.dir, file), renderDoc({ ...row, id: e.id, date, kind, method, modified: e.modified,
        retrieved: today, path: row.path }, pages));
      taken.add(file); ours.add(file);
      rows.set(String(e.id), { ...row, file });
      state.docs[e.id] = { modified: e.modified, file, dir: tgt.dir, text: method };
      counts.filed++; log(`  filed    ${file} (${pages.length} p)`);
    }
  }
  if (!dryRun && rows.size) { mkdirSync(tgt.dir, { recursive: true }); writeFileSync(tsvPath, renderTsv(rows)); }
  return counts;
}

/* ── Commands ───────────────────────────────────────────────────────── */

const flag = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

function archiveDirs(vault, slugs) {
  const dirs = [];
  const ref = join(vault, 'reference');
  if (!existsSync(ref)) return dirs;
  for (const s of readdirSync(ref)) {
    if (s === 'laserfiche') {
      for (const id of readdirSync(join(ref, s))) if (!slugs.length || slugs.includes(id)) dirs.push(join(ref, s, id));
    } else if (existsSync(join(ref, s, 'archive')) && (!slugs.length || slugs.includes(s))) dirs.push(join(ref, s, 'archive'));
  }
  return dirs;
}

async function main() {
  const [cmd, arg, ...rest] = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !all[i - 1]?.match(/^--(years|delay)$/));
  const delay = flag('delay') ? Number(flag('delay')) : 1000;

  if (cmd === 'find') {
    if (!arg) throw new Error('find wants some text: find "Standley Street" [slug...]');
    let n = 0;
    for (const dir of archiveDirs(VAULT, rest)) {
      for (const f of readdirSync(dir).filter((x) => x.endsWith('.txt')).sort()) {
        for (const h of findIn(readFileSync(join(dir, f), 'utf8'), arg)) {
          console.log(`${f}  p${h.page}  ${h.line.slice(0, 160)}`); n++;
        }
      }
    }
    console.log(n ? `\n${n} line${n === 1 ? '' : 's'}` : 'No matches in pulled text. Pull the board first, or try a shorter word (OCR slips).');
    return;
  }

  const source = weblink({ delay, log: console.log });
  if (cmd === 'boards') {
    const root = await source.list(ROOT_FOLDER);
    const bySlug = Object.fromEntries(Object.entries(BOARDS).map(([k, v]) => [v, k]));
    for (const e of root.entries.filter((x) => x.folder)) {
      console.log(`${String(e.id).padStart(7)}  ${e.name.padEnd(46)} ${bySlug[e.id] || ''}`);
    }
    return;
  }
  if (cmd === 'ls') {
    if (!arg) throw new Error('ls wants a slug or folder id');
    const d = await source.list(target(arg).folderId);
    console.log(d.path);
    for (const e of d.entries) {
      console.log(e.folder ? `  [${e.id}] ${e.name}/` : `  ${String(e.id).padStart(7)}  ${e.name}  ${e.pages ?? '?'} p${e.edoc ? `  electronic ${e.ext}` : ''}`);
    }
    return;
  }
  if (cmd === 'pull') {
    if (!arg) throw new Error('pull wants a slug or folder id');
    const tgt = target(arg);
    const state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {};
    const dryRun = process.argv.includes('--dry-run');
    console.log(`Pulling ${tgt.slug || `folder ${tgt.folderId}`} into ${tgt.dir}`);
    const c = await pull({ source, tgt, state, years: parseYears(flag('years')), all: process.argv.includes('--all'),
      force: process.argv.includes('--force'), dryRun, ocr: !process.argv.includes('--no-ocr') });
    if (!dryRun) { mkdirSync(WORK, { recursive: true }); writeFileSync(STATE_FILE, JSON.stringify(state, null, 1)); }
    console.log(`\n${c.filed} filed (${c.ocr || 0} by OCR), ${c.unchanged} unchanged, ${c.noText} without text, ${c.failed} failed${dryRun ? ' (dry run: nothing fetched)' : ''}`);
    return;
  }
  console.log('usage: node beverly_archive.mjs boards | ls <slug|id> | pull <slug|id> [--years 2019-2021] [--all] [--force] [--dry-run] | find <text> [slug...]');
}

export {
  BOARDS, PINNED_SHA256, USER_AGENT, docDate, docKind, entryFromRow, fileNameFor, findIn, folderYear,
  parseTsv, parseYears, proxyFromEnv, pull, renderDoc, renderTsv, target, tidy, tlsVerdict, weblink,
};

const isMain = process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
