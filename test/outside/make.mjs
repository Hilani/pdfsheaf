/** Changes real PDFs in every way the API knows and saves the results for check.py. `node make.mjs OUT COUNT FOLDER...` */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { PDF } from "../../dist/node.js";

const [out, count, ...folders] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.isFile() && /\.pdf$/i.test(e.name) ? [join(dir, e.name)] : []));
// Ordered by the digest of the name: always the same files, from every folder.
const all = folders.flatMap((folder) => walk(folder).map((f) => [createHash("sha256").update(relative(folder, f)).digest("hex"), f]))
  .filter(([, f]) => statSync(f).size < 5_000_000).sort().slice(0, Number(count));
const logo = await PDF.create();
logo.addBlankPage({ width: 100, height: 40 });
logo.label("LOGO", { size: 30, position: "center", color: "#c00" });

const list = [];
const skipped = {};
const save = (name, doc, what) => {
  const data = doc.save(what.save ?? {});
  writeFileSync(join(out, name), data);
  list.push({ name, ...what, save: undefined });
};
for (const [id, source] of all) {
  const bytes = readFileSync(source);
  const base = id.slice(0, 12);
  const open = () => PDF.open(bytes);
  try {
    const doc = await open();
    const pages = doc.pageCount;
    if (pages === 0) continue;
    const same = { source, pages: Array.from({ length: pages }, (_, i) => i) };
    save(`${base}-plain.pdf`, doc, { ...same, kind: "plain", save: { compact: false } });
    save(`${base}-compact.pdf`, doc, { ...same, kind: "compact" });
    save(`${base}-dedupe.pdf`, doc, { ...same, kind: "dedupe", save: { dedupe: true } });
    const picked = [pages - 1, 0].slice(0, pages);
    save(`${base}-extract.pdf`, doc.extract(picked), { source, pages: picked, kind: "extract" });
    const locked = await open();
    locked.encrypt({ userPassword: "sesam öppna", ownerPassword: "x" });
    save(`${base}-encrypt.pdf`, locked, { ...same, kind: "encrypt", password: "sesam öppna" });
    const clean = await open();
    clean.clean();
    save(`${base}-clean.pdf`, clean, { ...same, kind: "clean" });
    const turned = await open();
    turned.rotate(90);
    save(`${base}-rotate.pdf`, turned, { ...same, kind: "rotate", turn: 90 });
    const merged = await PDF.merge([logo, bytes, logo]);
    save(`${base}-merge.pdf`, merged, { source, pages: [null, ...same.pages, null], kind: "merge" });
    const marked = await open();
    marked.label("Checked {}", { position: "bottom-left", margin: 10, size: 9 });
    marked.stamp(logo, { position: "top-right", margin: 5, scale: 0.5, opacity: 0.6 });
    save(`${base}-mark.pdf`, marked, { ...same, kind: "mark" });
    const flat = await open();
    flat.flatten();
    save(`${base}-flatten.pdf`, flat, { ...same, kind: "flatten" });
  } catch (e) {
    if (!e.code || e.code === "engine") throw e;
    skipped[e.code] = (skipped[e.code] ?? 0) + 1;
  }
}
writeFileSync(join(out, "list.json"), JSON.stringify(list));
console.log(`${list.length} files from ${all.length} PDFs, skipped ${JSON.stringify(skipped)}`);
