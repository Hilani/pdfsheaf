/**
 * Runs everything the API can do on one file. Only documented errors may come out. What is saved must open again, with the same pages,
 * text, bookmarks and attachments. When a call fails, the document must be as it was before, to the last byte.
 */
import { ArgumentError, LimitError, PDF, PdfError } from "../../dist/node.js";

export const LIMITS = { memory: 256 * 1024 * 1024, work: 3000, stream: 32 * 1024 * 1024 };

export async function use(bytes, options = {}) {
  const limits = options.limits ?? LIMITS;
  const errors = [];
  let doc;
  /** `mayRefuse`: the arguments come from the file, so they may be wrong. Everywhere else they are right, whatever the file is. */
  const attempt = (f, mayRefuse = false) => {
    try {
      return f();
    } catch (e) {
      if (!(e instanceof PdfError) || e.code === "engine" || e.code === "closed" || e.code === "load") throw e;
      if (e instanceof ArgumentError && !mayRefuse) throw e;
      errors.push(e instanceof LimitError ? `limit ${e.limit}` : e.code);
      return undefined;
    }
  };
  try {
    doc = await PDF.open(bytes, { limits });
  } catch (e) {
    if (!(e instanceof PdfError) || e.code === "engine") throw e;
    return [e instanceof LimitError ? `limit ${e.limit}` : e.code];
  }
  const more = { ...limits, memory: 2 * limits.memory, work: 2 * limits.work };
  const fresh = async (f, then = () => {}) => {
    const other = await PDF.open(bytes, { limits });
    try {
      const before = errors.length;
      attempt(() => f(other));
      const saved = attempt(() => other.save({ compact: before % 2 === 0 }));
      if (!saved) return;
      const back = await PDF.open(saved, { limits: more });
      if (errors.length === before) attempt(() => then(back));
      back.close();
    } finally {
      other.close();
    }
  };
  attempt(() => doc.info());
  attempt(() => doc.metadata());
  attempt(() => doc.xmp());
  attempt(() => doc.bookmarks());
  attempt(() => doc.audit());
  attempt(() => doc.fields());
  attempt(() => doc.attachments().slice(0, 5).map((a) => attempt(() => a.data())));
  attempt(() => doc.search("a", { limit: 20 }));
  const pages = attempt(() => doc.pages) ?? [];
  for (const page of pages.slice(0, 5)) {
    attempt(() => page.text({ layout: true }));
    attempt(() => page.text());
    attempt(() => page.words());
    attempt(() => page.label);
    attempt(() => [page.width, page.height, page.rotation, page.box("media")]);
    attempt(() => page.images().slice(0, 5).map((i) => attempt(() => i.file())));
  }
  const n = pages.length;
  const saved = attempt(() => doc.save());
  if (saved) {
    const back = await PDF.open(saved, { limits: more });
    const what = (d) => [d.pageCount, d.text(), JSON.stringify(d.bookmarks().map((b) => [b.title, b.page, b.url])), d.attachments().map((a) => a.name).join()];
    const before = attempt(() => what(doc));
    const after = before && attempt(() => what(back));
    if (after) before.forEach((x, i) => { if (x !== after[i]) throw new Error(`saving changed the ${["pages", "text", "bookmarks", "attachments"][i]}`); });
    back.close();
  }
  await fresh((d) => d.clean({ links: true, metadata: true }), (d) => {
    const left = d.audit().filter((f) => f.severity !== "info" || f.kind === "link");
    if (left.length > 0) throw new Error(`clean leaves ${left[0].kind}: ${left[0].detail}`);
  });
  if (n > 0) {
    await fresh((d) => {
      d.label("x", { rotate: 30, opacity: 0.5 });
      d.stamp(d, { sourcePage: 0, scale: 0.3, position: "top-right" });
      d.page(0).highlight({ x0: 1, y0: 2, x1: 30, y1: 40 });
      d.rotate(90, 0);
      d.flatten({ annotations: true });
    });
    await fresh((d) => {
      for (const f of d.fields().slice(0, 10)) {
        attempt(() => d.fill({ [f.name]: f.type === "checkbox" ? true : f.type === "text" ? "Ada ä" : (f.options[0]?.value ?? f.states[0] ?? "x") }), true);
      }
      d.flatten();
    });
    await fresh((d) => d.page(0).strip({ text: true, images: true }));
    await fresh((d) => {
      d.remove(0);
      if (n > 2) d.reorder([...d.pages.keys()].reverse());
    }, (d) => {
      if (d.pageCount !== n - 1) throw new Error(`${d.pageCount} pages are left of ${n}, without one`);
    });
    await fresh((d) => {
      d.setMetadata({ title: "T", author: null });
      d.addBookmark("B", { page: 0 });
      d.append(d, { pages: 0, title: "again" });
      d.removeBookmarks();
      d.attach("fuzz-0815.txt", "a");
      attempt(() => d.save({ dedupe: true }));
      d.encrypt({ userPassword: "" , ownerPassword: "o" });
    });
    takeBack(doc, attempt);
    const part = attempt(() => doc.extract([n - 1, 0].slice(0, n)));
    if (part) {
      const saved = attempt(() => part.save());
      if (saved) {
        const back = await PDF.open(saved);
        if (back.pageCount !== Math.min(n, 2)) throw new Error("extract loses pages");
        back.close();
      }
      part.close();
    }
  }
  doc.close();
  return errors;
}

const STOP = new Error("stop");

/** Changes everything from within a call that then fails. */
function takeBack(doc, attempt) {
  attempt(() => doc.save({ compact: false }));
  const before = attempt(() => doc.save({ compact: false }));
  if (!before) return;
  try {
    doc.label("x", {
      onProgress: () => {
        attempt(() => doc.clean({ links: true, metadata: true }));
        for (const f of attempt(() => doc.fields().slice(0, 5)) ?? []) {
          attempt(() => doc.fill({ [f.name]: f.type === "checkbox" ? true : f.type === "text" ? "Ada" : (f.options[0]?.value ?? "x") }), true);
        }
        attempt(() => doc.append(doc, { pages: 0, title: "x" }));
        attempt(() => doc.stamp(doc, { sourcePage: 0, scale: 0.3 }));
        attempt(() => doc.addBlankPage({ width: 100, height: 100 }, 0));
        attempt(() => doc.page(1).strip({ text: true, images: true }));
        attempt(() => doc.page(1).highlight({ x0: 1, y0: 2, x1: 30, y1: 40 }));
        attempt(() => doc.rotate(90));
        attempt(() => doc.remove(1));
        attempt(() => doc.flatten({ annotations: true }));
        attempt(() => doc.setMetadata({ title: "T", author: null }));
        attempt(() => doc.addBookmark("B", { page: 0 }));
        attempt(() => doc.removeBookmarks());
        attempt(() => doc.attach("fuzz-0816.txt", "a"));
        attempt(() => doc.save({ dedupe: true }));
        throw STOP;
      },
    });
  } catch (e) {
    if (e !== STOP) {
      attempt(() => { throw e; });
      return;
    }
  }
  const after = attempt(() => doc.save({ compact: false }));
  if (after && Buffer.compare(before, after) !== 0) throw new Error("a call that failed left something behind");
}
