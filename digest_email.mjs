#!/usr/bin/env node
/**
 * digest_email.mjs — build the weekly digest email and save it as a Kit broadcast DRAFT.
 *
 * The email is the condensed issue: the issue's summary, then each story's headline,
 * one-sentence dek and link, then a link to the full issue. It is built from the site's
 * published RSS feeds (feed.xml for the issue, stories.xml for the stories), so it can
 * only ever say what the published issue says.
 *
 * It never sends. It creates a draft (send_at null, not public on Kit's web archive);
 * review it in Kit, send yourself a test, then send or schedule it there.
 *
 *   node digest_email.mjs --dry-run              build the latest issue, write a preview, no API
 *   node digest_email.mjs                        create a Kit draft for the latest issue
 *   node digest_email.mjs --issue 2026-10-05     a specific issue
 *   node digest_email.mjs --subject "..."        override the default subject line
 *   node digest_email.mjs --base http://localhost:3111   read feeds from a local dev server
 *
 * Features (longer pieces published under /beverly/<slug>, outside the digest) get the same look:
 *
 *   node digest_email.mjs --feature budget-forecast-2026 --dry-run
 *   node digest_email.mjs --feature budget-forecast-2026 --subject "..." \
 *     --intro "There's no meeting digest this week. Instead, ..." --note "The digest returns ..."
 *
 * A feature email is built from the published page: its title and description from the page's
 * metadata, and its points from the page's "The short version" list if it has one. --intro
 * replaces the description as the opening paragraph; --note adds a line above the footer;
 * --preview overrides the preview text. Like the digest email, it can only say what the
 * published page says, plus the two lines you pass in.
 *
 * The API key is read from KIT_API_KEY, or from the file named by KIT_KEY_FILE (default
 * kit-api-key.txt in the folder above this repo), holding one line KIT_API_KEY=... . It is
 * never printed.
 * Previews are written to .digest-email/<slug>.html.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const DRY = args.includes("--dry-run");
const BASE = (flag("base") ?? "https://www.jameslaurenti.com").replace(/\/$/, "");
const SITE = "https://www.jameslaurenti.com";

// ---- feeds ----------------------------------------------------------------

const decode = (s) =>
  s
    .replace(/^<!\[CDATA\[|\]\]>$/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&");

const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1].trim()) : "";
};
const tags = (xml, name) =>
  [...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "g"))].map((m) => decode(m[1].trim()));

async function items(path) {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  const xml = await res.text();
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, x]) => ({
    title: tag(x, "title"),
    link: tag(x, "link"),
    description: tag(x, "description"),
    categories: tags(x, "category"),
  }));
}

// ---- build ----------------------------------------------------------------

// The site's palette and type (app/globals.css): paper, ink, the green accent, Bricolage
// Grotesque for display and DM Sans for text. Most mail apps cannot load the web fonts,
// so each stack falls back to a plain sans that sits close to them.
const C = { paper: "#f0ede8", ink: "#1a1815", mid: "#4d4840", faint: "#6b6055", accent: "#2d6a4f", rule: "#ddd7ce" };
const DISPLAY = "'Bricolage Grotesque','Helvetica Neue',Helvetica,Arial,sans-serif";
const TEXT = "'DM Sans','Helvetica Neue',Helvetica,Arial,sans-serif";
const RULE = `<hr style="border:none;border-top:1px solid ${C.rule};margin:22px 0;" />`;

const esc = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August",
  "September", "October", "November", "December"];

async function build(slugWanted) {
  const issues = await items("/beverly/digest/feed.xml");
  const issue = slugWanted
    ? issues.find((i) => i.link.endsWith(`/beverly/digest/${slugWanted}`))
    : issues[0];
  if (!issue) throw new Error(`issue ${slugWanted} is not in feed.xml (is it published?)`);
  const slug = issue.link.split("/").pop();
  // "Beverly Meeting Digest, No. 4: September 28 to October 4"
  const [, number, covering] = issue.title.match(/No\. (\d+): (.+)$/) ?? [];
  const [y, m, d] = slug.split("-").map(Number);
  const week = `${MONTHS[m - 1]} ${d}`;

  const stories = (await items("/beverly/digest/stories.xml")).filter((s) =>
    s.link.startsWith(`${issue.link}#`)
  );
  if (stories.length === 0) throw new Error(`no stories for ${slug} in stories.xml`);

  const issueUrl = issue.link;

  const storyHtml = stories
    .map((s) => {
      const kicker = s.categories.find((c) => !/^Issue \d+$/.test(c));
      return [
        `<div style="margin:0 0 24px;">`,
        kicker
          ? `<p style="margin:0 0 5px;font-family:${TEXT};font-size:11px;letter-spacing:0.14em;text-transform:uppercase;font-weight:bold;color:${C.accent};">${esc(kicker)}</p>`
          : "",
        `<p style="margin:0 0 5px;font-family:${DISPLAY};font-size:19px;line-height:1.28;font-weight:bold;letter-spacing:-0.01em;"><a href="${esc(s.link)}" style="color:${C.ink};text-decoration:none;">${esc(s.title)}</a></p>`,
        `<p style="margin:0 0 5px;font-family:${TEXT};font-size:15px;line-height:1.6;color:${C.mid};">${esc(s.description)}</p>`,
        `<p style="margin:0;font-family:${TEXT};font-size:14px;"><a href="${esc(s.link)}" style="color:${C.accent};">Read more</a></p>`,
        `</div>`,
      ].join("\n");
    })
    .join("\n");

  const content = `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.paper}" style="background:${C.paper};border-radius:6px;">
<tr><td style="padding:28px 26px 8px;font-family:${TEXT};color:${C.ink};">
<p style="margin:0 0 6px;font-family:${TEXT};font-size:12px;letter-spacing:0.16em;text-transform:uppercase;font-weight:bold;color:${C.accent};">Beverly Meeting Digest</p>
<p style="margin:0 0 6px;font-family:${DISPLAY};font-size:30px;line-height:1.1;font-weight:800;letter-spacing:-0.02em;color:${C.ink};">Issue No. ${number} &middot; Week of ${week}</p>
<p style="margin:0 0 18px;font-family:${TEXT};font-size:14px;color:${C.faint};">Covering ${esc(covering ?? "")} &middot; Independent, not a City of Beverly publication</p>
<p style="margin:0;font-family:${TEXT};font-size:17px;line-height:1.5;color:${C.mid};">${esc(issue.description)}</p>
${RULE}
${storyHtml}
<p style="margin:6px 0 26px;"><a href="${esc(issueUrl)}" style="display:inline-block;background:${C.ink};color:${C.paper};padding:12px 22px;border-radius:4px;text-decoration:none;font-family:${TEXT};font-weight:bold;font-size:15px;">Read the full issue</a></p>
${RULE}
<p style="margin:0 0 10px;font-family:${TEXT};font-size:13px;line-height:1.55;color:${C.faint};">The full issue has the sources behind every item, the calendar of what is coming up, and any corrections.</p>
<p style="margin:0 0 20px;font-family:${TEXT};font-size:13px;line-height:1.55;color:${C.faint};">Know someone who would want this? Send them to <a href="${SITE}/digest?from=email-forward" style="color:${C.accent};">jameslaurenti.com/digest</a>.</p>
</td></tr>
</table>
`.trim();

  const firstSentence = issue.description.match(/^.*?[.!?](\s|$)/)?.[0].trim() ?? issue.description;
  return {
    slug,
    subject: flag("subject") ?? `Beverly Meeting Digest No. ${number}: week of ${week}`,
    preview_text: firstSentence,
    description: `Digest issue ${number} (${slug}), drafted by digest_email.mjs`,
    content,
    storyCount: stories.length,
  };
}

// ---- features -------------------------------------------------------------

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "\u2019", lsquo: "\u2018", rdquo: "\u201d", ldquo: "\u201c", middot: "\u00b7" };

/** HTML text to plain text: drop React's <!-- --> markers and tags, decode entities, collapse spaces. */
function text(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/\s+/g, " ")
    .trim();
}

const meta = (html, attr, name) => {
  const m = html.match(new RegExp(`<meta ${attr}="${name}" content="([^"]*)"`));
  return m ? text(m[1]) : "";
};

/** Page citations such as "(p. 12)" or "(report, p. 11, p. 12)": the email links to the page, which keeps them. */
const dropPageCites = (s) => s.replace(/\s*\((?:report, )?p\. \d+(?:, p\. \d+)*\)/g, "");

/**
 * What a feature email needs from a published page: title, description, publish date and the
 * "The short version" points (lead sentence in <strong>, then the rest), if the page has them.
 */
export function parseFeature(html) {
  const title = meta(html, "property", "og:title") || text(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? "");
  const description = meta(html, "name", "description");
  const published = meta(html, "property", "article:published_time");
  const url = meta(html, "property", "og:url");
  const section = html.match(/<section aria-label="The short version"[\s\S]*?<\/section>/)?.[0] ?? "";
  const points = [...section.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map(([, li]) => {
    const lead = text(li.match(/<strong>([\s\S]*?)<\/strong>/)?.[1] ?? "");
    const rest = dropPageCites(text(li.slice(li.indexOf("</strong>") + "</strong>".length)));
    return { lead, rest };
  }).filter((pt) => pt.lead);
  if (!title) throw new Error("no title on the page (og:title or <h1>)");
  return { title, description, published, url, points };
}

const longDate = (iso) =>
  new Date(iso).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "long", day: "numeric", year: "numeric" });

/** The email for a parsed feature. Pure, so it can be tested without the network. */
export function featureEmail(f, { slug, url, subject, intro, note, preview } = {}) {
  const link = url ?? f.url;
  const opening = intro ?? f.description;
  const dated = f.published ? `${longDate(f.published)} &middot; ` : "";
  const pointsHtml = f.points.length
    ? [
        RULE,
        `<p style="margin:0 0 12px;font-family:${TEXT};font-size:12px;letter-spacing:0.16em;text-transform:uppercase;font-weight:bold;color:${C.accent};">The short version</p>`,
        ...f.points.map(
          (pt, i) =>
            `<p style="margin:0 0 14px;font-family:${TEXT};font-size:16px;line-height:1.55;color:${C.mid};"><span style="font-family:${DISPLAY};font-weight:bold;color:${C.accent};">${i + 1}.</span> <strong style="color:${C.ink};">${esc(pt.lead)}</strong> ${esc(pt.rest)}</p>`,
        ),
      ].join("\n")
    : "";
  const content = `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.paper}" style="background:${C.paper};border-radius:6px;">
<tr><td style="padding:28px 26px 8px;font-family:${TEXT};color:${C.ink};">
<p style="margin:0 0 6px;font-family:${TEXT};font-size:12px;letter-spacing:0.16em;text-transform:uppercase;font-weight:bold;color:${C.accent};">Beverly Meeting Digest &middot; Feature</p>
<p style="margin:0 0 6px;font-family:${DISPLAY};font-size:28px;line-height:1.12;font-weight:800;letter-spacing:-0.02em;"><a href="${esc(link)}" style="color:${C.ink};text-decoration:none;">${esc(f.title)}</a></p>
<p style="margin:0 0 18px;font-family:${TEXT};font-size:14px;color:${C.faint};">${dated}Independent, not a City of Beverly publication</p>
${opening ? `<p style="margin:0;font-family:${TEXT};font-size:17px;line-height:1.5;color:${C.mid};">${esc(opening)}</p>` : ""}
${pointsHtml}
<p style="margin:10px 0 26px;"><a href="${esc(link)}" style="display:inline-block;background:${C.ink};color:${C.paper};padding:12px 22px;border-radius:4px;text-decoration:none;font-family:${TEXT};font-weight:bold;font-size:15px;">Read the full piece</a></p>
${RULE}
${note ? `<p style="margin:0 0 10px;font-family:${TEXT};font-size:14px;line-height:1.55;color:${C.mid};">${esc(note)}</p>` : ""}
<p style="margin:0 0 10px;font-family:${TEXT};font-size:13px;line-height:1.55;color:${C.faint};">The full piece has the sources behind every number.</p>
<p style="margin:0 0 20px;font-family:${TEXT};font-size:13px;line-height:1.55;color:${C.faint};">Know someone who would want this? Send them to <a href="${SITE}/digest?from=email-forward" style="color:${C.accent};">jameslaurenti.com/digest</a>.</p>
</td></tr>
</table>
`.trim();
  const firstSentence = (s) => s.match(/^.*?[.!?](\s|$)/)?.[0].trim() ?? s;
  return {
    slug,
    subject: subject ?? f.title,
    preview_text: preview ?? (f.points[0]?.lead || firstSentence(f.description)),
    description: `Feature ${slug}, drafted by digest_email.mjs`,
    content,
    storyCount: f.points.length,
  };
}

async function buildFeature(slug) {
  const res = await fetch(`${BASE}/beverly/${slug}`);
  if (!res.ok) throw new Error(`/beverly/${slug}: HTTP ${res.status} (is it published?)`);
  const f = parseFeature(await res.text());
  return featureEmail(f, {
    slug,
    url: `${SITE}/beverly/${slug}`,
    subject: flag("subject"),
    intro: flag("intro"),
    note: flag("note"),
    preview: flag("preview"),
  });
}

// ---- Kit ------------------------------------------------------------------

function apiKey() {
  if (process.env.KIT_API_KEY) return process.env.KIT_API_KEY.trim();
  const file = process.env.KIT_KEY_FILE ?? join(HERE, "..", "kit-api-key.txt");
  for (const f of [file, join(HERE, ".env")]) {
    if (!existsSync(f)) continue;
    const m = readFileSync(f, "utf8").match(/^\s*KIT_API_KEY\s*=\s*(\S+)/m);
    if (m) return m[1];
  }
  throw new Error(`no KIT_API_KEY in the environment, ${file} or .env`);
}

async function createDraft(email) {
  const res = await fetch("https://api.kit.com/v4/broadcasts", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", "X-Kit-Api-Key": apiKey() },
    body: JSON.stringify({
      subject: email.subject,
      preview_text: email.preview_text,
      description: email.description,
      content: email.content,
      public: false, // not on Kit's public web archive; the site is the archive
      published_at: new Date().toISOString(),
      send_at: null, // null = draft. This script never schedules or sends.
      email_address: null, // the account's sending address
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Kit API ${res.status}: ${JSON.stringify(body.errors ?? body)}`);
  return body.broadcast;
}

// ---- main -----------------------------------------------------------------

// Run only when called as a script, so the tests can import parseFeature and featureEmail.
async function main() {

  const email = flag("feature") ? await buildFeature(flag("feature")) : await build(flag("issue"));
  const outDir = join(HERE, ".digest-email");
  mkdirSync(outDir, { recursive: true });
  const preview = join(outDir, `${email.slug}.html`);
  writeFileSync(
    preview,
    `<!doctype html><meta charset="utf-8"><title>${esc(email.subject)}</title>` +
      `<body style="background:#fff;margin:0;padding:24px;">` +
      `<p style="font:13px sans-serif;color:#666">Subject: <b>${esc(email.subject)}</b><br>Preview text: ${esc(email.preview_text)}</p>` +
      `<div style="max-width:600px;margin:0 auto;">${email.content}</div></body>`
  );
  console.log(`${email.slug}: ${email.storyCount} ${flag("feature") ? "points" : "stories"}. Subject: ${email.subject}`);
  console.log(`Preview: ${preview}`);

  if (DRY) {
    console.log("Dry run: nothing sent to Kit.");
  } else {
    const b = await createDraft(email);
    console.log(`Kit draft created: id ${b.id}, status ${b.status}, public ${b.public}, send_at ${b.send_at}`);
    console.log("Review it in Kit under Send > Broadcasts. Nothing has been sent.");
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
