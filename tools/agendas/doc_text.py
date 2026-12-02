"""Text of one agenda or packet file, page by page. Local only: no network, no API.

usage: python -I tools/agendas/doc_text.py <file.pdf|file.docx> <out.json>

For a PDF, each page keeps its own text layer when it has one, and pages without one are
OCR'd with Tesseract at 300 dpi, the same settings as tools/profiles/ocr_minutes.py (grey
render, --psm 6). Packets mix the two: a typed agenda followed by scanned letters. OCR runs in
a few Tesseract processes at once, one thread each, which is about three times faster than one
process on this machine. A page that reads below 60% confidence gets Tesseract's orientation
check and, if it is sideways or upside down, is OCR'd again turned the right way ("rotated").

A .docx (the school district posts some agendas that way) is read from its XML, one "page".

Writes JSON: {"pages": [{"n": 1, "method": "text"|"ocr"|"docx", "conf": 93.1|null,
"text": "...", "rotated": 270 (only when turned)}], "tesseract": "5.4.0", "seconds": 12.3}. Prints one summary line.
"""
import json, os, re, subprocess, sys, tempfile, time, zipfile
from concurrent.futures import ThreadPoolExecutor

TESS = os.environ.get("TESSERACT", r"C:\Program Files\Tesseract-OCR\tesseract.exe")
DPI = 300
WORKERS = max(1, min(4, (os.cpu_count() or 2) - 1))
MIN_LAYER = 40  # letters a page needs before its text layer counts; scans carry stray stamps
RETRY_BELOW = 60  # pages OCR'd below this mean confidence get an orientation check


def tesseract_version():
    try:
        out = subprocess.run([TESS, "--version"], capture_output=True, text=True).stdout
        m = re.search(r"tesseract\s+v?([\d.]+)", out)
        return m.group(1) if m else "unknown"
    except OSError:
        return None


def ocr_png(png, base):
    env = dict(os.environ, OMP_THREAD_LIMIT="1")
    subprocess.run([TESS, png, base, "--psm", "6", "txt", "tsv"],
                   check=True, capture_output=True, env=env)
    with open(base + ".txt", encoding="utf-8") as f:
        text = f.read()
    confs = []
    with open(base + ".tsv", encoding="utf-8") as f:
        for line in f.read().splitlines()[1:]:
            cols = line.split("\t")
            if len(cols) == 12 and cols[11].strip() and float(cols[10]) >= 0:
                confs.append(float(cols[10]))
    return text, (round(sum(confs) / len(confs), 1) if confs else None)


def pdf_pages(path):
    import fitz  # PyMuPDF
    doc = fitz.open(path)
    pages, todo = [], []
    with tempfile.TemporaryDirectory() as tmp:
        for i, page in enumerate(doc):
            layer = page.get_text()
            if len(re.findall(r"[A-Za-z]", layer)) >= MIN_LAYER:
                pages.append({"n": i + 1, "method": "text", "conf": None, "text": layer})
                continue
            png = os.path.join(tmp, f"p{i}.png")
            page.get_pixmap(dpi=DPI, colorspace=fitz.csGRAY).save(png)
            pages.append({"n": i + 1, "method": "ocr", "conf": None, "text": ""})
            todo.append((i, png, os.path.join(tmp, f"p{i}")))
        with ThreadPoolExecutor(WORKERS) as pool:
            results = pool.map(lambda t: (t[0], ocr_png(t[1], t[2])), todo)
            for i, (text, conf) in results:
                pages[i]["text"], pages[i]["conf"] = text, conf

            # Sideways pages (landscape spreadsheets scanned upright) OCR as noise. Ask
            # Tesseract's orientation detection, render turned by its "Rotate" value, OCR
            # again, and keep whichever reading is more confident.
            low = [(i, png) for i, png, _ in todo if (pages[i]["conf"] or 0) < RETRY_BELOW]
            turns = dict(pool.map(lambda t: (t[0], osd_rotate(t[1])), low))
            again = []
            for i, rot in turns.items():
                if rot in (90, 180, 270):
                    png = os.path.join(tmp, f"p{i}r.png")
                    doc[i].get_pixmap(matrix=fitz.Matrix(DPI / 72, DPI / 72).prerotate(rot),
                                      colorspace=fitz.csGRAY).save(png)
                    again.append((i, rot, png, os.path.join(tmp, f"p{i}r")))
            for i, rot, (text, conf) in pool.map(lambda t: (t[0], t[1], ocr_png(t[2], t[3])), again):
                if (conf or 0) > (pages[i]["conf"] or 0):
                    pages[i].update(text=text, conf=conf, rotated=rot)
    return pages


def osd_rotate(png):
    """Degrees Tesseract says to turn the page by, or None (too little text to tell)."""
    env = dict(os.environ, OMP_THREAD_LIMIT="1")
    r = subprocess.run([TESS, png, "-", "--psm", "0"], capture_output=True, text=True, env=env)
    m = re.search(r"Rotate:\s*(\d+)", r.stdout)
    return int(m.group(1)) if m else None


def docx_pages(path):
    with zipfile.ZipFile(path) as z:
        xml = z.read("word/document.xml").decode("utf-8")
    paras = []
    for p in re.findall(r"<w:p[ >][\s\S]*?</w:p>", xml):
        p = re.sub(r"<w:tab/>", "\t", p)
        p = re.sub(r"<w:br/>", "\n", p)
        paras.append("".join(re.findall(r"<w:t(?: [^>]*)?>([^<]*)</w:t>", p)))
    text = "\n".join(paras)
    for a, b in (("&lt;", "<"), ("&gt;", ">"), ("&quot;", '"'), ("&apos;", "'"), ("&amp;", "&")):
        text = text.replace(a, b)
    return [{"n": 1, "method": "docx", "conf": None, "text": text}]


def main():
    src, out = sys.argv[1], sys.argv[2]
    t = time.time()
    with open(src, "rb") as f:
        head = f.read(4)
    if head == b"%PDF":
        pages = pdf_pages(src)
    elif head[:2] == b"PK":
        pages = docx_pages(src)
    else:
        sys.exit(f"not a PDF or .docx: {src}")
    ocr = [p for p in pages if p["method"] == "ocr"]
    result = {"pages": pages, "tesseract": tesseract_version() if ocr else None,
              "seconds": round(time.time() - t, 1)}
    with open(out, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False)
    print(f"pages={len(pages)} ocr={len(ocr)} sec={result['seconds']}")


if __name__ == "__main__":
    main()
