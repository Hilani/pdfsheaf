/**
 * Changes real PDFs in every way the API knows and saves the results for check.py. `node make.mjs OUT COUNT FOLDER... [--only=plain,extract]`
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { PDF } from "../../dist/node.js";

const args = process.argv.slice(2);
const [out, count, ...folders] = args.filter((a) => !a.startsWith("--"));
const only = args.find((a) => a.startsWith("--only="))?.slice(7).split(",");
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
    const picked = [pages - 1, 0].slice(0, pages);
    const changed = async (change) => {
      const copy = await open();
      change(copy);
      return copy;
    };
    const kinds = {
      plain: () => [doc, { ...same, save: { compact: false } }],
      compact: () => [doc, same],
      dedupe: () => [doc, { ...same, save: { dedupe: true } }],
      extract: () => [doc.extract(picked), { source, pages: picked }],
      remove: async () => pages > 1 && [await changed((d) => d.remove(pages - 1)), { source, pages: same.pages.slice(0, -1) }],
      encrypt: async () => [await changed((d) => d.encrypt({ userPassword: "sesam öppna", ownerPassword: "x" })), { ...same, password: "sesam öppna" }],
      clean: async () => [await changed((d) => d.clean()), same],
      rotate: async () => [await changed((d) => d.rotate(90)), { ...same, turn: 90 }],
      merge: async () => [await PDF.merge([logo, bytes, logo]), { source, pages: [null, ...same.pages, null] }],
      mark: async () => [await changed((d) => {
        d.label("Checked {}", { position: "bottom-left", margin: 10, size: 9 });
        d.stamp(logo, { position: "top-right", margin: 5, scale: 0.5, opacity: 0.6 });
      }), same],
      flatten: async () => [await changed((d) => d.flatten()), same],
    };
    for (const [kind, make] of Object.entries(kinds)) {
      if (only && !only.includes(kind)) continue;
      const made = await make();
      if (made) save(`${base}-${kind}.pdf`, made[0], { ...made[1], kind });
    }
  } catch (e) {
    if (!e.code || e.code === "engine") throw e;
    skipped[e.code] = (skipped[e.code] ?? 0) + 1;
  }
}
writeFileSync(join(out, "list.json"), JSON.stringify(list));
console.log(`${list.length} files from ${all.length} PDFs, skipped ${JSON.stringify(skipped)}`);
