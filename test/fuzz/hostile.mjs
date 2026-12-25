/**
 * Files that are small and made to cost a lot: each aims at one loop of the engine. Every call must end within the limits.
 * `node test/fuzz/hostile.mjs` prints how long each took.
 */
import { deflateSync } from "node:zlib";
import { LimitError, PDF, PdfError } from "../../dist/node.js";

const latin1 = (s) => Buffer.from(s, "latin1");
const stream = (data, dict = "") => Buffer.concat([latin1(`<<${dict}/Length ${data.length}>>\nstream\n`), Buffer.from(data), latin1("\nendstream")]);
const packed = (data, dict = "") => stream(deflateSync(data, { level: 9 }), `${dict}/Filter/FlateDecode`);
function pdf(objects, trailer = "") {
  const parts = [latin1("%PDF-1.7\n")];
  let size = parts[0].length;
  const add = (b) => {
    const x = typeof b === "string" ? latin1(b) : b;
    parts.push(x);
    size += x.length;
  };
  const at = objects.map((o, i) => {
    const here = size;
    add(`${i + 1} 0 obj\n`);
    add(o);
    add("\nendobj\n");
    return here;
  });
  const start = size;
  add(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size ${objects.length + 1}/Root 1 0 R${trailer}>>\nstartxref\n${start}\n%%EOF\n`);
  return Buffer.concat(parts);
}
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const page = (content, resources = "", extra = "", more = []) => pdf([
  "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 612 792]>>",
  `<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<<${resources}>>${extra}>>`, content, ...more,
]);

const MANY = 300_000;
export const cases = {
  "a dictionary with 300,000 keys": () => pdf(["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[]/Count 0>>", `<<${range(MANY, (i) => `/k${i} 0`).join("")}>>`], "/Info 3 0 R"),
  "20 million operators": () => page(packed(Buffer.alloc(60_000_000, "q Q "))),
  "a huge resource dictionary, looked up for ever": () => page(packed(Buffer.alloc(30_000_000, "/zz Do ")), `/XObject<<${range(MANY, (i) => `/k${i} 9 0 R`).join("")}>>`),
  "the same for graphics states": () => page(packed(Buffer.alloc(30_000_000, "/zz gs ")), `/ExtGState<<${range(MANY, (i) => `/k${i} 9 0 R`).join("")}>>`),
  "the same for marked content": () => page(packed(Buffer.alloc(30_000_000, "/P /zz BDC ")), `/Properties<<${range(MANY, (i) => `/k${i} 9 0 R`).join("")}>>`),
  "forms that draw each other": () => page(stream("/F Do"), "/XObject<</F 5 0 R>>", "", range(22, (i) => stream("/F Do ".repeat(50), `/Type/XObject/Subtype/Form/BBox[0 0 9 9]/Resources<</XObject<</F ${6 + i} 0 R>>>>`))),
  "a broken stream in a content array, again and again": () => {
    const broken = deflateSync(Buffer.from(range(400_000, (i) => (i * 7919) % 256)), { level: 1 });
    broken.fill(255, broken.length - 5000);
    return pdf(["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 9 9]>>", `<</Type/Page/Parent 2 0 R/Contents[${"4 0 R ".repeat(200_000)}]>>`, stream(broken, "/Filter/FlateDecode")]);
  },
  "a broken form, drawn again and again": () => {
    const broken = deflateSync(Buffer.from(range(400_000, (i) => (i * 7919) % 256)), { level: 1 });
    broken.fill(255, broken.length - 5000);
    return page(packed(Buffer.alloc(3_000_000, "/F Do ")), "/XObject<</F 5 0 R>>", "", [stream(broken, "/Type/XObject/Subtype/Form/BBox[0 0 9 9]/Filter/FlateDecode")]);
  },
  "a font with a large map, read anew in each form": () => page(stream("/F Do ".repeat(200_000)), "/XObject<</F 5 0 R>>", "", [
    stream("/T 9 Tf (a) Tj", "/Type/XObject/Subtype/Form/BBox[0 0 9 9]/Resources<</Font<</T<</Type/Font/Subtype/Type1/BaseFont/X/ToUnicode 6 0 R>>>>>>"),
    packed(latin1(`1 beginbfrange ${"<00> <FF> <0041> ".repeat(100_000)} endbfrange`)),
  ]),
  "object streams with wrong numbers": () => {
    const n = 150_000;
    const head = range(n, (i) => `${10 + i} ${i * 2}`).join(" ");
    const body = `${head} ${"0 ".repeat(n)}`;
    const rows = Buffer.alloc(n * 7);
    range(n, (i) => { rows[i * 7] = 2; rows.writeUInt32BE(4, i * 7 + 1); rows.writeUInt16BE((n - 1 - i) & 65535, i * 7 + 5); });
    const parts = [latin1("%PDF-1.7\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\n")];
    const obj4 = Buffer.concat([latin1("4 0 obj "), packed(latin1(body), `/Type/ObjStm/N ${n}/First ${head.length + 1}`), latin1(" endobj\n")]);
    const at4 = parts[0].length;
    const at5 = at4 + obj4.length;
    const first = Buffer.alloc(6 * 7);
    [[0, 0, 0], [1, 9, 0], [1, parts[0].indexOf("2 0 obj"), 0], [0, 0, 0], [1, at4, 0], [1, at5, 0]].forEach(([k, a, b], i) => { first[i * 7] = k; first.writeUInt32BE(a, i * 7 + 1); first.writeUInt16BE(b, i * 7 + 5); });
    return Buffer.concat([...parts, obj4, latin1("5 0 obj "), packed(Buffer.concat([first, rows]), `/Type/XRef/Root 1 0 R/W[1 4 2]/Index[0 6 10 ${n}]/Size ${n + 10}`), latin1(` endobj\nstartxref\n${at5}\n%%EOF`)]);
  },
  "overlapping cross-reference sections": () => {
    const n = 3000;
    const filler = "0 ".repeat(1_000_000);
    let text = "%PDF-1.7\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\n";
    const starts = [];
    const size = "xref 0 0 trailer <</Root 1 0 R/Prev 0000000000/X[ ".length;
    for (let i = 0; i < n; i++) starts.push(text.length + i * size);
    text += starts.map((_, i) => `xref 0 0 trailer <</Root 1 0 R/Prev ${String(starts[i + 1] ?? 0).padStart(10, "0")}/X[ `).join("") + filler;
    return latin1(`${text}\nstartxref\n${starts[0]}\n%%EOF`);
  },
  "100,000 attachments that are the same few": () => pdf([
    `<</Type/Catalog/Pages 2 0 R/Names<</EmbeddedFiles<</Names[${range(100_000, (i) => `(${i})${4 + (i % 50_000)} 0 R`).join("")}]>>>>>>`, "<</Type/Pages/Kids[]/Count 0>>",
    stream("x", "/Type/EmbeddedFile"), ...range(50_000, (i) => `<</Type/Filespec/F(${i})/EF<</F ${50_004 + i} 0 R>>>>`), ...range(50_000, () => stream("", "/Type/EmbeddedFile")),
  ]),
  "fields that inherit a huge value": () => pdf([
    "<</Type/Catalog/Pages 2 0 R/AcroForm<</Fields[3 0 R]>>>>", "<</Type/Pages/Kids[]/Count 0>>",
    `<</T(a)/FT/Tx/V(${"x".repeat(2_000_000)})/Kids[${range(50_000, (i) => `${4 + i} 0 R`).join(" ")}]>>`, ...range(50_000, (i) => `<</T(${i})/Parent 3 0 R>>`),
  ]),
  "names that all hash alike, or try to": () => pdf([
    `<</Type/Catalog/Pages 2 0 R/Dests<<${range(200_000, (i) => `/${(i * 2654435761 >>> 0).toString(36)}[3 0 R/Fit]`).join("")}>>/Outlines<</First 4 0 R>>>>`, "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R>>", ...range(30_000, (i) => `<</Title(x)/Dest(${i.toString(36)})/Next ${5 + i} 0 R>>`),
  ]),
  "annotations that need flattening": () => page(stream(""), "", `/Annots[${range(40_000, (i) => `${7 + i} 0 R`).join(" ")}]`, [
    stream("", "/Type/XObject/Subtype/Form/BBox[0 0 9 9]"), "null", ...range(40_000, () => "<</Type/Annot/Subtype/Widget/FT/Tx/Rect[0 0 9 9]/AP<</N 5 0 R>>>>"),
  ]),
  "text drawn in one place": () => page(packed(latin1(`BT /F 10 Tf ${"1 0 0 1 9 9 Tm (ab) Tj ".repeat(400_000)}`)), "/Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>"),
  "a page of 2 million letters": () => page(packed(latin1(`BT /F 1 Tf (${"a".repeat(1_900_000)}) Tj`)), "/Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>"),
  "a decompression bomb of 250 MB": () => page(packed(Buffer.alloc(250_000_000))),
  "a bomb in a bomb": () => page(stream(deflateSync(deflateSync(Buffer.alloc(200_000_000))), "/Filter[/FlateDecode/FlateDecode]")),
  "a scan of a file full of headers": () => latin1(`%PDF-1.7\n${"1 0 obj ".repeat(1_000_000)}`),
  "a million unclosed strings": () => latin1(`%PDF-1.7\n${"1 0 obj (".repeat(700_000)}`),
  "an image that claims to be enormous": () => page(stream(""), "/XObject<</I 5 0 R>>", "", [packed(Buffer.alloc(100_000_000, 1), "/Type/XObject/Subtype/Image/Width 1000000/Height 1000000/BitsPerComponent 1/ColorSpace/DeviceCMYK")]),
  "a soft mask of another size": () => page(stream(""), "/XObject<</I 5 0 R>>", "", [
    packed(Buffer.alloc(30_000_000, 7), "/Type/XObject/Subtype/Image/Width 3000/Height 3000/BitsPerComponent 8/ColorSpace/DeviceRGB/SMask 6 0 R"),
    packed(Buffer.alloc(100_000_000, 9), "/Type/XObject/Subtype/Image/Width 10000/Height 10000/BitsPerComponent 8/ColorSpace/DeviceGray"),
  ]),
  "a cmap table with overlapping groups": () => {
    const groups = 200_000;
    const cmap = Buffer.alloc(12 + 16 + groups * 12);
    cmap.writeUInt16BE(1, 2); cmap.writeUInt16BE(3, 4); cmap.writeUInt16BE(10, 6); cmap.writeUInt32BE(12, 8); cmap.writeUInt16BE(12, 12); cmap.writeUInt32BE(groups, 24);
    range(groups, (i) => { cmap.writeUInt32BE(32, 28 + i * 12); cmap.writeUInt32BE(0x10ffff, 32 + i * 12); });
    const font = Buffer.concat([latin1("\0\x01\0\0\0\x01\0\0\0\0\0\0cmap\0\0\0\0\0\0\0\x1c\0\0\0\0"), cmap]);
    return page(stream("BT /F 9 Tf <0001> Tj"), "/Font<</F 5 0 R>>", "", [
      "<</Type/Font/Subtype/Type0/BaseFont/X/Encoding/Identity-H/DescendantFonts[<</Type/Font/Subtype/CIDFontType2/FontDescriptor<</FontFile2 6 0 R>>>>]>>", packed(font),
    ]);
  },
};

const calls = {
  text: (d) => d.text(), words: (d) => d.page(0).words(), layout: (d) => d.text({ layout: true }), search: (d) => d.search("aaaaaaaaab"), fields: (d) => d.fields(), metadata: (d) => d.metadata(),
  bookmarks: (d) => d.bookmarks(), attachments: (d) => d.attachments(), audit: (d) => d.audit(), images: (d) => d.page(0).images().map((i) => i.file()),
  clean: (d) => d.clean({ metadata: true }), flatten: (d) => d.flatten(), label: (d) => d.label("x"), strip: (d) => d.page(0).strip({ text: true }), save: (d) => d.save(), dedupe: (d) => d.save({ dedupe: true }),
  merge: (d) => d.append(d),
};

/** Runs all calls on all files and gives the time of the slowest in milliseconds, with every unexpected end. */
export async function run(limits, log = () => {}) {
  let slowest = [0, "", ""];
  const wrong = [];
  for (const [name, make] of Object.entries(cases)) {
    const bytes = make();
    const notes = [];
    for (const [call, f] of Object.entries({ open: undefined, ...calls })) {
      let doc;
      let end = "ok";
      let start = performance.now();
      try {
        doc = await PDF.open(bytes, { limits });
        if (f) {
          start = performance.now();
          if (doc.pageCount > 0 || !["words", "images", "strip"].includes(call)) f(doc);
        }
      } catch (e) {
        end = e instanceof LimitError ? `limit ${e.limit}` : e instanceof PdfError && e.code !== "engine" ? e.code : `WRONG ${e.name}: ${e.message}`;
        if (end.startsWith("WRONG")) wrong.push(`${name}, ${call}: ${end}`);
      }
      const ms = performance.now() - start;
      doc?.close();
      if (ms > slowest[0]) slowest = [ms, name, call];
      if (ms > 300 || end !== "ok") notes.push(`${call} ${Math.round(ms)} ms${end === "ok" ? "" : ` ${end}`}`);
      if (end !== "ok" && !doc) break;
    }
    log(`${name} (${(bytes.length / 1000).toFixed(0)} KB): ${notes.join(", ") || "fast"}`);
  }
  return { slowest, wrong };
}

if (import.meta.filename === process.argv[1]) {
  const { slowest, wrong } = await run({}, console.log);
  console.log(`slowest: ${Math.round(slowest[0])} ms, ${slowest[1]}, ${slowest[2]}`);
  for (const w of wrong) console.log(w);
  process.exitCode = wrong.length ? 1 : 0;
}
