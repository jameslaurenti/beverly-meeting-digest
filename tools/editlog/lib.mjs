/**
 * Edit capture, the pure part: turn an issue page's source (page.tsx) into plain story text,
 * and compare two versions of an issue.
 *
 * An issue page is a hand-written React file. Each story is a <section id="..."> with a summary
 * line in data-dek, an <H2> headline, a <From> source line, and paragraphs (<p>) and list items
 * (<li>) whose recording links are <Moment src={VIDEO} s={seconds} /> pills. This reads that
 * markup with regular expressions rather than a JSX parser: the pages follow one house pattern,
 * and a parser would be the repo's first dependency. The tests pin the pattern down.
 * An edition on insidebeverly.com is read by edition.mjs instead, into the same shape.
 */

const ENTITIES = {
  apos: "'", quot: '"', amp: "&", lt: "<", gt: ">", nbsp: " ",
  ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’",
  mdash: "—", ndash: "–", hellip: "…", middot: "·", times: "×",
  deg: "°", frac12: "½", sect: "§", rarr: "→", larr: "←", minus: "−",
};

export function decodeEntities(s) {
  return s.replace(/&(#x?[0-9a-f]+|[a-z0-9]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Recording pills in a fragment: [{src, s}] in reading order. */
export function moments(fragment) {
  return [...fragment.matchAll(/<Moment\b([^>]*?)\/>/g)].map((m) => ({
    src: (m[1].match(/src=\{([A-Za-z0-9_]+)\}/) || [])[1] ?? null,
    s: Number((m[1].match(/\bs=\{(\d+)\}/) || [])[1] ?? NaN),
  }));
}

/** JSX fragment to plain text: keep text and string literals, drop markup and expressions. */
export function jsxText(fragment) {
  let s = fragment
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "") // {/* comments */}
    .replace(/<Moment\b[^>]*?\/>/g, "") // recording pills
    .replace(/<([A-Z][A-Za-z0-9]*)\b[^>]*?\/>/g, "") // other self-closing components
    .replace(/\{\s*"((?:[^"\\]|\\.)*)"\s*\}/g, (_, t) => t.replace(/\\(.)/g, "$1")) // {"text"}
    .replace(/\{\s*'((?:[^'\\]|\\.)*)'\s*\}/g, (_, t) => t.replace(/\\(.)/g, "$1"))
    .replace(/\{[^{}]*\}/g, ""); // remaining expressions
  s = s.replace(/<[^>]+>/g, ""); // tags (their children stay)
  return decodeEntities(s).replace(/\s+/g, " ").replace(/\s+([,.;:!?)])/g, "$1").replace(/\(\s+/g, "(").trim();
}

function attr(openTag, name) {
  const m =
    openTag.match(new RegExp(`\\b${name}=\\{\\s*"((?:[^"\\\\]|\\\\.)*)"\\s*\\}`)) ||
    openTag.match(new RegExp(`\\b${name}="([^"]*)"`));
  return m ? decodeEntities(m[1].replace(/\\(.)/g, "$1")) : null;
}

const BLOCK = /<(p|li|figcaption|td|th|blockquote)\b([^>]*)>([\s\S]*?)<\/\1>/g;

/** Text blocks in a section body, in reading order. Data-driven lists ({x.map(...)}) are skipped. */
export function blocks(body) {
  const out = [];
  for (const m of body.matchAll(BLOCK)) {
    const inner = m[3];
    if (/<(p|li|figcaption|td|th|blockquote)\b/.test(inner)) { // a container: take its children
      out.push(...blocks(inner));
      continue;
    }
    const text = jsxText(inner);
    if (!text || /^[\s·|,]*$/.test(text)) continue;
    out.push({
      kind: m[1] === "th" || m[1] === "td" ? "cell" : m[1] === "figcaption" ? "caption" : m[1],
      text,
      moments: moments(inner),
      documents: (inner.match(/<Src\b/g) || []).length, // links to a document or article
    });
  }
  return out;
}

/**
 * Recording constants: {FFC1117: "-lvDkqE3Tls"} from lines like
 * const FFC1117 = `${V}-lvDkqE3Tls`;  or  const PB = "https://www.youtube.com/watch?v=Jit2sKWagGI";
 */
export function videoIds(src) {
  const out = {};
  for (const m of src.matchAll(/const\s+([A-Z][A-Za-z0-9_]*)\s*=\s*[`"'](?:\$\{V\}|https:\/\/(?:www\.)?youtube\.com\/watch\?v=|https:\/\/youtu\.be\/)([A-Za-z0-9_-]{11})/g)) {
    out[m[1]] = m[2];
  }
  return out;
}

/** The whole issue: {number, lede, videos, stories: [{id, eyebrow, headline, dek, from, blocks}]}. */
export function extractIssue(src) {
  const number = Number((src.match(/Issue No\.\s*(\d+)/) || [])[1] ?? NaN);
  const videos = videoIds(src);
  const header = (src.match(/<header\b[\s\S]*?<\/header>/) || [""])[0];
  const headerPs = [...header.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)].map((m) => jsxText(m[1]));
  const lede = headerPs.length ? headerPs.reduce((a, b) => (b.length > a.length ? b : a)) : "";

  const stories = [];
  for (const m of src.matchAll(/<section\b([^>]*)>([\s\S]*?)<\/section>/g)) {
    const open = m[1];
    const body = m[2];
    const id = attr(open, "id");
    if (!id) continue;
    const pick = (re) => {
      const x = body.match(re);
      return x ? jsxText(x[1]) : null;
    };
    stories.push({
      id,
      eyebrow: pick(/<Eyebrow>([\s\S]*?)<\/Eyebrow>/),
      headline: pick(/<H2>([\s\S]*?)<\/H2>/) ?? pick(/<h2\b[^>]*>([\s\S]*?)<\/h2>/),
      dek: attr(open, "data-dek"),
      from: pick(/<From>([\s\S]*?)<\/From>/),
      blocks: blocks(body),
    });
  }
  return { number, lede, videos, stories };
}

// ---- comparing two versions ----------------------------------------------------------------

export const words = (s) => (s || "").toLowerCase().match(/[\p{L}\p{N}$%.,'’-]+/gu)?.map((w) => w.replace(/[.,]+$/, "")) ?? [];

/** Word-level edit distance (insertions + deletions + substitutions). */
export function wordDistance(a, b) {
  const A = Array.isArray(a) ? a : words(a);
  const B = Array.isArray(b) ? b : words(b);
  if (!A.length) return B.length;
  if (!B.length) return A.length;
  let prev = new Uint32Array(B.length + 1).map((_, j) => j);
  let cur = new Uint32Array(B.length + 1);
  for (let i = 1; i <= A.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= B.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1));
    }
    [prev, cur] = [cur, prev];
  }
  return prev[B.length];
}

/** Longest common subsequence of words: how many words survive, in order, from a to b. */
export function wordsInCommon(a, b) {
  const A = Array.isArray(a) ? a : words(a);
  const B = Array.isArray(b) ? b : words(b);
  let prev = new Uint32Array(B.length + 1);
  let cur = new Uint32Array(B.length + 1);
  for (let i = 1; i <= A.length; i++) {
    cur[0] = 0;
    for (let j = 1; j <= B.length; j++) {
      cur[j] = A[i - 1] === B[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[B.length];
}

/** 0..1, how alike two blocks are: 1 - distance / longer length. */
export function similarity(a, b) {
  const A = words(a), B = words(b);
  const n = Math.max(A.length, B.length);
  return n ? 1 - wordDistance(A, B) / n : 1;
}

/** Longest increasing subsequence, returning the positions in `xs` that belong to it. */
function lisPositions(xs) {
  const tails = [], prevIdx = new Array(xs.length), tailIdx = [];
  xs.forEach((x, i) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] < x) lo = mid + 1; else hi = mid; }
    tails[lo] = x; tailIdx[lo] = i; prevIdx[i] = lo ? tailIdx[lo - 1] : -1;
  });
  const keep = new Set();
  for (let i = tailIdx[tails.length - 1]; i !== undefined && i >= 0; i = prevIdx[i]) keep.add(i);
  return keep;
}

export const REWRITE_FLOOR = 0.4; // below this, a pair is a cut plus an addition, not a rewrite

/**
 * Align the blocks of two versions of one story. Exact matches first, then the most similar
 * remaining pairs above REWRITE_FLOOR, one-to-one. Returns per-block outcomes:
 * kept, rewritten (with similarity), cut, added, and which kept or rewritten blocks moved.
 */
export function alignBlocks(before, after) {
  const pairs = [];
  const usedA = new Set(), usedB = new Set();
  before.forEach((a, i) => {
    const j = after.findIndex((b, k) => !usedB.has(k) && b.text === a.text);
    if (j >= 0) { pairs.push({ i, j, sim: 1 }); usedA.add(i); usedB.add(j); }
  });
  const cands = [];
  before.forEach((a, i) => {
    if (usedA.has(i)) return;
    after.forEach((b, j) => {
      if (usedB.has(j)) return;
      const sim = similarity(a.text, b.text);
      if (sim >= REWRITE_FLOOR) cands.push({ i, j, sim });
    });
  });
  cands.sort((x, y) => y.sim - x.sim);
  for (const c of cands) {
    if (usedA.has(c.i) || usedB.has(c.j)) continue;
    pairs.push(c); usedA.add(c.i); usedB.add(c.j);
  }
  pairs.sort((x, y) => x.i - y.i);
  const inOrder = lisPositions(pairs.map((p) => p.j));
  const out = [];
  pairs.forEach((p, k) => {
    out.push({
      op: p.sim === 1 ? "kept" : "rewritten",
      before: p.i, after: p.j,
      similarity: Number(p.sim.toFixed(3)),
      moved: !inOrder.has(k),
      wordsChanged: p.sim === 1 ? 0 : wordDistance(before[p.i].text, after[p.j].text),
    });
  });
  before.forEach((a, i) => { if (!usedA.has(i)) out.push({ op: "cut", before: i, words: words(a.text).length }); });
  after.forEach((b, j) => { if (!usedB.has(j)) out.push({ op: "added", after: j, words: words(b.text).length }); });
  return out;
}

const storyText = (s) => [s.headline, s.dek, s.vote, ...s.blocks.map((b) => b.text)].filter(Boolean).join("\n");

/** Compare two extracted issues. */
export function diffIssues(before, after) {
  const afterIds = after.stories.map((s) => s.id);
  const beforeIds = before.stories.map((s) => s.id);
  const stories = [];
  for (const b of before.stories) {
    const a = after.stories.find((s) => s.id === b.id);
    if (!a) {
      stories.push({ id: b.id, op: "cut", headline: b.headline, words: words(storyText(b)).length });
      continue;
    }
    const blocks = alignBlocks(b.blocks, a.blocks);
    const wb = words(storyText(b)).length;
    const wa = words(storyText(a)).length;
    const dist = wordDistance(storyText(b), storyText(a));
    const common = wordsInCommon(storyText(b), storyText(a));
    stories.push({
      id: b.id,
      op: dist === 0 ? "kept" : "edited",
      headlineChanged: b.headline !== a.headline,
      dekChanged: b.dek !== a.dek,
      ...((b.vote || a.vote) && { voteChanged: b.vote !== a.vote }), // Inside Beverly's vote line
      wordsBefore: wb,
      wordsAfter: words(storyText(a)).length,
      wordsChanged: dist,
      changeRate: wb ? Number((dist / wb).toFixed(3)) : null,
      draftKept: wb ? Number((common / wb).toFixed(3)) : null,
      publishedNew: wa ? Number(((wa - common) / wa).toFixed(3)) : null,
      counts: countOps(blocks),
      blocks,
    });
  }
  for (const a of after.stories) {
    if (!beforeIds.includes(a.id)) stories.push({ id: a.id, op: "added", headline: a.headline, words: words(storyText(a)).length });
  }
  // Story order: which surviving stories changed position.
  const common = beforeIds.filter((id) => afterIds.includes(id));
  const keep = lisPositions(common.map((id) => afterIds.indexOf(id)));
  const movedStories = common.filter((_, k) => !keep.has(k));
  for (const s of stories) if (movedStories.includes(s.id)) s.moved = true;

  const issueBefore = [before.lede, ...before.stories.map(storyText)].join("\n");
  const issueAfter = [after.lede, ...after.stories.map(storyText)].join("\n");
  const wb = words(issueBefore).length;
  const wa = words(issueAfter).length;
  const dist = wordDistance(issueBefore, issueAfter);
  const survived = wordsInCommon(issueBefore, issueAfter);
  return {
    ledeChanged: before.lede !== after.lede,
    wordsBefore: wb,
    wordsAfter: wa,
    wordsChanged: dist,
    changeRate: wb ? Number((dist / wb).toFixed(3)) : null,
    // Clearer than changeRate when an issue grows: additions count against changeRate.
    draftKept: wb ? Number((survived / wb).toFixed(3)) : null, // share of the draft's words that survive, in order
    publishedNew: wa ? Number(((wa - survived) / wa).toFixed(3)) : null, // share of the published words not in the draft
    storiesCut: stories.filter((s) => s.op === "cut").map((s) => s.id),
    storiesAdded: stories.filter((s) => s.op === "added").map((s) => s.id),
    storiesMoved: movedStories,
    counts: countOps(stories.flatMap((s) => s.blocks ?? [])),
    stories,
  };
}

function countOps(blocks) {
  const c = { kept: 0, rewritten: 0, cut: 0, added: 0, moved: 0 };
  for (const b of blocks) { c[b.op]++; if (b.moved) c.moved++; }
  return c;
}

// ---- The Gemini pass (label P4, from issue 13) -------------------------------------------------
// Under P4, Gemini rewrites the draft before James reads it, and Claude commits the checked result
// as "Issue N Gemini pass: ...", or "Feb 1 edition Gemini pass: ..." on Inside Beverly, where
// editions go by date. That commit splits draft to published into the pass and James.

export const GEMINI_PASS = /^(?:Issue \d+|[A-Z][a-z]{2} \d{1,2} edition) Gemini pass\b/i;

/** The pass commit among "<sha> <date> <subject>" lines, oldest first; null when there is none. */
export function passCommit(lines) {
  for (const line of lines) {
    const m = /^(\S+) (\S+) (.*)$/.exec(line.trim());
    if (m && GEMINI_PASS.test(m[3])) return { sha: m[1], date: m[2], subject: m[3] };
  }
  return null;
}

/** diff.md lines for the split: what the pass changed, and what James changed after it. */
export function passLines(pass, dPass, dJames) {
  const pct = (r) => (r == null ? "n/a" : `${(r * 100).toFixed(1)}%`);
  return [
    `## The Gemini pass (P4): ${pass.commit.slice(0, 7)} (${pass.date.slice(0, 10)})`,
    "",
    `- The pass, draft to Gemini commit: ${pct(dPass.draftKept)} of the draft's words kept, edit distance ${dPass.wordsChanged} words (${pct(dPass.changeRate)} of the draft); ${dPass.counts.rewritten} paragraphs rewritten, ${dPass.counts.cut} cut, ${dPass.counts.added} added.`,
    `- James, Gemini commit to published: ${pct(dJames.draftKept)} of the pass's words kept, edit distance ${dJames.wordsChanged} words (${pct(dJames.changeRate)} of the pass); ${dJames.counts.rewritten} paragraphs rewritten, ${dJames.counts.cut} cut, ${dJames.counts.added} added.`,
    "- The paragraph list below is draft to published, both together. diff.json has each half paragraph by paragraph.",
    "",
  ];
}
