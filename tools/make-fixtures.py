"""Makes test/fixtures.ts: small files that qpdf encrypted in every way PDF knows. Needs qpdf and pypdf."""

import base64
import json
import pathlib
import subprocess
import tempfile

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
text = "/** Made by tools/make-fixtures.py with qpdf. */\n"
text += f"export const encrypted: Record<string, {{ method: string; user: string; owner: string; data: string }}> = {json.dumps(out, indent=2)};\n"
(ROOT / "test" / "fixtures.ts").write_text(text)
print(f"{len(out)} files")
