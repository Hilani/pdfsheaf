/** One library, one task, in a process of its own. Prints milliseconds of the first run, the median of the others, and a check value. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const [library, task, folder, runs = "5"] = process.argv.slice(2);
const file = (path) => new Uint8Array(readFileSync(join(folder, path)));
const R = "r-doc-pdf/usr/share/R/doc/manual";
const INTRO = `${R}/R-intro.pdf`;
const BOOK = `${R}/fullrefman.pdf`;
const MANUALS = ["R-data", "R-admin", "R-exts", "R-FAQ", "R-intro", "R-ints", "R-lang"].map((n) => `${R}/${n}.pdf`);

const libraries = {
  pdfsheaf: async () => {
    const { PDF } = await import("../dist/node.js");
    return {
      async text(bytes) { using doc = await PDF.open(bytes); return doc.text().length; },
      async resave(bytes) { using doc = await PDF.open(bytes); doc.rotate(90); return doc.save().length; },
      async merge(list) { using doc = await PDF.merge(list); return doc.save().length; },
      async mark(bytes) { using doc = await PDF.open(bytes); doc.label((page, i) => `Page ${i + 1}`, { position: "bottom" }); return doc.save().length; },
    };
  },
  "pdf-lib": async () => pdfLib(await import("pdf-lib")),
  "@cantoo/pdf-lib": async () => pdfLib(await import("@cantoo/pdf-lib")),
  unpdf: async () => {
    const { extractText } = await import("unpdf");
    return { async text(bytes) { return (await extractText(bytes, { mergePages: true })).text.length; } };
  },
  mupdf: async () => {
    const mupdf = await import("mupdf");
    const open = (bytes) => mupdf.Document.openDocument(bytes, "application/pdf");
    const save = (doc) => doc.saveToBuffer("garbage,compress,objstms").asUint8Array().length;
    return {
      async text(bytes) {
        const doc = open(bytes);
        let n = 0;
        for (let i = 0; i < doc.countPages(); i++) {
          const page = doc.loadPage(i);
          const text = page.toStructuredText();
          n += text.asText().length;
          text.destroy();
          page.destroy();
        }
        doc.destroy();
        return n;
      },
      async resave(bytes) {
        const doc = open(bytes);
        for (let i = 0; i < doc.countPages(); i++) doc.findPage(i).put("Rotate", 90);
        const n = save(doc);
        doc.destroy();
        return n;
      },
      async merge(list) {
        const out = new mupdf.PDFDocument();
        for (const bytes of list) {
          const doc = open(bytes);
          const map = out.newGraftMap();
          for (let i = 0; i < doc.countPages(); i++) map.graftPage(-1, doc, i);
          doc.destroy();
        }
        const n = save(out);
        out.destroy();
        return n;
      },
    };
  },
  "@embedpdf/pdfium": async () => {
    const { init } = await import("@embedpdf/pdfium");
    const wasm = readFileSync(createRequire(import.meta.url).resolve("@embedpdf/pdfium/pdfium.wasm"));
    const pdfium = await init({ wasmBinary: wasm });
    pdfium.PDFiumExt_Init();
    const { malloc, free } = pdfium.pdfium.wasmExports;
    return {
      async text(bytes) {
        const at = malloc(bytes.length);
        pdfium.pdfium.HEAPU8.set(bytes, at);
        const doc = pdfium.FPDF_LoadMemDocument(at, bytes.length, "");
        let n = 0;
        for (let i = 0; i < pdfium.FPDF_GetPageCount(doc); i++) {
          const page = pdfium.FPDF_LoadPage(doc, i);
          const text = pdfium.FPDFText_LoadPage(page);
          const size = pdfium.FPDFText_CountChars(text);
          const room = malloc((size + 1) * 2);
          pdfium.FPDFText_GetText(text, 0, size, room);
          n += pdfium.pdfium.UTF16ToString(room).length;
          free(room);
          pdfium.FPDFText_ClosePage(text);
          pdfium.FPDF_ClosePage(page);
        }
        pdfium.FPDF_CloseDocument(doc);
        free(at);
        return n;
      },
    };
  },
};

function pdfLib({ PDFDocument, StandardFonts, degrees }) {
  return {
    async resave(bytes) {
      const doc = await PDFDocument.load(bytes);
      for (const page of doc.getPages()) page.setRotation(degrees(90));
      return (await doc.save()).length;
    },
    async merge(list) {
      const out = await PDFDocument.create();
      for (const bytes of list) {
        const doc = await PDFDocument.load(bytes);
        for (const page of await out.copyPages(doc, doc.getPageIndices())) out.addPage(page);
      }
      return (await out.save()).length;
    },
    async mark(bytes) {
      const doc = await PDFDocument.load(bytes);
      const font = await doc.embedFont(StandardFonts.Helvetica);
      doc.getPages().forEach((page, i) => page.drawText(`Page ${i + 1}`, { x: page.getWidth() / 2 - 20, y: 36, size: 12, font }));
      return (await doc.save()).length;
    },
  };
}

const tasks = {
  "text-intro": ["text", () => file(INTRO)],
  "text-book": ["text", () => file(BOOK)],
  "resave-intro": ["resave", () => file(INTRO)],
  "resave-book": ["resave", () => file(BOOK)],
  merge: ["merge", () => MANUALS.map(file)],
  "mark-book": ["mark", () => file(BOOK)],
};

const [name, input] = tasks[task];
const api = await libraries[library]();
if (!api[name]) {
  console.log("null");
} else {
  const times = [];
  let result;
  for (let i = 0; i <= Number(runs); i++) {
    const data = input(); // Read anew: some libraries take the bytes over.
    const start = performance.now();
    result = await api[name](data);
    times.push(performance.now() - start);
  }
  const [first, ...rest] = times;
  rest.sort((a, b) => a - b);
  console.log(JSON.stringify({ first, median: rest[Math.floor(rest.length / 2)] ?? first, result }));
}
// Some libraries keep the process alive.
process.exit(0);
