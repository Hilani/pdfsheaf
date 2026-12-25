"""Makes test/fixtures.ts: small files that qpdf encrypted in every way PDF knows, and two tiny fonts. Needs qpdf and fontTools."""

import base64
import io
import json
import pathlib
import subprocess
import tempfile

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.pens.ttGlyphPen import TTGlyphPen

ROOT = pathlib.Path(__file__).resolve().parent.parent
PLAIN = b"""%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 612 792]>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/Resources<</Font<</F1 5 0 R>>>>/Contents 4 0 R>>endobj
4 0 obj<</Length 44>>stream
BT /F1 24 Tf 72 700 Td (Hello world) Tj ET  
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R/Size 6>>
"""
WAYS = {
    "RC4-40": ("RC4-40", ["40"], ["--allow-weak-crypto"]),
    "RC4-128": ("RC4-128", ["128", "--use-aes=n"], ["--allow-weak-crypto"]),
    "AES-128": ("AES-128", ["128", "--use-aes=y"], ["--allow-weak-crypto"]),
    "AES-256": ("AES-256", ["256"], []),
    "AES-256 revision 5": ("AES-256", ["256", "--force-R5"], ["--allow-weak-crypto"]),
}

out = {}
with tempfile.TemporaryDirectory() as folder:
    plain, made = pathlib.Path(folder, "a.pdf"), pathlib.Path(folder, "b.pdf")
    plain.write_bytes(PLAIN)
    for name, (method, how, before) in WAYS.items():
        subprocess.run(["qpdf", *before, "--static-id", "--encrypt", "user", "owner", *how, "--", plain, made], check=False, stderr=subprocess.DEVNULL)
        out[name] = {"method": method, "user": "user", "owner": "owner", "data": base64.b64encode(made.read_bytes()).decode()}
    # Old programs wrote passwords in Latin-1.
    way = ["--password-mode=hex-bytes", "--encrypt", "e5e4f6", "e9", "128", "--use-aes=y", "--"]
    subprocess.run(["qpdf", "--allow-weak-crypto", "--static-id", *way, plain, made], check=False, stderr=subprocess.DEVNULL)
    out["AES-128 with a Latin-1 password"] = {"method": "AES-128", "user": "åäö", "owner": "é", "data": base64.b64encode(made.read_bytes()).decode()}


def square(pen):
    for i, p in enumerate([(0, 0), (0, 500), (500, 500), (500, 0)]):
        (pen.lineTo if i else pen.moveTo)(p)
    pen.closePath()
    return pen


def cff() -> bytes:
    """A CFF font whose own encoding puts A, fi and alpha on the codes 1, 2 and 3."""
    order = [".notdef", "A", "fi", "alpha"]
    build = FontBuilder(1000, isTTF=False)
    build.setupGlyphOrder(order)
    build.setupCharacterMap({65: "A"})
    build.setupCFF("Tiny", {}, {g: square(T2CharStringPen(500, None)).getCharString() for g in order}, {})
    build.setupHorizontalMetrics({g: (500, 0) for g in order})
    build.setupHorizontalHeader()
    top = build.font["CFF "].cff.topDictIndex[0]
    top.Encoding = [order[i] if 0 < i < 4 else ".notdef" for i in range(256)]
    out = io.BytesIO()
    build.font["CFF "].cff.compile(out, build.font, isCFF2=False)
    return out.getvalue()


def truetype() -> bytes:
    """A TrueType font where the glyphs 1 to 3 are H, i and the Arabic letter seen."""
    order = [".notdef", "one", "two", "three"]
    build = FontBuilder(1000, isTTF=True)
    build.setupGlyphOrder(order)
    build.setupCharacterMap({72: "one", 105: "two", 0x633: "three"})
    build.setupGlyf({g: square(TTGlyphPen(None)).glyph() for g in order})
    build.setupHorizontalMetrics({g: (500, 0) for g in order})
    build.setupHorizontalHeader()
    build.setupPost(keepGlyphNames=False)
    out = io.BytesIO()
    build.save(out)
    return out.getvalue()


fonts = {"cff": base64.b64encode(cff()).decode(), "truetype": base64.b64encode(truetype()).decode()}
text = "/** Made by tools/make-fixtures.py with qpdf and fontTools. */\n"
text += f"export const encrypted: Record<string, {{ method: string; user: string; owner: string; data: string }}> = {json.dumps(out, indent=2, ensure_ascii=False)};\n"
text += f"export const fonts = {json.dumps(fonts, indent=2)};\n"
(ROOT / "test" / "fixtures.ts").write_text(text)
print(f"{len(out)} files")
