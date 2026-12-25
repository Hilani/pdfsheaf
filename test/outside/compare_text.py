"""Compares the text that texts.mjs wrote with what PDFium reads. `python compare_text.py OURS.jsonl [REPORT.json]`

Spaces and line breaks are left out: every reader puts them elsewhere. What counts is whether the same characters come out, page by
page. The order is compared too, as words in common.
"""

import collections
import concurrent.futures as cf
import json
import pathlib
import sys
import unicodedata

import pypdfium2 as pdfium
import pypdfium2.raw as raw


def clean(text: str) -> str:
    out = unicodedata.normalize("NFKC", text)
    # Characters without a shape or a meaning of their own: controls, private use, soft hyphens, replacement characters.
    return "".join(c for c in out if not c.isspace() and unicodedata.category(c)[0] != "C" and c not in "\ufffd\ufffe\u00ad")


def likeness(a, b) -> float:
    x, y = collections.Counter(a), collections.Counter(b)
    total = sum(x.values()) + sum(y.values())
    return 1.0 if total == 0 else 2 * sum((x & y).values()) / total


def compare(line: str):
    ours = json.loads(line)
    if not ours.get("pages"):
        return None
    try:
        doc = pdfium.PdfDocument(ours["path"])
    except Exception:
        return None
    pages = []
    for i, text in enumerate(ours["pages"]):
        if i >= len(doc) or text is None:
            continue
        try:
            page = doc[i]
            box = page.get_mediabox()
            # Unlike PDFium, we do not hide what is outside the page, so read all of it.
            tp = page.get_textpage()
            n = raw.FPDFText_CountChars(tp)
            theirs = "".join(chr(raw.FPDFText_GetUnicode(tp, k)) for k in range(n) if raw.FPDFText_IsGenerated(tp, k) != 1)
            theirs = theirs.encode("utf-16", "surrogatepass").decode("utf-16", "replace")
        except Exception:
            continue
        a, b = clean(text), clean(theirs)
        pages.append((len(a), len(b), likeness(a, b), likeness(clean_words(text), clean_words(theirs_text(tp)))))
    doc.close()
    return ours["path"], len(pages), pages


def clean_words(text: str) -> list[str]:
    return [w for w in (clean(p) for p in text.split()) if w]


def theirs_text(tp) -> str:
    return tp.get_text_range()


def main() -> None:
    lines = pathlib.Path(sys.argv[1]).read_text().rstrip("\n").split("\n")
    results = []
    with cf.ProcessPoolExecutor() as pool:
        for r in pool.map(compare, lines, chunksize=8):
            if r and r[1]:
                results.append(r)
    chars = sum(a + b for _, _, ps in results for a, b, _, _ in ps)
    same = sum((a + b) * s for _, _, ps in results for a, b, s, _ in ps)
    words = sum((a + b) * w for _, _, ps in results for a, b, _, w in ps)
    per_file = sorted((sum((a + b) * s for a, b, s, _ in ps) / max(sum(a + b for a, b, _, _ in ps), 1) if sum(a + b for a, b, _, _ in ps) else 1.0, path) for path, _, ps in results)
    report = {
        "files": len(results), "pages": sum(n for _, n, _ in results), "characters": chars // 2,
        "same_characters": round(same / max(chars, 1), 5), "same_words": round(words / max(chars, 1), 5),
        "files_above_99_percent": sum(1 for s, _ in per_file if s >= 0.99), "files_below_90_percent": sum(1 for s, _ in per_file if s < 0.9),
    }
    print(json.dumps(report, indent=1))
    for s, path in per_file[:45]:
        print(f"{s:.3f} {path[-95:]}")
    if len(sys.argv) > 2:
        pathlib.Path(sys.argv[2]).write_text(json.dumps(report, indent=1) + "\n")


if __name__ == "__main__":
    main()
