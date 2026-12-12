"""Turn the rendered issue page into per-tab paragraph lists for a Google Doc review copy.

Output: tabs.json = [{title, paras: [{style, runs: [{text, url?, bold?, italic?}]}]}]
style: HEADING_1 | HEADING_2 | HEADING_3 | NORMAL | BULLET | NOTE
"""
import json, sys, re
from html.parser import HTMLParser
from html import unescape

VOID = {"br", "img", "meta", "link", "input", "hr", "path", "circle", "rect", "line"}


class Node:
    def __init__(self, tag, attrs, parent=None):
        self.tag, self.attrs, self.parent, self.kids = tag, dict(attrs), parent, []

    def text(self):
        return "".join(k if isinstance(k, str) else k.text() for k in self.kids)

    def find_all(self, pred):
        out = []
        for k in self.kids:
            if isinstance(k, Node):
                if pred(k):
                    out.append(k)
                out += k.find_all(pred)
        return out


class P(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("root", [])
        self.cur = self.root

    def handle_starttag(self, tag, attrs):
        n = Node(tag, attrs, self.cur)
        self.cur.kids.append(n)
        if tag not in VOID:
            self.cur = n

    def handle_endtag(self, tag):
        c = self.cur
        while c is not self.root and c.tag != tag:
            c = c.parent
        if c is not self.root:
            self.cur = c.parent

    def handle_data(self, d):
        self.cur.kids.append(d)


def runs_of(node, bold=False):
    """Inline runs. Recording pills become '▶ 1:38:47' linked; links keep their url."""
    out = []
    for k in node.kids:
        if isinstance(k, str):
            out.append({"text": k, "bold": bold})
            continue
        if k.tag in ("script", "style", "svg"):
            continue
        if k.tag == "a":
            href = unescape(k.attrs.get("href", ""))
            if k.attrs.get("data-placement") == "inline-moment":
                out.append({"text": f"[▶ {k.attrs.get('data-moment')}]", "url": href})
            else:
                out.append({"text": k.text(), "url": href if href.startswith("http") else
                            ("https://www.jameslaurenti.com" + href if href.startswith("/") else None), "bold": bold})
            continue
        out += runs_of(k, bold or k.tag in ("b", "strong"))
    return out


def clean(runs):
    """Collapse whitespace across runs, drop empties, trim ends."""
    out = []
    for r in runs:
        t = re.sub(r"\s+", " ", r["text"])
        if not t:
            continue
        r = {**r, "text": t}
        if out and out[-1].get("url") == r.get("url") and out[-1].get("bold") == r.get("bold") and not r.get("url"):
            out[-1]["text"] += t
        else:
            out.append(r)
    if out:
        out[0]["text"] = out[0]["text"].lstrip()
        out[-1]["text"] = out[-1]["text"].rstrip()
    # no double spaces at run joins
    for a, b in zip(out, out[1:]):
        if a["text"].endswith(" ") and b["text"].startswith(" "):
            b["text"] = b["text"][1:]
    return [r for r in out if r["text"]]


def para(style, runs):
    return {"style": style, "runs": clean(runs)}


def plain(style, text, **kw):
    return {"style": style, "runs": [{"text": text, **kw}]}


p = P()
p.feed(open(sys.argv[1], encoding="utf-8").read())
root = p.root

tabs = []

# Header tab: standfirst
header = [h for h in root.find_all(lambda n: n.tag == "header") if h.find_all(lambda x: x.tag == "h1")][0]
# The summary starts at the large paragraph under the masthead (text-xl); older issues have
# only that one. From issue 14 a short list of the other stories may follow it.
blocks = header.find_all(lambda n: n.tag in ("p", "li"))
start = next((i for i, n in enumerate(blocks) if n.tag == "p" and "text-xl" in (n.attrs.get("class") or "")),
             max(i for i, n in enumerate(blocks) if n.tag == "p"))
summary = []
for n in blocks[start:]:
    if n.tag == "li":
        summary.append(para("BULLET", runs_of(n)))
    else:
        summary.append(para("NORMAL", runs_of(n)))
# From issue 14 the contents box carries a topic and one line per story; show those lines too.
# Older issues' contents boxes list headlines only (no text after the link) and are skipped.
nav = [n for n in root.find_all(lambda n: n.tag == "nav" and n.attrs.get("aria-label") == "In this issue")]
toc = []
for li in (nav[0].find_all(lambda x: x.tag == "li") if nav else []):
    runs = [r for r in runs_of(li) if not re.fullmatch(r"\s*\d\d\s*", r["text"])]
    if len(runs) > 1:
        toc.append(para("BULLET", runs))
if toc:
    summary += [plain("NORMAL", "In this issue (the contents box):")] + toc
# Issue 14 round 8 on: the lead links to its story, and an "Also in this issue" block under it
# lists the other stories, each a topic link and a line in its own <p>.
also = [n for n in root.find_all(lambda n: n.tag == "nav" and n.attrs.get("aria-label") == "Also in this issue")]
items = []
for li in (also[0].find_all(lambda x: x.tag == "li") if also else []):
    topic = next((k for k in li.kids if isinstance(k, Node) and k.tag == "a"), None)
    line = next((k for k in li.kids if isinstance(k, Node) and k.tag == "p"), None)
    if topic is None or line is None:
        continue
    items.append(para("BULLET", [{"text": topic.text().strip() + ": ", "bold": True}] + runs_of(line)))
if items:
    summary += [plain("NORMAL", "Also in this issue (the list under the summary):")] + items
tabs.append({"title": "Top summary", "paras": [
    plain("HEADING_1", "Top summary"),
    plain("NOTE", "The summary under the masthead, shown first on the page."),
] + summary})

# Story tabs. Titles come from argv[3] (JSON, section id -> tab title) or default to the
# section's position and id. Any <section> with a data-dek is a story.
titles = json.loads(sys.argv[3]) if len(sys.argv) > 3 else {}
stories = [n for n in root.find_all(lambda n: n.tag == "section" and n.attrs.get("data-dek") is not None)]


def label_row(n):
    """A From line, or a Sources / Read more row: label span, then the rest."""
    spans = [k for k in n.kids if isinstance(k, Node) and k.tag == "span"]
    return re.sub(r"\s+", " ", spans[0].text()).strip() if spans else ""


def link_row(n, label):
    rs = [r for r in clean(runs_of(n)) if r.get("url")]
    joined = [{"text": f"{label}: ", "bold": True}]
    for i, r in enumerate(rs):
        if i:
            joined.append({"text": " · "})
        joined.append(r)
    return {"style": "NORMAL", "runs": joined}


def has_ancestor(n, tag, stop):
    c = n.parent
    while c is not None and c is not stop:
        if c.tag == tag:
            return True
        c = c.parent
    return False


def span_join(n, sep):
    """Text of an element whose visible pieces are separate spans (labels, table cells)."""
    parts = [re.sub(r"\s+", " ", k.text() if isinstance(k, Node) else k).strip() for k in n.kids]
    return sep.join(x for x in parts if x)


def figure_block(fig, out):
    cap = fig.find_all(lambda x: x.tag == "figcaption")
    if cap and "text-ink-faint" in cap[0].attrs.get("class", "") and "font-semibold" not in cap[0].attrs.get("class", ""):
        # a note under the figure, not its title: handled after the body, with its links
        tail, cap = cap[0], []
    else:
        tail = None
    if cap:
        sub = [k for k in cap[0].kids if isinstance(k, Node) and k.tag == "span"]
        main = "".join(k for k in cap[0].kids if isinstance(k, str)).strip()
        out.append(plain("HEADING_3", "Figure: " + re.sub(r"\s+", " ", main or cap[0].text()).strip()))
        for sp in sub:
            out.append({"style": "NORMAL", "runs": [{"text": "Figure subtitle: ", "bold": True},
                        {"text": re.sub(r"\s+", " ", sp.text()).strip()}]})
    # a figure can hold more than one table (issue 13's parts and costs tables): take each
    for table in fig.find_all(lambda x: x.tag == "table"):
        out.append(plain("NOTE", "Table (edit any cell you like):"))
        for tr in table.find_all(lambda x: x.tag == "tr"):
            cells = [span_join(c, " ") for c in tr.find_all(lambda x: x.tag in ("th", "td"))]
            out.append(plain("NORMAL", " | ".join(cells)))
    for i, li in enumerate(fig.find_all(lambda x: x.tag == "li"), 1):
        if li.parent is not None and li.parent.tag == "ul":
            # a card of labeled points, not steps: keep each item whole, bold label and all
            r = para("BULLET", runs_of(li))
            if r["runs"]:
                out.append(r)
            continue
        ps = li.find_all(lambda x: x.tag == "p")
        if not ps:
            # a step list whose items are bare spans (marker, then what and when)
            shown = [sp for sp in li.kids if isinstance(sp, Node) and "aria-hidden" not in sp.attrs]
            words = " · ".join(span_join(sp, " · ") for sp in shown)
            out.append(plain("NORMAL", f"Step {i}. {words}"))
            continue
        head = [re.sub(r"\s+", " ", sp.text()).strip() for sp in ps[0].find_all(lambda x: x.tag == "span")] if ps else []
        what, when = (head + ["", ""])[:2]
        out.append({"style": "NORMAL", "runs": [{"text": f"Step {i}. {what} ({when}): ", "bold": True}]
                    + clean(runs_of(ps[-1]))})
    for n in fig.find_all(lambda x: x.tag in ("p", "dl")):
        if has_ancestor(n, "li", fig) or has_ancestor(n, "figcaption", fig):
            continue
        if n.tag == "dl":
            # a card's labeled rows: label, then text
            for dt in n.find_all(lambda x: x.tag == "dt"):
                dd = [k for k in dt.parent.kids if isinstance(k, Node) and k.tag == "dd"]
                out.append({"style": "BULLET", "runs": [{"text": re.sub(r"\s+", " ", dt.text()).strip() + ": ", "bold": True}]
                            + (clean(runs_of(dd[0])) if dd else [])})
            continue
        kids = [k for k in n.kids if not (isinstance(k, str) and not k.strip())]
        if kids and all(isinstance(k, Node) and k.tag == "span" for k in kids):
            out.append(plain("NORMAL", span_join(n, " · ")))
            continue
        r = para("NORMAL", runs_of(n))
        if r["runs"]:
            out.append(r)
    if tail is not None:
        r = para("NORMAL", runs_of(tail))
        if r["runs"]:
            out.append(r)


def walk(node, out):
    for k in node.kids:
        if not isinstance(k, Node) or k.tag in ("script", "style", "svg", "h2", "nav"):
            continue
        cls = k.attrs.get("class", "")
        if k.tag == "a" and k.attrs.get("data-placement") == "hear-button":
            spans = [re.sub(r"\s+", " ", s.text()).strip() for s in k.find_all(lambda x: x.tag == "span")]
            out.append({"style": "NORMAL", "runs": [{"text": "Hear button at the top: ", "bold": True},
                        {"text": f"▶ {spans[2]} ({spans[3]})", "url": unescape(k.attrs['href'])}]})
        elif k.tag == "figure":
            figure_block(k, out)
        elif k.tag == "details":
            summ = k.find_all(lambda x: x.tag == "summary")
            out.append({"style": "NORMAL", "runs": [{"text": "Collapsed panel, label: ", "bold": True}]
                        + (clean(runs_of(summ[0])) if summ else [])})
            for n in k.find_all(lambda x: x.tag == "p"):
                out.append(para("NORMAL", runs_of(n)))
        elif k.tag == "aside":
            # A side note set in smaller type beside the story; its text sits directly in the aside.
            r = para("NORMAL", runs_of(k))
            if r["runs"]:
                r["runs"] = [{"text": "Side note, in smaller type: ", "italic": True}] + r["runs"]
                out.append(r)
        elif k.tag in ("ul", "ol"):
            for li in k.find_all(lambda x: x.tag == "li"):
                out.append(para("BULLET", runs_of(li)))
        elif k.tag == "p":
            lab = label_row(k) if "flex-wrap" in cls else ""
            if lab == "From":
                spans = [x for x in k.kids if isinstance(x, Node) and x.tag == "span"]
                out.append({"style": "NORMAL", "runs": [{"text": "From line: ", "bold": True}]
                            + clean(runs_of(spans[1]))})
            elif lab in ("Sources", "Read more", "Go deeper"):
                out.append(link_row(k, lab))
            elif "text-accent-deep" in cls and "font-semibold" in cls:
                out.append(para("HEADING_3", runs_of(k)))
            else:
                r = para("NORMAL", runs_of(k))
                if r["runs"]:
                    out.append(r)
        elif k.tag == "span" and "uppercase" in cls and not out:
            continue  # eyebrow, handled above
        else:
            walk(k, out)


for i, sec in enumerate(stories, 1):
    sid = sec.attrs["id"]
    out = []
    eyebrow = sec.find_all(lambda n: n.tag == "span")[0].text()
    h2 = sec.find_all(lambda n: n.tag == "h2")[0]
    out.append(plain("NOTE", re.sub(r"\s+", " ", eyebrow).strip()))
    out.append(para("HEADING_1", runs_of(h2)))
    out.append(plain("HEADING_3", "Summary for email and feeds (not shown on the page)"))
    out.append(plain("NORMAL", sec.attrs.get("data-dek", ""), italic=True))
    out.append(plain("HEADING_3", "Story"))
    body = []
    walk(sec, body)
    # the eyebrow span is a direct child; drop a leading uppercase-only line if it slipped in
    out += body
    tabs.append({"title": titles.get(sid, f"{i:02d} {sid}"), "paras": out})

# Also box
box = [d for d in root.find_all(lambda n: n.tag == "div" and "border-y" in n.attrs.get("class", ""))][0]
also = [plain("HEADING_1", "Also at the Council")]
for n in box.find_all(lambda n: n.tag == "p"):
    also.append(para("NORMAL", runs_of(n)))

# Coming up
ahead = root.find_all(lambda n: n.tag == "section" and n.attrs.get("id") == "ahead")[0]
ah2 = ahead.find_all(lambda n: n.tag == "h2")
also.append(plain("HEADING_1", re.sub(r"\s+", " ", ah2[0].text()).strip() if ah2 else "Coming up"))
for li in ahead.find_all(lambda n: n.tag == "li"):
    spans = li.find_all(lambda x: x.tag == "span")
    date = spans[0].text().strip()
    what = spans[2].text().strip()
    # the detail keeps its links (a page cite, Patch, a calendar), as story paragraphs do
    detail = clean(runs_of(spans[3]))
    also.append({"style": "BULLET", "runs": [{"text": f"{date}: {what}. ", "bold": True}] + detail})
srcp = [n for n in ahead.find_all(lambda n: n.tag == "p")][-1]
rs = [r for r in clean(runs_of(srcp)) if r.get("url")]
joined = [{"text": "Notices: ", "bold": True}]
for i, r in enumerate(rs):
    if i:
        joined.append({"text": " · "})
    joined.append(r)
also.append({"style": "NORMAL", "runs": joined})
tabs.append({"title": "Also and Coming up", "paras": also})

json.dump(tabs, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False, indent=1)
for t in tabs:
    words = sum(len("".join(r["text"] for r in p["runs"]).split()) for p in t["paras"])
    print(t["title"], len(t["paras"]), "paras", words, "words")
