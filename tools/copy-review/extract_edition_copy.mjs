/**
 * Turn an Inside Beverly edition into per-tab paragraph lists for a Google Doc review copy. The
 * output is the same tabs.json extract_issue_copy.py makes from a jameslaurenti.com page, so
 * build_doc_requests.py takes either. It reads the edition's files, so nothing has to be running.
 *
 *   node tools/copy-review/extract_edition_copy.mjs <site repo>/app/experiments/<slug> <tabs.json> ['<titles json>']
 *
 * titles: {"taxes": "02 Tax bills"}. Left out, a tab is named by its story's place and address.
 *
 * tabs.json = [{title, paras: [{style, runs: [{text, url?, bold?, italic?}]}]}]
 * style: HEADING_1 | HEADING_2 | HEADING_3 | NORMAL | BULLET | NOTE. A NOTE is guidance, never copy.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { clock, folderOf, openEdition, passages, tidy } from "../editlog/edition.mjs";

const SITE = "https://insidebeverly.com";

/** Linked and bold pieces of text. A recording link reads "[▶ 1:38:47]", as on the old docs. */
function pieces(nodes, look = {}) {
  return nodes.flatMap((n) => {
    if (typeof n === "string") return [{ text: n, ...look }];
    const { children = [], href, src, s } = n.props;
    if (n.type === "Moment") return [s].flat().map((second) => ({ text: `[▶ ${clock(second)}]`, url: `${src}&t=${second}s` }));
    if (n.type === "br") return [{ text: " ", ...look }];
    if (n.type === "a") return pieces(children, { ...look, url: href.startsWith("/") ? SITE + href : href });
    if (n.type === "strong" || n.type === "b") return pieces(children, { ...look, bold: true });
    if (n.type === "em" || n.type === "i") return pieces(children, { ...look, italic: true });
    return pieces(children, look);
  });
}

/** Single spaces across pieces, none at the ends, and neighbors that look the same joined. */
export function runsOf(nodes) {
  const out = [];
  for (const piece of pieces(nodes)) {
    let text = piece.text.replace(/\s+/g, " ");
    if (!out.length || out.at(-1).text.endsWith(" ")) text = text.trimStart();
    if (!text) continue;
    const last = out.at(-1);
    // Two recording links in a row stay two links.
    if (last && !piece.text.startsWith("[▶") && last.url === piece.url && last.bold === piece.bold && last.italic === piece.italic) last.text += text;
    else out.push({ ...piece, text });
  }
  if (out.length) out.at(-1).text = out.at(-1).text.trimEnd();
  return out.filter((r) => r.text);
}

const line = (style, text, look) => ({ style, runs: [{ text, ...look }] });
const labeled = (label, ...runs) => ({ style: "NORMAL", runs: [{ text: `${label}: `, bold: true }, ...runs.filter((r) => r.text)] });
const STYLES = { li: "BULLET", heading: "HEADING_3" };
const LABELS = { blockquote: "Pull quote", caption: "Chart or caption", cell: "Table row" };

const body = (tree) => passages(tree).map(({ kind, nodes }) =>
  LABELS[kind] ? labeled(LABELS[kind], ...runsOf(nodes)) : { style: STYLES[kind] ?? "NORMAL", runs: runsOf(nodes) });

const sources = ({ sources: list = [], sourcesGist }) => [
  line("HEADING_3", "Sources"),
  labeled("One-line summary", { text: sourcesGist }),
  ...list.map(({ title, detail, href }) => ({
    style: "BULLET", runs: [{ text: title, url: href.startsWith("/") ? SITE + href : href }, { text: ` (${detail})` }],
  })),
];

function storyTab({ meta, tree }, title) {
  const { hear, vote } = meta;
  return {
    title,
    paras: [
      line("NOTE", [meta.topic, meta.body, meta.when].filter(Boolean).join(" · ")),
      line("HEADING_1", meta.headline),
      line("HEADING_3", meta.opensItself ? "Summary for search and feeds (not shown on the page)" : "Short version"),
      ...(meta.short.includes("==") ? [line("NOTE", "The words between == and == get the yellow highlighter. Keep the marks, or move them.")] : []),
      line("NORMAL", tidy(meta.short)),
      ...(vote ? [labeled("Vote", { text: `${vote.tally}, ${vote.outcome}. ${vote.names}` })] : []),
      line("HEADING_3", "Story"),
      ...body(tree),
      ...(hear ? [labeled("Hear button", { text: `▶ ${hear.label} (${hear.recording}, ${clock(hear.s)})`, url: `${hear.src}&t=${hear.s}s` })] : []),
      ...sources(meta),
    ],
  };
}

const day = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
const month = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short" });

function dateRow({ date, about, title, what, when, from }) {
  const words = [when && `${when}.`, what].filter(Boolean).join(" ");
  const links = [from ?? []].flat().flatMap(({ label, href }) => [{ text: " " }, { text: label, url: href.startsWith("/") ? SITE + href : href }]);
  return {
    style: "BULLET",
    runs: [{ text: `${about ? `${about}-${month(date)}` : day(date)}: ${title}.${words ? " " : ""}`, bold: true }, ...(words ? [{ text: words }] : []), ...links],
  };
}

export function tabsOf({ issue, stories, also, corrections }, titles = {}) {
  const { teaser, comingUp } = issue;
  return [
    {
      title: "Front page",
      paras: [
        line("HEADING_1", "Front page"),
        line("NOTE", "How the front page introduces this edition, for someone who hasn't read it."),
        labeled("Headline", { text: teaser.headline }),
        labeled("Line under it", { text: teaser.plus }),
      ],
    },
    ...stories.map((s, i) => storyTab(s, titles[s.meta.slug] ?? `${String(i + 1).padStart(2, "0")} ${s.meta.slug}`)),
    {
      title: "Also and Coming up",
      paras: [
        ...(also ? [line("HEADING_1", "Also this week"), ...body(also)] : []),
        ...(corrections ? [line("HEADING_1", "Corrections"), ...body(corrections)] : []),
        line("HEADING_1", "Coming up"),
        line("NORMAL", comingUp.dek),
        ...comingUp.dates.map(dateRow),
        ...sources(comingUp),
      ],
    },
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [folder, out, titles = "{}"] = process.argv.slice(2);
  if (!out) {
    console.error("usage: node tools/copy-review/extract_edition_copy.mjs <edition folder> <tabs.json> ['<titles json>']");
    process.exit(1);
  }
  const tabs = tabsOf(await openEdition(...(await folderOf(folder))), JSON.parse(titles));
  writeFileSync(out, JSON.stringify(tabs, null, 1));
  for (const { title, paras } of tabs) {
    console.log(title, paras.length, "paras", paras.reduce((n, p) => n + p.runs.map((r) => r.text).join("").split(/\s+/).filter(Boolean).length, 0), "words");
  }
}
