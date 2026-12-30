/**
 * Read an edition from Inside Beverly's repo into the shape extractIssue (lib.mjs) gives for an
 * issue page on jameslaurenti.com, so the edit capture, the number check and the quote check work
 * on both.
 *
 * An edition is a folder: index.ts (the order of the stories), records.ts (links to recordings and
 * documents) and one .mdx file per story, with its facts in `meta` and then its text. A draft is
 * the same folder under app/experiments/<date>/, a published edition is content/issues/<date>/.
 *
 * The stories are read with the MDX parser the site itself is built with, borrowed from the site
 * repo's node_modules, so this repo still has no dependencies. The site's components aren't run: each one is
 * turned into words here, and one this file doesn't know is an error, because copy that silently
 * goes missing is copy nobody checked.
 */
import { createRequire, stripTypeScriptTypes } from "node:module";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { extractIssue } from "./lib.mjs";

// ---- words from a story's tree -----------------------------------------------------------------

const dollars = (n) => `$${Math.abs(n).toLocaleString("en-US")}`;
const shortDate = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const pastIssue = (date, id) => `/issues/${date}${id ? `/${id}` : ""}`;
export const clock = (s) => {
  const pad = (n) => String(n).padStart(2, "0");
  const [h, m] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)];
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
};
const list = (x) => [x].flat(Infinity).filter((n) => n != null && typeof n !== "boolean");
const el = (type, children, props) => ({ type, props: { ...props, children } });

/** Components that print more than their children, as plain elements with the same words. */
const PARTS = {
  Points: ({ items }) => items.map(([name, about]) => el("li", [`${name}: `, about])),
  // One block to a row, so a changed figure shows up with what it's about.
  Table: ({ head, rows }) => [head, ...rows].map((row) => el("tr", [...row.flatMap((cell, i) => (i ? [", ", cell] : [cell])), ". "])),
  Timeline: ({ children }) => children,
  Step: ({ when, children }) => el("li", [`${when}: `, children]),
  Fold: ({ title, gist, children }) => [el("p", `${title}. ${gist}`), children],
  Pictures: ({ children }) => children,
  Picture: ({ children }) => el("figcaption", children),
  // One block for a chart: its title, what it draws, and the source it names underneath. One that holds
  // paragraphs or tables is a block for each.
  Chart: ({ title, source, children }) => el("figure", [`${title}. `, children, " ", source], { sourced: Boolean(source) }),
  Share: ({ label, percent }) => `${label}: ${percent}%. `,
  Rows: ({ title, rows }) => [`${title}. `, ...rows.map((r) => `${r.name}: ${r.amount}. `)],
  StepThrough: ({ changes }) => changes.map((c) => `${c.name}: ${dollars(c.amount)}. ${c.say} `),
  TaxBill: ({ children }) => children,
  Doc: ({ href, p, children }) => el("a", [children, `, p. ${p}`], { href: `${href}#page=${p}` }),
  Out: ({ href, children }) => el("a", children, { href }),
  Earlier: ({ date, id, children }) => el("a", [...(list(children).length ? [children, ", "] : []), `${shortDate(date)} edition`], { href: pastIssue(date, id) }),
};

/** Components written out as elements. Moment stays: it is a link to a recording, not words. */
function plain(node) {
  return list(node).flatMap((n) => {
    if (typeof n !== "object") return [String(n)];
    if (typeof n.type === "string") return [{ type: n.type, props: { ...n.props, children: plain(n.props.children) } }];
    if (typeof n.type === "symbol") return plain(n.props.children); // a fragment
    if (typeof n.type === "function") return plain(n.type(n.props)); // a part the story makes for itself
    const name = n.type?.component;
    if (name === "Moment") return [{ type: "Moment", props: n.props }];
    if (!PARTS[name]) throw new Error(`<${name ?? "?"}> is new to tools/editlog/edition.mjs: say there how it reads as words`);
    return plain(PARTS[name](n.props));
  });
}

const KINDS = { p: "p", li: "li", blockquote: "blockquote", tr: "cell", figcaption: "caption", figure: "caption" };
const HEADING = /^h[1-6]$/;
const nested = (nodes, test) => nodes.some((n) => n.type && (test(n.type) || nested(n.props.children ?? [], test)));

function read(nodes) {
  const out = { text: "", moments: [], documents: 0 };
  for (const n of nodes) {
    if (typeof n === "string") { out.text += n; continue; }
    if (n.type === "Moment") { for (const s of [n.props.s].flat()) out.moments.push({ src: n.props.src, s }); continue; }
    if (n.type === "a" && /^https?:/.test(n.props.href ?? "")) out.documents++;
    const inner = read(n.props.children ?? []);
    out.text += n.type === "br" ? " " : inner.text;
    out.moments.push(...inner.moments);
    out.documents += inner.documents;
  }
  return out;
}

/** Tidy spaces, and the brackets a recording link leaves behind: "said ()." and "(; the estimate)". */
export const tidy = (s) =>
  s.replace(/\s+/g, " ").replace(/\(\s*[;,]\s*/g, "(").replace(/\s*[;,]\s*\)/g, ")").replace(/\s*\(\s*\)/g, "")
    .replace(/\s+([,.;:!?)])/g, "$1").replace(/\(\s+/g, "(").trim();

/** A story's text piece by piece, in reading order: subheads, paragraphs, list items, table rows, captions. */
export function passages(tree) {
  const out = [];
  const walk = (nodes, kind = "p", sourced = false) => {
    let loose = [];
    const flush = () => { out.push({ kind, nodes: loose, sourced }); loose = []; };
    for (const n of nodes) {
      const children = n.props?.children ?? [];
      if (typeof n === "string" || (!KINDS[n.type] && !nested([n], (t) => t in KINDS || HEADING.test(t)))) { loose.push(n); continue; }
      flush();
      const from = sourced || n.props.sourced;
      if (HEADING.test(n.type)) out.push({ kind: "heading", nodes: children });
      else if (KINDS[n.type] && !nested(children, (t) => t in KINDS)) out.push({ kind: n.type === "p" ? kind : KINDS[n.type], nodes: children, sourced: from });
      else walk(children, KINDS[n.type] ?? kind, from);
    }
    flush();
  };
  walk(plain(tree));
  return out.filter((p) => tidy(read(p.nodes).text));
}

/** Those pieces in extractIssue's blocks. A subhead opens the paragraph under it, as a bold lead-in does. */
export function blocksOf(tree) {
  const out = [];
  let heading = "";
  for (const { kind, nodes, sourced } of passages(tree)) {
    const { text, ...links } = read(nodes);
    if (kind === "heading") { heading = tidy(text); continue; }
    if (sourced && !links.moments.length) links.documents ||= 1; // a chart that says where it's from has a source, linked or not
    const lead = heading && `${heading}${/[.?!:]$/.test(heading) ? "" : "."} `;
    heading = "";
    out.push({ kind, text: lead + tidy(text), ...links });
  }
  if (heading) out.push({ kind: "p", text: heading, moments: [], documents: 0 });
  return out;
}

/** One story in extractIssue's shape. The short version opens the story on the page, so it is its first block. */
export function storyOf(meta, tree) {
  const short = tidy((meta.short ?? "").replaceAll("==", ""));
  const { hear, vote } = meta;
  const recordings = (meta.sources ?? []).filter((s) => /recording/i.test(s.detail)).length;
  const opening = !short || meta.opensItself ? [] : [{
    kind: "short", text: short, moments: hear ? [{ src: hear.src, s: hear.s }] : [], documents: (meta.sources ?? []).length - recordings,
  }];
  return {
    id: meta.slug,
    eyebrow: meta.topic ?? null,
    headline: meta.headline,
    dek: meta.opensItself ? short : null,
    from: [meta.body, meta.when].filter(Boolean).join(" · ") || null,
    ...(vote && { vote: tidy(`${vote.tally}, ${vote.outcome}. ${vote.names}`) }),
    blocks: [...opening, ...blocksOf(tree)],
  };
}

// ---- files to trees ----------------------------------------------------------------------------

const VIDEO = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{11})/;
const IMPORT = /^import\s+([^;]*?)\s+from\s+["']([^"']+)["'];?[ \t]*$/gm;

/** Anything a story borrows from the site that isn't its words: an address, a picture. It prints as nothing. */
const nothing = new Proxy(() => "", {
  get: (_, k) => (k === Symbol.toPrimitive || k === "toString" ? () => "" : nothing),
  apply: () => "",
});

/** The site's own helpers that end up in a story's links and times (content/format.ts there). */
const FORMAT = { at: (url, s) => `${url}&t=${s}s`, pastIssue, clock };

/** The names a file imports, and what each stands for here. */
function imports(src, records) {
  const scope = {};
  for (const [, what, from] of src.matchAll(IMPORT)) {
    if (what.startsWith("type ")) continue;
    const file = from.match(/^\.\/(.+)\.mdx$/)?.[1];
    const value = (name) => {
      if (file) return { file };
      if (from === "./records") return name === "*" ? records : records[name] ?? missing(name);
      if (/\/records$/.test(from)) throw new Error(`${from}: take links from the edition's own records.ts, so the checks can follow them`);
      if (from.startsWith("@/components/")) return { component: name };
      if (from === "@/content/format" && FORMAT[name]) return FORMAT[name];
      return nothing;
    };
    const missing = (name) => { throw new Error(`records.ts has no ${name}`); };
    const named = what.match(/\{([^}]*)\}/)?.[1] ?? "";
    for (const part of named.split(",").map((s) => s.trim()).filter(Boolean)) {
      const [name, as = name] = part.split(/\s+as\s+/);
      scope[as] = value(name);
    }
    const whole = what.replace(/\{[^}]*\}/, "").replace(/,/g, "").trim();
    if (whole) { const star = whole.match(/^\*\s+as\s+(\w+)$/); scope[star?.[1] ?? whole] = value(star ? "*" : "default"); }
  }
  return scope;
}

/** What a small TypeScript file of constants exports. It only ever comes from the site's own repo. */
function constants(src, records) {
  const scope = imports(src, records);
  const js = stripTypeScriptTypes(src).replace(IMPORT, "").replace(/^export\s+(?=const|function)/gm, "");
  const names = [...js.matchAll(/^const\s+(\w+)/gm)].map((m) => m[1]);
  return new Function(...Object.keys(scope), `${js}\nreturn { ${names.join(", ")} };`)(...Object.values(scope));
}

/** An edition's own objects, and its stories as trees. files: {"index.ts": source, ...}. mdx: the site's own @mdx-js/mdx. */
export async function openEdition(files, mdx) {
  const records = files["records.ts"] ? constants(files["records.ts"], {}) : {};
  const story = async ({ file: name }) => {
    const src = files[`${name}.mdx`];
    if (src == null) throw new Error(`index.ts names ${name}.mdx, which isn't in the folder`);
    const scope = imports(src, records);
    const given = Object.keys(scope).map((k) => `export const ${k} = arguments[0].scope[${JSON.stringify(k)}]`).join("\n");
    const code = await mdx.compile(`${given}\n\n${src.replace(IMPORT, "")}`, { outputFormat: "function-body" });
    const jsx = (type, props) => ({ type, props });
    const { default: Body, meta = {} } = await mdx.run(String(code), { scope, jsx, jsxs: jsx, Fragment: Symbol.for("fragment"), baseUrl: import.meta.url });
    const tags = [...src.matchAll(/<([A-Z]\w*)/g)].map((m) => m[1]).filter((t) => !(t in scope));
    return { meta, tree: Body({ components: Object.fromEntries(tags.map((t) => [t, { component: t }])) }) };
  };
  const { issue } = constants(files["index.ts"], records);
  const stories = [];
  for (const s of issue.stories) stories.push(await story(s));
  return { issue, records, stories, also: issue.also && (await story(issue.also)).tree, corrections: issue.corrections && (await story(issue.corrections)).tree };
}

/** An edition in extractIssue's shape. */
export async function editionOf(files, mdx) {
  const { issue, records, ...parts } = await openEdition(files, mdx);
  const videos = Object.fromEntries(Object.entries(records).flatMap(([name, url]) => {
    const id = typeof url === "string" && url.match(VIDEO)?.[1];
    return id ? [[name, id]] : [];
  }));
  // Moments keep the recording's name, as on the old pages, so the checks can look it up.
  const nameOf = new Map(Object.keys(videos).map((name) => [records[name], name]));
  const stories = parts.stories.map(({ meta, tree }) => storyOf(meta, tree));
  if (parts.also) stories.push(storyOf({ slug: "also", headline: "Also this week" }, parts.also));
  if (parts.corrections) stories.push(storyOf({ slug: "corrections", headline: "Corrections" }, parts.corrections));
  for (const s of stories) for (const b of s.blocks) for (const m of b.moments) m.src = nameOf.get(m.src) ?? null;
  return { number: null, lede: tidy(`${issue.teaser.headline}. ${issue.teaser.plus}`), videos, stories };
}

// ---- where the files come from -----------------------------------------------------------------

const parser = (site) => import(pathToFileURL(createRequire(join(site, "package.json")).resolve("@mdx-js/mdx")).href);
const WANTED = /^(index\.ts|records\.ts|[\w-]+\.mdx)$/;

/** An edition as it stood at one commit of the site repo. */
export async function editionAt(site, commit, folder) {
  const git = (...args) => execFileSync("git", args, { cwd: site, encoding: "utf8", maxBuffer: 1 << 28 });
  const names = git("ls-tree", "--name-only", `${commit}:${folder}`).split("\n").filter((f) => WANTED.test(f));
  return editionOf(Object.fromEntries(names.map((f) => [f, git("show", `${commit}:${folder}/${f}`)])), await parser(site));
}

/** The files of an edition's folder on disk, and the parser of the site it's in. */
export async function folderOf(path) {
  let site = resolve(path);
  while (!existsSync(join(site, "node_modules", "@mdx-js"))) {
    if (dirname(site) === site) throw new Error(`${path} isn't in a copy of the site with its packages installed (npm install)`);
    site = dirname(site);
  }
  const files = readdirSync(path).filter((f) => WANTED.test(f));
  return [Object.fromEntries(files.map((f) => [f, readFileSync(join(path, f), "utf8")])), await parser(site)];
}

/** What a check was pointed at: an old issue page (page.tsx), or an edition's folder. */
export async function readIssue(path) {
  return statSync(path).isDirectory() ? editionOf(...(await folderOf(path))) : extractIssue(readFileSync(path, "utf8"));
}
