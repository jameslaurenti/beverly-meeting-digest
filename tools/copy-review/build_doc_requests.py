"""Turn one tab of extract_issue_copy.py output into a Google Docs batchUpdate for an empty tab.

usage: python -I build_doc_requests.py <tabs.json> <tab title> <tabId> <revisionId> <out.json>

Writes {"requests": [...], "writeControl": {"requiredRevisionId": ...}} for update_doc. The tab
must be new and empty (one empty paragraph), so every position is computed from the text: one
insertText at index 1, then paragraph styles, bullets, run styles (bold, italic, links) and
spacing last. Positions are UTF-16 code units, as the Docs API counts them.

Styles: HEADING_1/2/3 use the named heading styles; NORMAL and BULLET are Normal text (bullets
get a disc list); NOTE is Normal text in grey italics, for guidance that never goes on the page.
"""
import json
import sys


def u16(s):
    return len(s.encode("utf-16-le")) // 2


def build(paras, tab_id, revision):
    texts = ["".join(r["text"] for r in p["runs"]) for p in paras]
    full = "\n".join(texts)
    reqs = [{"insertText": {"location": {"index": 1, "tabId": tab_id}, "text": full}}]

    spans, pos = [], 1
    for t in texts:
        spans.append((pos, pos + u16(t)))
        pos += u16(t) + 1

    def rng(a, b):
        return {"startIndex": a, "endIndex": b, "tabId": tab_id}

    # a new tab's paragraphs are already Normal text, so only headings need a style
    for p, (a, b) in zip(paras, spans):
        if p["style"] in ("HEADING_1", "HEADING_2", "HEADING_3"):
            reqs.append({"updateParagraphStyle": {"range": rng(a, b + 1),
                         "paragraphStyle": {"namedStyleType": p["style"]}, "fields": "namedStyleType"}})

    # one bullet request per run of consecutive BULLET paragraphs
    i = 0
    while i < len(paras):
        if paras[i]["style"] == "BULLET":
            j = i
            while j + 1 < len(paras) and paras[j + 1]["style"] == "BULLET":
                j += 1
            reqs.append({"createParagraphBullets": {"range": rng(spans[i][0], spans[j][1]),
                                                    "bulletPreset": "BULLET_DISC_CIRCLE_SQUARE"}})
            i = j + 1
        else:
            i += 1

    grey = {"color": {"rgbColor": {"red": 0.4, "green": 0.4, "blue": 0.4}}}
    for p, (a, b) in zip(paras, spans):
        if p["style"] == "NOTE" and b > a:
            reqs.append({"updateTextStyle": {"range": rng(a, b),
                         "textStyle": {"italic": True, "foregroundColor": grey},
                         "fields": "italic,foregroundColor"}})
            continue
        x = a
        for r in p["runs"]:
            n = u16(r["text"])
            if n:
                style, fields = {}, []
                if r.get("bold"):
                    style["bold"] = True
                    fields.append("bold")
                if r.get("italic"):
                    style["italic"] = True
                    fields.append("italic")
                if r.get("url"):
                    style["link"] = {"url": r["url"]}
                    fields.append("link")
                if fields:
                    reqs.append({"updateTextStyle": {"range": rng(x, x + n), "textStyle": style,
                                                     "fields": ",".join(fields)}})
            x += n

    # spacing last, in one request per run of non-heading paragraphs (headings keep their own)
    k = 0
    while k < len(paras):
        if paras[k]["style"].startswith("HEADING"):
            k += 1
            continue
        j = k
        while j + 1 < len(paras) and not paras[j + 1]["style"].startswith("HEADING"):
            j += 1
        reqs.append({"updateParagraphStyle": {"range": rng(spans[k][0], spans[j][1] + 1),
                     "paragraphStyle": {"spaceBelow": {"magnitude": 8, "unit": "PT"}},
                     "fields": "spaceBelow"}})
        k = j + 1
    return {"requests": reqs, "writeControl": {"requiredRevisionId": revision}}


if __name__ == "__main__":
    tabs = json.load(open(sys.argv[1], encoding="utf-8"))
    tab = next(t for t in tabs if t["title"] == sys.argv[2])
    out = build(tab["paras"], sys.argv[3], sys.argv[4])
    json.dump(out, open(sys.argv[5], "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(sys.argv[2], len(out["requests"]), "requests,", sum(u16("".join(r["text"] for r in p["runs"])) + 1 for p in tab["paras"]), "units")
