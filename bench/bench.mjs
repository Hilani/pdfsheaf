/**
 * Compares pdfsheaf with other libraries and writes the tables in README.md and bench/RESULTS.md.
 *
 *     node test/outside/get-corpus.mjs     the files
 *     npm --prefix bench ci --ignore-scripts
 *     node bench/bench.mjs [CORPUS] [RUNS]
 *
 * Every measurement runs in a process of its own. The first run is not counted: it includes compiling. The number is the median of the rest.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, "..");
const corpus = resolve(process.argv[2] ?? join(ROOT, "test", "corpus"));
const runs = process.argv[3] ?? "7";
const version = (name) => JSON.parse(readFileSync(name === "pdfsheaf" ? join(ROOT, "package.json") : join(HERE, "node_modules", name, "package.json"), "utf8")).version;

const LIBRARIES = ["pdfsheaf", "pdf-lib", "@cantoo/pdf-lib", "unpdf", "mupdf", "@embedpdf/pdfium"];
const TASKS = {
  "text-intro": "Read the text of 113 pages",
  "text-book": "Read the text of 2,437 pages",
  merge: "Merge 7 files with 687 pages",
  "resave-book": "Turn 2,437 pages and save",
  "mark-book": "Number 2,437 pages and save",
};

/** What a web page has to load: the library with everything in it, minified, plus its WebAssembly file. */
async function size(name) {
  const entry = name === "pdfsheaf" ? join(ROOT, "dist", "browser.js") : name;
  const result = await build({
    stdin: { contents: `export * from ${JSON.stringify(entry)};`, resolveDir: HERE }, bundle: true, minify: true, write: false, format: "esm", platform: "browser",
    splitting: true, outdir: "out", metafile: true, legalComments: "none", logLevel: "silent",
    external: ["node:*", "module", "fs", "path", "url", "crypto", "@napi-rs/canvas", ...(name === "pdfsheaf" ? ["./inline.js"] : [])],
  });
  const parts = result.outputFiles.map((f) => f.contents);
  const wasm = {
    pdfsheaf: join(ROOT, "dist", "pdfsheaf.wasm"), mupdf: join(HERE, "node_modules", "mupdf", "dist", "mupdf-wasm.wasm"),
    "@embedpdf/pdfium": join(HERE, "node_modules", "@embedpdf", "pdfium", "dist", "pdfium.wasm"),
  }[name];
  if (wasm) parts.push(readFileSync(wasm));
  const sum = (f) => parts.reduce((n, p) => n + f(p), 0);
  return { raw: sum((p) => p.length), gzip: sum((p) => gzipSync(p, { level: 9 }).length) };
}

const results = { date: new Date().toISOString().slice(0, 10), node: process.version, cpu: cpus()[0]?.model ?? "unknown", libraries: {} };
for (const name of LIBRARIES) {
  const row = { version: version(name), size: await size(name), ms: {} };
  for (const task of Object.keys(TASKS)) {
    const child = spawnSync(process.execPath, [join(HERE, "run.mjs"), name, task, corpus, runs], { encoding: "utf8", timeout: 900_000, maxBuffer: 1e9 });
    const line = child.stdout.trim().split("\n").at(-1);
    let value;
    try {
      value = JSON.parse(line);
    } catch {
      value = { failed: (child.stderr || line).slice(0, 200) };
    }
    row.ms[task] = value;
    console.log(name, task, line?.slice(0, 200));
  }
  results.libraries[name] = row;
}
writeFileSync(join(HERE, "results.json"), `${JSON.stringify(results, null, 2)}\n`);

const kb = (n) => `${Math.round(n / 1000).toLocaleString("en-US")} KB`;
const time = (v) => (v === null ? "–" : v.failed ? "failed" : v.median < 1000 ? `${Math.round(v.median)} ms` : `${(v.median / 1000).toFixed(1)} s`);
const head = ["", ...LIBRARIES.map((n) => `${n} ${results.libraries[n].version}`)];
const rows = [
  ["Download, gzip", ...LIBRARIES.map((n) => kb(results.libraries[n].size.gzip))],
  ...Object.entries(TASKS).map(([task, label]) => [label, ...LIBRARIES.map((n) => time(results.libraries[n].ms[task]))]),
];
const table = [head, head.map((_, i) => (i ? "---:" : "---")), ...rows].map((r) => `| ${r.join(" | ")} |`).join("\n");
const note = `Median of ${runs} runs with Node.js ${results.node.slice(1)} on ${results.cpu}, ${results.date}. "–" was not measured: the library has no function for it, or only building blocks.`;
writeFileSync(join(HERE, "RESULTS.md"), `# Benchmark\n\n${table}\n\n${note}\n\nMade by [bench.mjs](bench.mjs); the code for each library is in [run.mjs](run.mjs).\n`);
const readme = join(ROOT, "README.md");
const text = readFileSync(readme, "utf8");
const marked = /(<!-- bench -->\n)[\s\S]*?(<!-- \/bench -->)/;
if (marked.test(text)) writeFileSync(readme, text.replace(marked, (_, a, b) => `${a}${table}\n\n${note}\n${b}`));
console.log(`\n${table}`);
