/** Writes the text of every page of every PDF below some folders as JSON lines. `node texts.mjs OUT FOLDER...` */
import { createWriteStream, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { PDF } from "../../dist/node.js";

const [target, ...folders] = process.argv.slice(2);
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.isFile() && /\.pdf$/i.test(e.name) ? [join(dir, e.name)] : []));
const out = createWriteStream(target);
const count = {};
let slowest = [0, ""];
for (const path of folders.flatMap(walk).sort()) {
  if (statSync(path).size > 60_000_000) continue;
  const start = performance.now();
  const record = { path };
  try {
    const doc = await PDF.open(readFileSync(path));
    record.pages = doc.pages.slice(0, 40).map((p) => {
      try {
        return p.text();
      } catch (e) {
        record.error ??= `${e.name} ${e.limit ?? ""} ${e.message}`;
        return null;
      }
    });
    record.count = doc.pageCount;
    record.warnings = doc.info().warnings;
    doc.close();
  } catch (e) {
    record.error = `${e.name} ${e.limit ?? ""} ${e.message}`;
    if (e.code === undefined) record.unknown = String(e.stack);
  }
  record.ms = Math.round(performance.now() - start);
  if (record.ms > slowest[0]) slowest = [record.ms, path];
  const kind = record.error?.split(" ")[0] ?? "ok";
  count[kind] = (count[kind] ?? 0) + 1;
  out.write(`${JSON.stringify(record)}\n`);
}
out.end();
console.log(JSON.stringify(count), "slowest", slowest[0], "ms", slowest[1]);
