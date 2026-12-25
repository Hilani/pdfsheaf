/** Everything that touches a PDF happens here, off the main thread. The page asks by name and gets plain data back. */

import { type Corner, type FieldValue, PDF, PdfError, type Rect, init, safeName } from "pdfsheaf";

let doc: PDF | undefined;
let name = "document";

const open = (): PDF => {
  if (!doc) throw new Error("Open a PDF first.");
  return doc;
};
const replace = (next: PDF, as?: string): void => {
  doc?.close();
  doc = next;
  if (as) name = as;
};
const view = (index: number, rect: Rect) => open().page(index).toView(rect);

const operations = {
  async open(file: Blob, as: string, password?: string) {
    replace(await PDF.open(file, { limits: { memory: 512 * 1024 * 1024 }, ...(password ? { password } : {}) }), as.replace(/\.pdf$/i, "") || "document");
    return operations.overview();
  },

  /** A small document made by the library itself, so there is something to try without a file. */
  async sample() {
    const out = await PDF.create();
    const lines = [
      ["A sheaf of pages", "This document was made in your browser a moment ago.", "Search for the word sheaf and look at the yellow marks.", "Then turn, move or remove pages, add a label and save."],
      ["Second page", "A sheaf is a bundle: of grain, of arrows, or of papers.", "Every word here has a position, and the search uses it."],
      ["Third page", "Nothing you do here leaves this browser tab."],
    ];
    for (const [title = "", ...rest] of lines) {
      const page = out.addBlankPage({ width: 420, height: 595 });
      const at = page.index;
      out.label(title, { pages: at, font: "Times-Bold", size: 28, position: { x: 40, y: 490 } });
      rest.forEach((text, i) => out.label(text, { pages: at, font: "Times-Roman", size: 13, position: { x: 40, y: 450 - i * 22 } }));
      out.addBookmark(title, { page: at });
    }
    out.setMetadata({ title: "A sheaf of pages", creator: "pdfsheaf demo", created: new Date() });
    replace(out, "sample");
    return operations.overview();
  },

  async merge(files: { file: Blob; password?: string }[]) {
    const pdf = open();
    for (const { file, password } of files) pdf.append(new Uint8Array(await file.arrayBuffer()), password ? { password } : {});
    return operations.overview();
  },

  overview() {
    const pdf = open();
    return { name, info: pdf.info(), pages: pdf.pages.slice(0, 500).map((p) => ({ index: p.index, width: p.width, height: p.height })) };
  },

  words(index: number) {
    const page = open().page(index);
    // How the text runs on the displayed page, clockwise as SVG counts.
    const words = page.words().slice(0, 20_000).map((w) => ({ text: w.text, size: w.size, angle: page.rotation - w.angle, box: page.toView(w.rect) }));
    return { width: page.width, height: page.height, words };
  },

  search(query: string) {
    return open().search(query, { limit: 500 }).map((h) => ({ page: h.page, text: h.text, boxes: h.rects.map((r) => view(h.page, r)) }));
  },
  highlight(query: string) {
    const pdf = open();
    const hits = pdf.search(query, { limit: 500 });
    for (const hit of hits) pdf.page(hit.page).highlight(hit.rects);
    return hits.length;
  },

  text: (index: number, layout: boolean) => open().page(index).text({ layout }),
  details() {
    const pdf = open();
    return { info: pdf.info(), metadata: pdf.metadata(), bookmarks: pdf.bookmarks() };
  },
  setTitle: (title: string, author: string) => open().setMetadata({ title: title || null, author: author || null }),

  rotate: (index: number) => open().rotate(90, index),
  remove: (index: number) => open().remove(index),
  move: (from: number, to: number) => open().movePage(from, to),

  label(text: string, position: Corner, size: number, opacity: number, rotate: number, color: string) {
    const pdf = open();
    pdf.label((_, i) => text.replaceAll("{pages}", String(pdf.pageCount)).replaceAll("{page}", String(i + 1)), { position, size, opacity, rotate, color });
  },
  async stamp(file: Blob, position: Corner, scale: number, opacity: number) {
    open().stamp(new Uint8Array(await file.arrayBuffer()), { position, scale, opacity, margin: 24 });
  },

  fields: () => open().fields(),
  fill: (values: Record<string, FieldValue>, flatten: boolean) => open().fill(values, { flatten }),

  audit: () => open().audit().slice(0, 300),
  clean: (links: boolean, metadata: boolean) => open().clean({ links, metadata }),

  files() {
    const pdf = open();
    const images = pdf.pages.slice(0, 200).flatMap((page) => page.images().map((image, i) => ({ page: page.index, i, name: image.name, width: image.width, height: image.height })));
    return { images: images.slice(0, 300), attachments: pdf.attachments().map((a, i) => ({ i, name: safeName(a.name, "attachment"), size: a.size, description: a.description })) };
  },
  image(page: number, i: number) {
    const file = open().page(page).images()[i]?.file();
    if (!file) throw new Error("That picture is gone.");
    return { name: `${name}-${page + 1}-${i + 1}.${file.extension}`, type: file.type, data: file.data };
  },
  attachment(i: number) {
    const file = open().attachments()[i];
    if (!file) throw new Error("That file is gone.");
    return { name: safeName(file.name, "attachment"), type: "", data: file.data() };
  },

  save(password: string, allowPrint: boolean) {
    const pdf = open();
    if (password) {
      // Permissions need an owner password of their own. Nobody has to know this one.
      const owner = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
      pdf.encrypt({ userPassword: password, ownerPassword: owner, permissions: { print: allowPrint } });
    }
    const data = pdf.save({ dedupe: true });
    pdf.decrypt();
    return { name: `${name}-pdfsheaf.pdf`, type: "application/pdf", data };
  },
};

export type Operations = typeof operations;

const ready = init({ wasm: new URL("./pdfsheaf.wasm", self.location.href) });

self.onmessage = async ({ data }: MessageEvent<{ id: number; name: keyof Operations; args: unknown[] }>) => {
  const { id, name: operation, args } = data;
  try {
    await ready;
    if (!Object.hasOwn(operations, operation)) throw new Error("Unknown operation");
    const start = performance.now();
    const result = await (operations[operation] as (...args: unknown[]) => unknown)(...args);
    self.postMessage({ id, result, ms: performance.now() - start });
  } catch (error) {
    self.postMessage({ id, error: { message: (error as Error).message, code: error instanceof PdfError ? error.code : "" } });
  }
};
