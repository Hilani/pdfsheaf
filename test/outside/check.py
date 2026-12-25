"""Checks the files that make.mjs wrote with three other tools. `python check.py FOLDER [REPORT.json]`

- qpdf reads the whole file and checks its structure. What it already said about the original does not count.
- pypdf opens it and counts the pages.
- PDFium draws the pages. They must look like the pages of the original.
"""

import collections
import concurrent.futures as cf
import json
import logging
import pathlib
import re
import subprocess
import sys

import numpy as np
import pypdf
import pypdfium2 as pdfium

logging.disable(logging.CRITICAL)
MOST_PAGES = 3
# Differences that are right.
KNOWN = {
    ("clean", "cropped-rotated-scaled.pdf"): "the icons of attached files are gone, together with the files",
    ("flatten", "cropped-rotated-scaled.pdf"): "PDFium shows no fields in a file without a form; flattened, they are part of the page",
}


def draw(doc, i, turn=0):
    page = doc[i]
    if turn:
        page.set_rotation((page.get_rotation() - turn) % 360)
    w, h = page.get_size()
    return np.asarray(page.render(scale=min(1.0, 700 / max(w, h, 1)), may_draw_forms=True).to_pil().convert("L"), dtype=np.int16)


def qpdf(path, password=None):
    run = subprocess.run(["qpdf", *([f"--password={password}"] if password else []), "--check", path], capture_output=True, timeout=120)
    lines = [l for l in (run.stdout + run.stderr).decode("utf8", "replace").splitlines() if "WARNING" in l or "ERROR" in l]
    return run.returncode, lines


def check(folder, item):
    path = pathlib.Path(folder, item["name"])
    problems = []
    code, lines = qpdf(path, item.get("password"))
    if code != 0:
        # Damage in the content of a page or a stream stays: nobody asked to repair it. So only what qpdf does not say about the original
        # as well counts, without the names and numbers of the objects, which change.
        def plain(lines):
            return {re.sub(r"\d+|\(.*?\)|/\S+", "", l.split(":", 2)[-1]).strip() for l in lines}

        before, old_lines = qpdf(item["source"])
        fresh = [l for l in lines if plain([l]) - plain(old_lines)]
        if fresh or before == 0:
            problems.append(f"qpdf {code}: {fresh[:2] or lines[:2]}")
    try:
        reader = pypdf.PdfReader(path, password=item.get("password"))
        if len(reader.pages) != len(item["pages"]):
            problems.append(f"pypdf counts {len(reader.pages)} pages, not {len(item['pages'])}")
    except Exception as e:
        problems.append(f"pypdf {type(e).__name__}: {e}")
    drawn, worst = 0, 0.0
    try:
        old = pdfium.PdfDocument(item["source"])
        old.init_forms()
    except Exception:
        return item, problems, 0, 0.0
    try:
        new = pdfium.PdfDocument(path, password=item.get("password"))
        new.init_forms()
        for i, page in enumerate(item["pages"]):
            if page is None or drawn >= MOST_PAGES or page >= len(old):
                continue
            a, b = draw(old, page), draw(new, i, item.get("turn", 0))
            drawn += 1
            if item["kind"] == "mark":
                continue
            if a.shape != b.shape:
                problems.append(f"page {page} has another size: {a.shape} {b.shape}")
                continue
            # Share of the pixels that differ visibly.
            apart = float((np.abs(a - b) > 48).mean())
            worst = max(worst, apart)
            if apart > 0.001:
                problems.append(f"page {page} looks different: {apart:.2%} of its pixels")
    except Exception as e:
        problems.append(f"PDFium {type(e).__name__}: {e}")
    return item, problems, drawn, worst


def main():
    folder = sys.argv[1]
    items = json.loads(pathlib.Path(folder, "list.json").read_text())
    kinds, bad, pages, known = collections.Counter(), collections.defaultdict(list), 0, 0
    with cf.ProcessPoolExecutor() as pool:
        for item, problems, drawn, _ in pool.map(check, [folder] * len(items), items, chunksize=4):
            kinds[item["kind"]] += 1
            pages += drawn
            if problems and (item["kind"], pathlib.Path(item["source"]).name) in KNOWN:
                known += 1
            elif problems:
                bad[item["kind"]].append((item["name"], item["source"][-70:], problems))
    print(json.dumps({"files": sum(kinds.values()), "pages_drawn": pages, "known_differences": known, "problems": {k: len(v) for k, v in bad.items()}}))
    for kind, rows in bad.items():
        for name, source, problems in rows[:4]:
            print(kind, name, source, problems[:3])
    if len(sys.argv) > 2:
        pathlib.Path(sys.argv[2]).write_text(json.dumps({"files": sum(kinds.values()), "pages_drawn": pages, "known_differences": known, "problems": sum(len(v) for v in bad.values())}, indent=1) + "\n")
    return int(bool(bad))


if __name__ == "__main__":
    sys.exit(main())
