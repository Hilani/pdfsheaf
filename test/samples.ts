/** Small PDFs made in code, so every test shows what it reads. They run in Node.js, browsers and Workers alike. */

const latin1 = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0) & 255);

/** A file with a correct cross-reference table. Object 1 must be the catalog. */
export function pdf(objects: readonly string[], trailer = ""): Uint8Array {
  let out = "%PDF-1.7\n%\xe2\xe3\xcf\xd3\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const start = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of offsets) out += `${String(at).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R${trailer}>>\nstartxref\n${start}\n%%EOF\n`;
  return latin1(out);
}

export const stream = (data: string, dict = ""): string => `<<${dict}/Length ${data.length}>>\nstream\n${data}\nendstream`;

/** Pages with one line of text each: `Page one`, `Page two`, ... plus `extra` in the catalog. */
export function pages(texts: readonly string[], catalog = "", extra: readonly string[] = [], page = ""): Uint8Array {
  const kids = texts.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  return pdf([
    `<</Type/Catalog/Pages 2 0 R${catalog}>>`,
    `<</Type/Pages/Kids[${kids}]/Count ${texts.length}/MediaBox[0 0 612 792]>>`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>",
    ...texts.flatMap((text, i) => [
      `<</Type/Page/Parent 2 0 R/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + i * 2} 0 R${page}>>`,
      stream(`BT /F1 24 Tf 72 700 Td (${text.replace(/[()\\]/g, "\\$&")}) Tj ET`),
    ]),
    ...extra,
  ]);
}

export const hello = (): Uint8Array => pages(["Hello world", "Second page", "Third page"]);

/** Fields of every kind on one page. Objects 6 and up belong to the form. */
export function form(): Uint8Array {
  const box = (y: number): string => `/Subtype/Widget/Rect[72 ${y} 300 ${y + 20}]/P 4 0 R/F 4`;
  const look = (on: string): string => `/AP<</N<</${on} 15 0 R/Off 16 0 R>>>>`;
  return pages(["A form"], "/AcroForm<</Fields[6 0 R 7 0 R 8 0 R 11 0 R 12 0 R 13 0 R 17 0 R]/DA(/Helv 0 Tf 0 g)/DR<</Font<</Helv 3 0 R>>>>>>", [
    `<</FT/Tx/T(name)/TU(Your full name)/DA(/Helv 12 Tf 0 g)${box(600)}>>`,
    `<</FT/Btn/T(agree)/V/Off/AS/Off${look("Yes")}${box(570)}>>`,
    "<</FT/Btn/Ff 49152/T(size)/V/Off/Kids[9 0 R 10 0 R]>>",
    `<</Parent 8 0 R/AS/Off${look("S")}${box(540)}>>`,
    `<</Parent 8 0 R/AS/Off${look("L")}${box(510)}>>`,
    `<</FT/Ch/Ff 131072/T(country)/Opt[[(se)(Sweden)][(sy)(Syria)]]/V(se)${box(480)}>>`,
    `<</FT/Ch/Ff 2097152/T(langs)/Opt[(ar)(sv)(en)]${box(450)}>>`,
    "<</T(address)/Kids[14 0 R]>>",
    `<</Parent 13 0 R/FT/Tx/Ff 3/T(city)/V(Uppsala)${box(420)}>>`,
    stream("0 0 1 rg 2 2 16 16 re f", "/Type/XObject/Subtype/Form/BBox[0 0 20 20]"),
    stream("", "/Type/XObject/Subtype/Form/BBox[0 0 20 20]"),
    `<</FT/Btn/Ff 65536/T(send)${box(390)}>>`,
  ], "/Annots[6 0 R 7 0 R 9 0 R 10 0 R 11 0 R 12 0 R 14 0 R 17 0 R]");
}

/** Nearly everything a PDF should not be able to do. */
export function hostile(): Uint8Array {
  return pages(["Click me"], "/OpenAction 6 0 R/Names<</EmbeddedFiles<</Names[(x.exe)7 0 R]>>/JavaScript<</Names[(a)6 0 R]>>>>/AA<</WC 6 0 R>>", [
    "<</S/JavaScript/JS(app.alert\\(1\\))>>",
    "<</Type/Filespec/F(x.exe)/UF(x.exe)/EF<</F 8 0 R>>>>",
    stream("MZ-not-really", "/Type/EmbeddedFile"),
    "<</Type/Annot/Subtype/Link/Rect[72 600 200 620]/A<</S/Launch/F(cmd.exe)>>>>",
    "<</Type/Annot/Subtype/Link/Rect[72 570 200 590]/A<</S/URI/URI(https://example.com/)>>>>",
    "<</Type/Annot/Subtype/Link/Rect[72 540 200 560]/A<</S/URI/URI(file://server/share)>>>>",
  ], "/Annots[9 0 R 10 0 R 11 0 R]");
}

export function marked(): Uint8Array {
  return pages(["One", "Two", "Three"], "/Outlines 10 0 R/PageLabels<</Nums[0<</S/r>>2<</S/D/P(A-)/St 7>>]>>", [
    "<</Type/Outlines/First 11 0 R/Last 13 0 R/Count 3>>",
    "<</Title(First)/Parent 10 0 R/Next 13 0 R/First 12 0 R/Last 12 0 R/Count 1/Dest[4 0 R/Fit]/F 2>>",
    "<</Title<FEFF064506310628062D06270020D83DDE00>/Parent 11 0 R/Dest[6 0 R/XYZ 0 700 0]>>",
    "<</Title(Web)/Parent 10 0 R/Prev 11 0 R/A<</S/URI/URI(https://example.com/)>>>>",
  ]);
}

export const images = (): Uint8Array => pdf([
  "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 612 792]>>",
  "<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>/XObject<</Im0 6 0 R/Im1 7 0 R>>>>>>",
  stream("BT /F1 24 Tf 72 700 Td (Pictures) Tj ET q 99 0 0 99 72 500 cm /Im0 Do Q"), "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  stream("\xff\x00\x00\x00\xff\x00\x00\x00\xff\xff\xff\xff", "/Type/XObject/Subtype/Image/Width 2/Height 2/BitsPerComponent 8/ColorSpace/DeviceRGB"),
  stream("\xff\xd8\xff\xe0not-a-real-jpeg\xff\xd9", "/Type/XObject/Subtype/Image/Width 9/Height 8/BitsPerComponent 8/ColorSpace/DeviceRGB/Filter/DCTDecode"),
]);

/** Text of a page's words, for short comparisons. */
export const words = (page: { words(): { text: string }[] }): string => page.words().map((w) => w.text).join(" ");

export const includes = (bytes: Uint8Array, text: string): boolean => {
  const want = latin1(text);
  outer: for (let i = 0; i + want.length <= bytes.length; i++) {
    for (let k = 0; k < want.length; k++) if (bytes[i + k] !== want[k]) continue outer;
    return true;
  }
  return false;
};

/** The bytes of a document as saved, followed by what its packed streams hold. */
export const opened = async (doc: { save(options: { compact: boolean }): Uint8Array }): Promise<Uint8Array> => {
  const bytes = doc.save({ compact: false });
  const parts: Uint8Array[] = [bytes];
  const text = Array.from(bytes, (b) => String.fromCharCode(b)).join("");
  for (const m of text.matchAll(/\/Length (\d+)[^>]*>>\s*stream\n/g)) {
    const from = m.index + m[0].length;
    try {
      const packed = new Blob([bytes.slice(from, from + Number(m[1]))]).stream().pipeThrough(new DecompressionStream("deflate"));
      parts.push(new Uint8Array(await new Response(packed).arrayBuffer()));
    } catch { /* not packed */ }
  }
  return new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
};
