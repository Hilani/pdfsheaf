/**
 * Damages PDFs at random and runs everything on them. `node test/fuzz/fuzz.mjs SECONDS SEED FOLDER...`
 *
 * Ends with 1 when a file brings out something other than a documented error, takes too long, or makes a document that does not open.
 * Such files are kept in build/fuzz.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { use } from "./use.mjs";

const [seconds = "60", seedText = "1", ...folders] = process.argv.slice(2);
const SLOW_MS = 15_000;
let state = Number(seedText) >>> 0 || 1;
/** xorshift32: the same seed gives the same files. */
const random = (n) => {
  state ^= state << 13;
  state >>>= 0;
  state ^= state >>> 17;
  state ^= state << 5;
  state >>>= 0;
  return state % n;
};
const pick = (list) => list[random(list.length)];
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.isFile() && /\.pdf$/i.test(e.name) ? [join(dir, e.name)] : []));
const seeds = folders.flatMap(walk).filter((f) => statSync(f).size < 80_000).sort();
const TOKENS = [
  "<<", ">>", "[", "]", "(", ")", "<", "/", "%", "endobj", "endstream", "stream", "obj", "R", "0 R", "null", "true", "xref", "trailer", "startxref", "/Kids", "/Parent",
  "/Length", "/Filter", "/FlateDecode", "/LZWDecode", "/ASCII85Decode", "/RunLengthDecode", "/Crypt", "/Predictor", "/Type", "/Page", "/Pages", "/Annots", "/Contents",
  "/Resources", "/XObject", "/Font", "/ToUnicode", "/Encoding", "/Differences", "/W", "/Widths", "/FontFile3", "/FontFile2", "/CIDToGIDMap", "/OCProperties", "/AcroForm",
  "/Fields", "/Names", "/Dests", "/Outlines", "/First", "/Next", "/Prev", "/ObjStm", "/XRef", "/Index", "/Size", "/Root", "/Encrypt", "/AP", "/N", "/V", "/Opt",
  "BT", "ET", "Tj", "TJ", "Tf", "Do", "BI", "ID", "EI", "q", "Q", "cm", "beginbfrange", "endbfrange", "begincmap",
];
const NUMBERS = ["0", "1", "-1", "2", "255", "256", "65535", "65536", "2147483647", "2147483648", "4294967295", "9223372036854775807", "99999999999999999999", "0.0000001", "-0", "1e9"];

function damage(input) {
  let data = Buffer.from(input);
  const times = pick([1, 1, 1, 2, 3, 5, 10, 40]);
  for (let k = 0; k < times && data.length > 0; k++) {
    const i = random(data.length);
    const cut = (from, to, middle) => (data = Buffer.concat([data.subarray(0, from), middle, data.subarray(to)]));
    switch (random(9)) {
      case 0: data[i] = random(256); break;
      case 1: data[i] ^= 1 << random(8); break;
      case 2: cut(i, i + random(8), Buffer.from(pick(TOKENS))); break;
      case 3: cut(i, i + 1 + random(80), Buffer.alloc(0)); break;
      case 4: { const j = random(data.length); cut(i, i, data.subarray(j, j + 1 + random(200))); break; }
      case 5: case 6: {
        const m = /\d+/.exec(data.toString("latin1", i, i + 400));
        if (m) cut(i + m.index, i + m.index + m[0].length, Buffer.from(random(3) ? String(random(60)) : pick(NUMBERS)));
        break;
      }
      case 7: { const m = /\/[A-Za-z]+/.exec(data.toString("latin1", i, i + 400)); if (m) cut(i + m.index, i + m.index + m[0].length, Buffer.from(pick(TOKENS))); break; }
      default: if (random(6) === 0) data = data.subarray(0, i); else { const at = random(data.length); const other = readFileSync(pick(seeds)); const j = random(other.length); cut(at, at, other.subarray(j, j + random(400))); }
    }
  }
  return data;
}

const folder = join(import.meta.dirname, "..", "..", "build", "fuzz");
const counts = new Map();
let files = 0;
let bad = 0;
let slowest = 0;
const report = () => console.log(JSON.stringify({ seed: seedText, files, bad, slowest: Math.round(slowest), rss: Math.round(process.memoryUsage().rss / 1048576), ...Object.fromEntries([...counts].sort((a, b) => b[1] - a[1]).slice(0, 14)) }));
const end = Date.now() + Number(seconds) * 1000;
let next = Date.now() + 300_000;
while (Date.now() < end) {
  const data = damage(readFileSync(pick(seeds)));
  const start = performance.now();
  let problem;
  try {
    const errors = await use(data);
    for (const e of errors.length ? new Set(errors) : ["fine"]) counts.set(e, (counts.get(e) ?? 0) + 1);
  } catch (e) {
    problem = `${e.name}: ${e.message}`.slice(0, 300);
  }
  const ms = performance.now() - start;
  slowest = Math.max(slowest, ms);
  if (ms > SLOW_MS) problem ??= `slow: ${Math.round(ms)} ms`;
  files++;
  if (problem) {
    bad++;
    mkdirSync(folder, { recursive: true });
    const name = createHash("sha256").update(data).digest("hex").slice(0, 12);
    writeFileSync(join(folder, `${name}.pdf`), data);
    console.log(`BAD ${name}.pdf ${problem}`);
  }
  if (Date.now() > next) {
    report();
    next += 300_000;
  }
}
report();
process.exitCode = bad ? 1 : 0;
