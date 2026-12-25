/** Makes one file of all PDFs in a folder: node bundle.mjs FOLDER OUT.pdf */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { PDF } from "pdfsheaf";

const [folder, out] = process.argv.slice(2);
const names = (await readdir(folder)).filter((name) => /\.pdf$/i.test(name)).sort(new Intl.Collator(undefined, { numeric: true }).compare);

const all = await PDF.create();
for (const name of names) {
  // Bytes go straight into the target. That is faster than opening each file on its own first.
  all.append(await readFile(join(folder, name)), { title: basename(name, ".pdf") });
}
all.label((page, i) => `${i + 1} / ${all.pageCount}`, { position: "bottom-right", size: 9, margin: 24 });
all.setMetadata({ title: `${names.length} documents` });
await writeFile(out, all.save({ dedupe: true }));
console.log(`${names.length} files, ${all.pageCount} pages`);
