/** How many units of `limits.work` real documents need. `node work.mjs FOLDER...` */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { LimitError, PDF } from "../../dist/node.js";

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.isFile() && /\.pdf$/i.test(e.name) ? [join(dir, e.name)] : []));
const files = process.argv.slice(2).flatMap(walk);
const STEPS = [100, 300, 1000, 2000, 5000, 20_000];
const calls = { open: () => {}, "text of all pages": (d) => d.text(), save: (d) => d.save() };
const count = Object.fromEntries(Object.keys(calls).map((name) => [name, STEPS.map(() => 0)]));
let documents = 0;

for (const file of files) {
  const bytes = readFileSync(file);
  try {
    (await PDF.open(bytes)).close();
  } catch {
    continue; // Encrypted, or not a PDF
  }
  documents++;
  for (const [name, call] of Object.entries(calls)) {
    for (const [i, work] of STEPS.entries()) {
      try {
        const doc = await PDF.open(bytes, { limits: { work } });
        try {
          call(doc);
        } finally {
          doc.close();
        }
        break;
      } catch (error) {
        if (!(error instanceof LimitError && error.limit === "work")) break;
        count[name][i]++;
        if (work >= 1000) console.log(`${name} needs more than ${work}: ${basename(file)}, ${statSync(file).size} bytes`);
      }
    }
  }
}
console.log(`${documents} documents`);
for (const [name, list] of Object.entries(count)) console.log(`${name}: ${STEPS.map((s, i) => `${list[i]} need more than ${s}`).join(", ")}`);
