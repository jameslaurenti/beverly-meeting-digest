#!/usr/bin/env node
/**
 * beverly_ingest.mjs — caption ingest for BevCam meetings, timestamps preserved.
 *
 * Supersedes beverly_pull_captions.mjs. Same shape, three substantive changes:
 *
 *   1. Downloads json3, not vtt, and KEEPS THE TIMINGS. The old script stripped
 *      captions to flat prose, which threw away the one thing that makes a claim
 *      checkable: the second it was said. Every block written here links back into
 *      the recording.
 *   2. Slugs come from the vault's registry, and Deficit Reduction Committee is in it.
 *      The old pattern list had no DRC entry at all, so a core body was being silently
 *      skipped, and it used `finance` where the vault says `finance-committee`.
 *      Coverage is now every municipal body the city records, not four. Ceremonial and
 *      campaign recordings are excluded; anything meeting-shaped that matches no
 *      registered slug is quarantined as `unclassified` rather than dropped.
 *   3. Output goes to the vault as `YYYY-MM-DD_body-slug.md` with frontmatter,
 *      not `<board>-<date>.txt`.
 *
 * WHAT IT DOES NOT DO
 *   It does not write the `## Uncertainty` section, and it does not decide
 *   `votes_taken` or `vote_method`. Those need a read of the transcript. Files land
 *   with `review_status: unreviewed` so the ones still needing that pass are obvious.
 *   This is the vault's filing/processing split: filing is mechanical and happens
 *   every time; processing is selective and is a separate act.
 *
 * WHERE TO RUN IT
 *   On a machine at home. YouTube serves a bot check to caption downloads from
 *   data-center IPs. RSS discovery works anywhere; the caption fetch does not.
 *
 * USAGE
 *   node beverly_ingest.mjs                 # one pass
 *   node beverly_ingest.mjs --dry-run       # discover and report, download nothing
 *   node beverly_ingest.mjs --backfill      # also consider videos already in the feed
 *   BROWSER=chrome node beverly_ingest.mjs  # borrow browser cookies if bot-checked
 *   node --test beverly_ingest.test.mjs     # filing-decision tests; touch no vault
 *
 * REQUIREMENTS
 *   Node 18+, yt-dlp on PATH.
 */

import { spawnSync } from 'node:child_process';
import {
  appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/* ── Config ─────────────────────────────────────────────────────────── */

const CHANNEL_ID = process.env.BEVCAM_CHANNEL || 'UCsloEZrieQqRUqra1diSk1w'; // BevCam Government
const RSS_URL = `https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`;

const VAULT = process.env.BEVERLY_VAULT ||
  join(process.env.USERPROFILE || process.env.HOME || '.',
       'Documents', 'my_google_drive_vault', 'beverly_vault');

const TRANSCRIPTS = join(VAULT, 'transcripts');
const WORK = join(process.cwd(), '.ingest');      // queue + raw caption cache, repo-side
const QUEUE_FILE = join(WORK, 'queue.json');
const RAW_DIR = join(WORK, 'captions');

const YT_DLP = process.env.YT_DLP || 'yt-dlp';
const BROWSER = process.env.BROWSER || '';

const DRY_RUN = process.argv.includes('--dry-run');
const BACKFILL = process.argv.includes('--backfill');

/**
 * TLS-inspecting antivirus reissues certificates from its own
 * root, which Windows trusts but yt-dlp's bundled certifi does not. This flag makes
 * yt-dlp use the system trust store instead. Verification stays ON. Do not reach for
 * --no-check-certificates here; it disables verification entirely.
 */
const TLS_ARGS = ['--compat-options', 'no-certifi'];

/**
 * Slug registry. Must stay in sync with the vault's CLAUDE.md, which forbids ad hoc
 * slugs: transcripts are never renamed after filing, so a body filed under two spellings
 * is permanently two bodies.
 *
 * Order matters. A School Committee finance subcommittee has to match school-committee
 * before it reaches the finance pattern, and the specific bodies have to be tested before
 * the generic council/board patterns.
 */
const BOARDS = [
  { re: /deficit\s+reduction/i, slug: 'deficit-reduction-committee' },
  // Before school-committee and finance-committee, so a joint forecast session whose title
  // also names either body still files here. Added 2026-11-17.
  { re: /financial\s+forecast/i, slug: 'financial-forecast-committee' },
  { re: /school\s+committee/i, slug: 'school-committee' },
  { re: /community\s+preservation/i, slug: 'community-preservation-committee' },
  // BevCam has titled it "Commision" at least once (10/22/2026).
  { re: /commiss?ion\s+on\s+disabilit/i, slug: 'commission-on-disabilities' },
  { re: /solid\s+waste|recycling/i, slug: 'solid-waste-recycling' },
  { re: /planning\s+board/i, slug: 'planning-board' },
  { re: /zoning\s+board|board\s+of\s+appeals/i, slug: 'zoning-board-of-appeals' },
  { re: /conservation\s+comm/i, slug: 'conservation-commission' },
  { re: /board\s+of\s+health/i, slug: 'board-of-health' },
  { re: /licensing\s+board/i, slug: 'licensing-board' },
  { re: /parks?\s*(?:&|and)?\s*rec/i, slug: 'parks-and-recreation' },
  { re: /historic\s+district/i, slug: 'historic-district-commission' },
  { re: /harbor\s*(?:management)?/i, slug: 'harbor-management' },
  { re: /council\s+on\s+aging/i, slug: 'council-on-aging' },
  { re: /human\s+rights/i, slug: 'human-rights-committee' },
  { re: /library\s+trustees/i, slug: 'library-trustees' },
  { re: /airport\s+comm/i, slug: 'airport-commission' },
  { re: /open\s+space/i, slug: 'open-space-recreation' },
  // Not a city body: Varian Medical Systems runs these under MassDEP's Public Involvement
  // Plan for the cleanup at 150 Sohier Road. Named for the site so any later Varian meeting
  // about it files under the same slug. Added 2026-11-19.
  { re: /\bvarian\b/i, slug: 'former-varian-site' },
  { re: /city\s+council/i, slug: 'city-council' },
  // The Council's standing committees and its Committee of the Whole, alone or in joint
  // session, are the Council; their titles never say so. A School Committee Committee of
  // the Whole has already matched above. "Public Service" is the roster's spelling,
  // "Public Services" BevCam's; the Department of Public Services is not a committee.
  // Finance & Property is not here: on its own it still matches finance-committee below.
  {
    re: /legal\s+affairs|(?<!department\s+of\s+)public\s+services?\b|committee\s+of\s+the\s+whole/i,
    slug: 'city-council',
  },
  { re: /finance\s*(?:&|and)?\s*(?:property|committee)/i, slug: 'finance-committee' },
];

/**
 * Qualifier registry, for a second recording of one body on one date. Must stay in sync
 * with the vault's CLAUDE.md, for the same reason as the slugs: a qualifier is part of a
 * permanent filename.
 *
 * The first recording filed keeps the bare `YYYY-MM-DD_body-slug.md`, because transcripts
 * are never renamed. A later one, from a different video, files as
 * `YYYY-MM-DD_body-slug_qualifier.md`. If its title matches no qualifier, it is held as a
 * `collision` and reported, never filed under a made-up name. The one exception is in
 * placement: a qualified title leaves the bare name to a same-day sibling still waiting.
 *
 * Order matters, first match wins: a "CISL Special Meeting" is `cisl`, not `special`.
 * `body` limits an entry to one slug; subcommittee names are not unique across bodies.
 * `subtype` is what parseSubtype reports for a subcommittee, whether or not it collides.
 */
const QUALIFIERS = [
  { body: 'school-committee', re: /\bCISL\b|curriculum,?\s+instruction/i, q: 'cisl',
    subtype: 'CISL subcommittee' },
  { body: 'school-committee', re: /finance\s*(?:&|and)\s*facilities/i, q: 'finance-facilities',
    subtype: 'Finance & Facilities subcommittee' },
  { body: 'school-committee', re: /policy\s+review/i, q: 'policy-review',
    subtype: 'Policy Review subcommittee' },
  { body: 'school-committee', re: /negotiations?/i, q: 'negotiations',
    subtype: 'Negotiations subcommittee' },
  { re: /committee\s+of\s+the\s+whole/i, q: 'cotw' },
  { re: /public\s+hearing/i, q: 'public-hearing' },
  { re: /special/i, q: 'special' },
];

/** Recorded by BevCam but not municipal business. Checked before anything else. */
const NOT_BUSINESS = [
  /flag\s+raising/i, /parade/i, /ribbon[\s-]*cutting/i, /tree\s+lighting/i,
  /\bceremony\b|ceremonial/i, /dedication/i, /\bconcert\b/i,
  /graduation|commencement/i,
  // Campaign events are not city business, and staying out of them is also a
  // neutrality line worth keeping.
  /campaign|primary|candidates?\s+(?:night|forum)|\bdebate\b/i,
];

/** Does this look like municipal business at all, whatever body it belongs to? */
const LOOKS_LIKE_BUSINESS =
  /\b(meeting|hearing|committee|commission|board|council|session|workshop|subcommittee|authority)\b/i;

/* ── Helpers ────────────────────────────────────────────────────────── */

const cookieArgs = () => (BROWSER ? ['--cookies-from-browser', BROWSER] : []);

/* ── Logging ────────────────────────────────────────────────────────── */
/**
 * Unattended, the danger is not damage, it is silence: the job stops working and
 * nobody notices for weeks. Every run appends a header, its decisions and a result
 * line, so "when did this last actually work" is answerable by reading one file.
 */
const LOG_FILE = join(WORK, 'ingest.log');
const LOG_MAX = 512 * 1024;   // trim above this
const LOG_KEEP = 200 * 1024;  // ...to roughly this much of the tail

function trimLog() {
  try {
    if (!existsSync(LOG_FILE) || statSync(LOG_FILE).size <= LOG_MAX) return;
    const text = readFileSync(LOG_FILE, 'utf8');
    const tail = text.slice(-LOG_KEEP);
    const cut = tail.indexOf('\n') + 1; // start at a line boundary
    writeFileSync(LOG_FILE, `[log trimmed ${new Date().toISOString()}]\n` + tail.slice(cut));
  } catch { /* logging must never take the run down */ }
}

function logWrite(line) {
  try {
    mkdirSync(WORK, { recursive: true });
    appendFileSync(LOG_FILE, line + '\n');
  } catch { /* ditto */ }
}

const log = (...a) => {
  const line = a.join(' ');
  console.error(line);
  for (const l of line.split('\n')) if (l.trim()) logWrite(`  ${l.trim()}`);
};

function loadQueue() {
  if (!existsSync(QUEUE_FILE)) return { items: {} };
  try { return JSON.parse(readFileSync(QUEUE_FILE, 'utf8')); }
  catch { return { items: {} }; }
}

function saveQueue(q) {
  mkdirSync(WORK, { recursive: true });
  writeFileSync(QUEUE_FILE, JSON.stringify(q, null, 2) + '\n');
}

/**
 * Returns a slug, or 'excluded' for non-business recordings, or 'unclassified' for
 * something that looks like a meeting but matches no registered body.
 *
 * 'unclassified' is the important one. The alternative is silently dropping a body
 * nobody thought to register, and a discovery gap you cannot see is exactly the failure
 * that let a School Committee meeting sit outside a digest that claimed to cover it.
 * Quarantine makes the gap loud without letting an unchosen name into the archive.
 */
function classify(title) {
  for (const re of NOT_BUSINESS) if (re.test(title)) return 'excluded';
  for (const { re, slug } of BOARDS) if (re.test(title)) return slug;
  return LOOKS_LIKE_BUSINESS.test(title) ? 'unclassified' : 'excluded';
}

/**
 * Moves parked `unclassified` items whose titles now match a registered slug back to
 * `waiting`, and returns them. Discovery skips every video already in the queue, so
 * without this, registering a slug would release nothing that was parked for want of it.
 */
function releaseParked(items) {
  const released = [];
  for (const item of Object.values(items)) {
    if (item.status !== 'unclassified' || !item.date) continue;
    const slug = classify(item.title);
    if (slug === 'unclassified' || slug === 'excluded') continue;
    Object.assign(item, { status: 'waiting', slug, subtype: parseSubtype(item.title, slug) });
    released.push(item);
  }
  return released;
}

/**
 * BevCam writes dates several ways: "09/08/2026", "09-02-2026", and sometimes after
 * a colon. Requires two separators, so a bare year in a title like
 * "Juneteenth Flag Raising 2026" is not mistaken for a date.
 */
function parseDate(title) {
  const m = title.match(/(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})/);
  if (!m) return null;
  let [, mo, d, y] = m;
  if (y.length === 2) y = '20' + y;
  const iso = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

/** Best-effort, and labelled as derived in the frontmatter so it is never mistaken for official. */
function parseSubtype(title, slug) {
  const hits = [];
  for (const { body, re, subtype } of QUALIFIERS) {
    if (subtype && body === slug && re.test(title)) hits.push(subtype);
  }
  if (/committee\s+of\s+the\s+whole/i.test(title)) hits.push('Committee of the Whole');
  if (/special/i.test(title)) hits.push('Special meeting');
  if (/\bbudget\b/i.test(title)) hits.push('Budget');
  if (/public\s+hearing/i.test(title)) hits.push('Public hearing');
  if (/remote\s*only/i.test(title)) hits.push('remote only');
  if (/\bhybrid\b/i.test(title)) hits.push('hybrid');
  if (/\breg(ular|\.)/i.test(title)) hits.push('Regular');
  return hits.join(', ') || null;
}

/** Filename qualifier for a same-day second recording, or null if none is registered. */
function parseQualifier(title, slug) {
  for (const { body, re, q } of QUALIFIERS) {
    if ((!body || body === slug) && re.test(title)) return q;
  }
  return null;
}

/**
 * The video a filed transcript came from, or null if its frontmatter does not say.
 * Ingest writes `source_video_id`; hand-filed Granola transcripts carry at most a
 * `source:` watch URL, and some carry `source: null`.
 */
function filedVideoId(path) {
  const fm = readFileSync(path, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] || '';
  return fm.match(/^source_video_id:\s*["']?([\w-]{11})\b/m)?.[1] ||
    fm.match(/^source:\s*["']?\S*[?&]v=([\w-]{11})\b/m)?.[1] ||
    null;
}

/**
 * Where a recording files. Reads the directory, writes nothing.
 *
 *   { action: 'skip', name }               this video is already filed, as `name`
 *   { action: 'file', name }               write it as `name`
 *   { action: 'collision', reason }        needs a human decision; do not file
 *
 * A file at the bare name is not proof the meeting is filed. Two recordings of one body
 * can share a date (a School Committee subcommittee and a Committee of the Whole on the
 * same night), and treating the second as "already filed" dropped it without a word.
 * So identity is the video id, and the filename is only where it goes.
 *
 * `claimed` maps names this run has already allotted to their video ids, so a dry run,
 * which writes nothing, still gives the second of two new same-day recordings a
 * qualified name rather than the bare one it would actually lose.
 *
 * `pending` is the queue items not yet filed. A title that matches no qualifier can only
 * ever file under the bare name, so while one is pending for this body and date, a
 * qualified title leaves the bare name to it. Otherwise a Council committee meeting whose
 * captions arrive first takes the bare name and strands the regular meeting as a collision.
 */
function placement(item, dir, claimed = new Map(), pending = []) {
  const base = `${item.date}_${item.slug}`;
  const bare = `${base}.md`;
  const names = new Set(claimed.keys());
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      if (f === bare || (f.startsWith(`${base}_`) && f.endsWith('.md'))) names.add(f);
    }
  }
  const filed = [...names].sort().map((name) => ({
    name,
    id: claimed.has(name) ? claimed.get(name) : filedVideoId(join(dir, name)),
  }));

  const same = filed.find((f) => f.id === item.videoId);
  if (same) return { action: 'skip', name: same.name };
  const q = parseQualifier(item.title, item.slug);
  const heldForSibling = q && pending.some((p) => p.videoId !== item.videoId &&
    p.slug === item.slug && p.date === item.date && !parseQualifier(p.title, p.slug));
  if (!names.has(bare) && !heldForSibling) return { action: 'file', name: bare };

  const unknown = filed.find((f) => !f.id);
  if (unknown) {
    return {
      action: 'collision',
      reason: `${unknown.name} has no source_video_id, so it cannot be told apart from this recording`,
    };
  }
  if (!q) {
    return {
      action: 'collision',
      reason: `${bare} holds ${filed.find((f) => f.name === bare).id}; no registered qualifier matches this title`,
    };
  }
  const name = `${base}_${q}.md`;
  if (names.has(name)) {
    return {
      action: 'collision',
      reason: `${name} already holds ${filed.find((f) => f.name === name).id}`,
    };
  }
  return { action: 'file', name };
}

function ytdlp(args) {
  return spawnSync(YT_DLP, [...TLS_ARGS, ...cookieArgs(), ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
}

/* ── Discovery ──────────────────────────────────────────────────────── */

async function fetchRss() {
  const res = await fetch(RSS_URL, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`RSS fetch failed: HTTP ${res.status}`);
  const xml = await res.text();
  const out = [];
  for (const entry of xml.split('<entry>').slice(1)) {
    const id = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1];
    const title = entry.match(/<title>([^<]*)<\/title>/)?.[1]
      ?.replace(/&amp;/g, '&').replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    const published = entry.match(/<published>([^<]+)<\/published>/)?.[1];
    if (id && title) out.push({ id, title, published });
  }
  return out;
}

/**
 * Fallback when the feed is down. BevCam's feed returned a steady 404 on 2026-10-29
 * while the channel page and other channels' feeds loaded, and a dead feed should not
 * strand the waiting queue. Meetings stream, so /streams holds most of them; /videos
 * holds the few uploaded after the fact. No publish date here, which nothing downstream needs.
 * The tabs reach further back than the feed's 15 entries, so anything whose title dates it
 * more than 45 days ago is dropped; otherwise a dead feed quietly turns into a backfill.
 */
function fetchChannelListing() {
  const out = [];
  const seen = new Set();
  const cutoff = new Date(Date.now() - 45 * 86400e3).toISOString().slice(0, 10);
  for (const tab of ['streams', 'videos']) {
    const res = ytdlp(['--flat-playlist', '--playlist-end', '15', '--no-warnings',
      '--print', '%(id)s\t%(title)s', `https://www.youtube.com/channel/${CHANNEL_ID}/${tab}`]);
    for (const line of (res.stdout || '').split('\n')) {
      const [id, title] = line.split('\t');
      if (!id || !title || seen.has(id)) continue;
      seen.add(id);
      const date = parseDate(title);
      if (date && date < cutoff) continue;
      out.push({ id, title, published: null });
    }
  }
  if (!out.length) throw new Error('Channel listing via yt-dlp returned nothing');
  return out;
}

async function discover() {
  try {
    return await fetchRss();
  } catch (err) {
    log(`  ! ${err.message}; listing the channel with yt-dlp instead`);
    return fetchChannelListing();
  }
}

/** Returns the caption language code to fetch, or null if YouTube has not made one yet. */
function availableAutoCaption(videoId) {
  const res = ytdlp(['--list-subs', '--skip-download', '--no-warnings',
    `https://www.youtube.com/watch?v=${videoId}`]);
  const text = (res.stdout || '') + (res.stderr || '');
  if (/Sign in to confirm|not a bot|HTTP Error 403/i.test(text)) {
    log(`  ! bot-blocked listing subs for ${videoId}. Residential IP required; try BROWSER=chrome.`);
    return null;
  }
  if (/CERTIFICATE_VERIFY_FAILED/i.test(text)) {
    log(`  ! TLS verification failed. A TLS-inspecting antivirus is likely active and`);
    log(`    yt-dlp is not using the system trust store. This should not happen with`);
    log(`    --compat-options no-certifi; check that yt-dlp is up to date.`);
    return null;
  }
  for (const lang of ['en-orig', 'en', 'en-US']) {
    if (new RegExp(`^${lang}\\s`, 'm').test(text)) return lang;
  }
  return null;
}

function videoDuration(videoId) {
  const res = ytdlp(['--no-warnings', '--print', '%(duration>%H:%M:%S)s',
    `https://www.youtube.com/watch?v=${videoId}`]);
  return (res.stdout || '').trim() || null;
}

function downloadCaption(videoId, lang) {
  mkdirSync(RAW_DIR, { recursive: true });
  const target = join(RAW_DIR, `${videoId}.${lang}.json3`);
  if (existsSync(target)) return target;
  ytdlp(['--write-auto-subs', '--sub-langs', lang, '--sub-format', 'json3',
    '--skip-download', '--no-warnings', '-o', join(RAW_DIR, '%(id)s.%(ext)s'),
    `https://www.youtube.com/watch?v=${videoId}`]);
  return existsSync(target) ? target : null;
}

/* ── json3 to timecoded blocks ──────────────────────────────────────── */

const PAUSE_MS = 2000;   // a gap this long reads as a change of thought or speaker
const MAX_WORDS = 110;   // ceiling so a monologue still breaks into readable blocks

function json3ToBlocks(path) {
  const j = JSON.parse(readFileSync(path, 'utf8'));
  const words = [];
  for (const e of j.events || []) {
    if (!e.segs) continue;
    for (const s of e.segs) {
      const w = (s.utf8 || '').trim();
      if (w) words.push({ t: e.tStartMs + (s.tOffsetMs || 0), w });
    }
  }
  const blocks = [];
  let cur = null;
  for (let i = 0; i < words.length; i++) {
    const gap = i > 0 ? words[i].t - words[i - 1].t : 0;
    if (!cur || gap >= PAUSE_MS || cur.words.length >= MAX_WORDS) {
      cur = { t: words[i].t, words: [] };
      blocks.push(cur);
    }
    cur.words.push(words[i].w);
  }
  return { blocks, wordCount: words.length, lastMs: words.length ? words.at(-1).t : 0 };
}

const hms = (ms) => {
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]
    .map((n) => String(n).padStart(2, '0')).join(':');
};

const yamlEscape = (s) => (s == null ? 'null' : `"${String(s).replace(/"/g, '\\"')}"`);

function renderTranscript(item, parsed) {
  const { blocks, wordCount, lastMs } = parsed;
  const url = `https://www.youtube.com/watch?v=${item.videoId}`;
  const today = new Date().toISOString().slice(0, 10);

  const body = blocks.map((b) => {
    const secs = Math.floor(b.t / 1000);
    return `**[${hms(b.t)}](${url}&t=${secs}s)** ${b.words.join(' ')}`;
  }).join('\n\n');

  return `---
date: ${item.date}
body: ${item.slug}
meeting_subtype: ${yamlEscape(item.subtype)}
source: ${url}
source_video_id: ${item.videoId}
source_title: ${yamlEscape(item.title)}
duration: ${yamlEscape(item.duration)}
transcript_source: YouTube auto-captions (${item.lang}, json3)
retrieved: ${today}
review_status: unreviewed
votes_taken: unreviewed
vote_method: unreviewed
processing: "filed ${today} by beverly_ingest.mjs. Words are verbatim from YouTube's caption track. Block boundaries and timestamps are derived: blocks break on a pause of ${PAUSE_MS / 1000}s or at ${MAX_WORDS} words, because the caption stream carries no sentence or speaker structure. No words added, removed, reordered or corrected."
caveats:
  - "MACHINE TRANSCRIPT, NOT CHECKED AGAINST AUDIO. YouTube's ASR garbles proper nouns heavily and consistently. Resolve names against reference/roster.json before trusting any of them."
  - "NO speaker labels. The caption track has none. Roll-call passages are the exception: a name is read and that person answers, so those exchanges are self-attributing."
  - "meeting_subtype is derived from the video title, not from an agenda."
  - "NOT YET REVIEWED. No Uncertainty section, no vote record, no privacy pass. votes_taken and vote_method are placeholders until a human reads it."
---

Meeting: ${item.title}
Date: ${item.date}
Recording: ${url}
Caption track: ${item.lang} (YouTube automatic), retrieved ${today}
Length: ${item.duration || 'unknown'} · ${wordCount.toLocaleString()} words · ${blocks.length} blocks · runs to ${hms(lastMs)}

Timestamps link to the exact second in the recording.

Transcript:

${body}
`;
}

/* ── Main ───────────────────────────────────────────────────────────── */

async function main() {
  // Throw rather than exit, so the failure reaches the log footer. A missing vault is
  // the expected symptom of Google Drive not being mounted yet on a scheduled run.
  if (!existsSync(VAULT)) {
    throw new Error(`Vault not found at ${VAULT}. Is Google Drive mounted? Set BEVERLY_VAULT to override.`);
  }
  mkdirSync(TRANSCRIPTS, { recursive: true });
  mkdirSync(WORK, { recursive: true });

  const queue = loadQueue();
  const firstRun = Object.keys(queue.items).length === 0;

  // Cold-start items are parked as skipped_backfill. Without this, a later --backfill
  // would find them already in the queue, skip them, and silently do nothing.
  if (BACKFILL) {
    let revived = 0;
    for (const item of Object.values(queue.items)) {
      if (item.status === 'skipped_backfill') { item.status = 'waiting'; revived++; }
    }
    if (revived) log(`  ~ backfill: ${revived} parked item(s) returned to the queue`);
  }

  for (const item of releaseParked(queue.items)) {
    log(`  ~ slug now registered, queued as ${item.slug}: ${item.title}`);
  }

  let discovered = 0, skipped = 0;
  const unclassified = [];
  for (const v of await discover()) {
    if (queue.items[v.id]) continue;
    const slug = classify(v.title);
    if (slug === 'excluded') { skipped++; log(`  - not municipal business: ${v.title}`); continue; }
    if (slug === 'unclassified') {
      queue.items[v.id] = {
        status: 'unclassified', videoId: v.id, title: v.title,
        date: parseDate(v.title), published: v.published,
        first_seen: new Date().toISOString(),
      };
      unclassified.push(v.title);
      log(`  ? UNCLASSIFIED, needs a slug: ${v.title}`);
      continue;
    }
    const date = parseDate(v.title);
    if (!date) { log(`  ! no date in title, skipping: ${v.title}`); continue; }

    // On a cold start the feed holds ~15 videos going back months. Without --backfill,
    // record them as seen rather than downloading a pile of history unasked.
    const status = (firstRun && !BACKFILL) ? 'skipped_backfill' : 'waiting';
    queue.items[v.id] = {
      status, videoId: v.id, slug, date,
      subtype: parseSubtype(v.title, slug),
      title: v.title, published: v.published,
      first_seen: new Date().toISOString(),
    };
    discovered++;
    log(`  + ${status === 'waiting' ? 'queued' : 'noted'}: ${v.title}`);
  }

  if (firstRun && !BACKFILL && discovered) {
    log(`\n  First run: ${discovered} existing video(s) recorded but not downloaded.`);
    log('  Re-run with --backfill to fetch them.');
  }

  let written = 0, waiting = 0;
  const claimed = new Map(); // names allotted this run, so a dry run sees its own plan
  const pending = Object.values(queue.items)
    .filter((i) => i.status === 'waiting' || i.status === 'collision');
  for (const item of Object.values(queue.items)) {
    if (item.status === 'done' || item.status === 'skipped_backfill') continue;
    if (item.status === 'unclassified') continue; // parked until a slug is registered

    // Collisions are re-checked every run: adding a source_video_id to the existing
    // file's frontmatter, or registering a qualifier, resolves them on the next pass.
    const place = placement(item, TRANSCRIPTS, claimed, pending);
    if (place.action === 'skip') {
      item.status = 'done';
      item.filed_as = place.name;
      item.note = `already filed as ${place.name}; left untouched`;
      delete item.collision;
      log(`  = already filed: ${place.name}`);
      continue;
    }
    if (place.action === 'collision') {
      item.status = 'collision';
      item.collision = place.reason;
      log(`  ! COLLISION, not filed: ${item.title}`);
      continue;
    }
    if (item.status === 'collision') { item.status = 'waiting'; delete item.collision; }
    const outPath = join(TRANSCRIPTS, place.name);

    if (DRY_RUN) {
      claimed.set(place.name, item.videoId);
      log(`  ? would fetch: ${item.title} -> ${place.name}`);
      waiting++;
      continue;
    }

    const lang = availableAutoCaption(item.videoId);
    if (!lang) {
      waiting++;
      log(`  … no captions yet: ${item.title}`);
      continue;
    }
    item.lang = lang;

    const raw = downloadCaption(item.videoId, lang);
    if (!raw) { waiting++; log(`  ! caption download failed: ${item.title}`); continue; }

    const parsed = json3ToBlocks(raw);
    if (!parsed.blocks.length) { waiting++; log(`  ! caption file empty: ${item.title}`); continue; }

    item.duration = videoDuration(item.videoId);
    // Transcripts are permanent and never edited after filing. 'wx' makes "never
    // overwrite one" hold even if something appeared at this name mid-run.
    writeFileSync(outPath, renderTranscript(item, parsed), { flag: 'wx' });
    claimed.set(place.name, item.videoId);
    item.status = 'done';
    item.filed_as = place.name;
    item.resolved = new Date().toISOString();
    item.words = parsed.wordCount;
    written++;
    log(`  + filed ${place.name}  (${parsed.wordCount.toLocaleString()} words, ${parsed.blocks.length} blocks)`);
  }

  queue.last_run = new Date().toISOString();
  if (!DRY_RUN) queue.last_success = queue.last_run;
  saveQueue(queue);

  // Anything parked for want of a slug, from this run or any earlier one. Reported every
  // run, not just the run that found it, so it cannot be forgotten after one scroll-past.
  const parked = Object.values(queue.items).filter((i) => i.status === 'unclassified');
  if (parked.length) {
    log(`\n${parked.length} recording(s) NOT FILED, no registered slug:`);
    for (const p of parked) log(`  ? ${p.date || '????-??-??'}  ${p.title}`);
    log(`  Add a slug to the vault CLAUDE.md registry and to BOARDS in this script,`);
    log(`  then re-run. Until then these are discovered but not archived.`);
  }

  // Same treatment for a second recording that has nowhere safe to go.
  const held = Object.values(queue.items).filter((i) => i.status === 'collision');
  if (held.length) {
    log(`\n${held.length} recording(s) NOT FILED, same body and date as a filed transcript:`);
    for (const h of held) log(`  ! ${h.date}  ${h.videoId}  ${h.title}\n      ${h.collision}`);
    log(`  If it is the same meeting, add source_video_id to the existing file's frontmatter.`);
    log(`  If it is a different one, register a qualifier in the vault CLAUDE.md and in`);
    log(`  QUALIFIERS in this script. Either way, re-run.`);
  }

  log(`\nnew=${discovered} filed=${written} waiting=${waiting} ignored=${skipped} unclassified=${parked.length} collisions=${held.length}`);
  if (written) log(`Filed as review_status: unreviewed. They need an Uncertainty pass before use.`);
  return { discovered, written, waiting, skipped, parked: parked.length, held: held.length };
}

/* ── Entry point ────────────────────────────────────────────────────── */

// For beverly_ingest.test.mjs. Importing the module runs nothing.
export {
  classify, parseDate, parseSubtype, parseQualifier, filedVideoId, placement, releaseParked,
  renderTranscript,
};

const isMain = process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  const started = Date.now();
  trimLog();
  logWrite(
    `\n=== run ${new Date().toISOString()} pid=${process.pid}` +
    `${DRY_RUN ? ' --dry-run' : ''}${BACKFILL ? ' --backfill' : ''} ===`
  );

  try {
    const r = await main();
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    logWrite(
      `--- OK in ${secs}s  new=${r.discovered} filed=${r.written} ` +
      `waiting=${r.waiting} ignored=${r.skipped} unclassified=${r.parked} collisions=${r.held} ---`
    );
  } catch (e) {
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    // The whole point of the log: a run that dies must say so in a greppable way.
    logWrite(`--- FAILED in ${secs}s: ${e && e.message ? e.message : String(e)} ---`);
    for (const l of String(e && e.stack ? e.stack : e).split('\n').slice(0, 8)) {
      logWrite(`    ${l}`);
    }
    console.error(e);
    process.exit(1);
  }
}
