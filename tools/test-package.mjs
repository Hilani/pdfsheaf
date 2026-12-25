/**
 * Packs the package as npm would publish it, installs that file in empty projects and runs a program in each: Node.js with import and with
 * require, TypeScript, Vite, webpack, esbuild, a Cloudflare Worker, and Deno and Bun when they are there. Also runs the examples.
 *
 *     node tools/test-package.mjs [WORD]        only the projects with this word in their name
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";

const ROOT = resolve(import.meta.dirname, "..");
const WORK = join(ROOT, "build", "package");
const VERSIONS = { vite: "8.4.6", webpack: "5.114.4", "webpack-cli": "8.0.0", esbuild: "0.28.1", wrangler: "4.177.0", typescript: "6.0.3", "@types/node": "22.20.8" };
const wanted = process.argv[2] ?? "";
const onWindows = process.platform === "win32";

const run = (command, args, cwd, options = {}) => {
  const r = spawnSync(command, args, { cwd, encoding: "utf8", shell: onWindows, env: { ...process.env, NO_COLOR: "1", CI: "1", WRANGLER_SEND_METRICS: "false" }, ...options });
  if (r.status !== 0) throw new Error(`${command} ${args.join(" ")} ended with ${r.status}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
};
const check = (ok, message) => {
  if (!ok) throw new Error(message);
};

rmSync(WORK, { recursive: true, force: true });
mkdirSync(WORK, { recursive: true });
const [packed] = JSON.parse(run("npm", ["pack", "--json", "--pack-destination", WORK], ROOT));
const tarball = join(WORK, packed.filename);
console.log(`${packed.filename}: ${packed.files.length} files, ${packed.size} bytes packed, ${packed.unpackedSize} bytes unpacked`);
const names = packed.files.map((f) => f.path);
for (const name of ["LICENSE", "README.md", "THIRD_PARTY.md", "engine/LICENSE", "engine/THIRD_PARTY.md", "dist/pdfsheaf.wasm", "dist/cli.js"]) check(names.includes(name), `${name} is missing from the package`);
check(!names.some((n) => /test|bench|\.blood$|\.map$/.test(n)), "the package has files that nobody needs");

/** An empty project with the packed file in it. */
const project = (name, extra = [], files = {}, type = "module") => {
  const dir = join(WORK, name);
  mkdirSync(dir, { recursive: true });
  if (!existsSync(join(dir, "package.json"))) writeFileSync(join(dir, "package.json"), JSON.stringify({ name, private: true, type }));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  run("npm", ["install", "--no-audit", "--no-fund", tarball, ...extra.map((e) => `${e}@${VERSIONS[e]}`)], dir);
  return dir;
};

const SAMPLE = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 300 200]>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>endobj
4 0 obj<</Length 41>>stream
BT /F 18 Tf 20 100 Td (Hello world) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R/Size 6>>`;
/** Uses a bit of everything and gives a word that says it went well. */
const PROGRAM = `
async function program({ PDF, PasswordError }) {
  const bytes = new TextEncoder().encode(${JSON.stringify(SAMPLE)});
  const doc = await PDF.merge([bytes, bytes]);
  doc.label("Page two", { pages: 1, position: "top" });
  doc.encrypt({ userPassword: "å" });
  const saved = doc.save();
  try {
    await PDF.open(saved);
    return "opened without a password";
  } catch (error) {
    if (!(error instanceof PasswordError)) return String(error);
  }
  const back = await PDF.open(new Blob([saved]), { password: "å" });
  return back.pageCount === 2 && back.search("PAGE TWO").length === 1 && back.text() === "Hello world\\n\\nHello world\\nPage two" ? "fine" : JSON.stringify(back.text());
}
`;

/** Serves a folder, opens it in Chromium and waits for the title that the program sets. */
async function inBrowser(folder, { policy } = {}) {
  const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm" };
  const asked = [];
  const server = createServer((request, response) => {
    const path = new URL(request.url, "http://x").pathname;
    const file = join(folder, path === "/" ? "index.html" : path);
    asked.push(path);
    if (!existsSync(file)) return response.writeHead(404).end();
    response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream", ...(policy ? { "content-security-policy": policy } : {}) }).end(readFileSync(file));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const result = await visit(`http://127.0.0.1:${server.address().port}/`);
    return { ...result, asked };
  } finally {
    server.close();
  }
}
async function visit(url) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.goto(url);
    await page.waitForFunction(() => document.title !== "waiting", undefined, { timeout: 60_000 }).catch(() => {});
    return { title: await page.title(), errors };
  } finally {
    await browser.close();
  }
}
const PAGE = '<!doctype html><title>waiting</title><script type="module" src="./main.js"></script>';
const MAIN = `import * as api from "pdfsheaf";\n${PROGRAM}\nprogram(api).then((r) => { document.title = r; }, (e) => { document.title = String(e); });\n`;

/** Starts a server, waits until it answers, and stops it in the end. */
async function withServer(command, args, cwd, url, use) {
  const child = spawn(command, args, { cwd, env: { ...process.env, NO_COLOR: "1", CI: "1", WRANGLER_SEND_METRICS: "false" }, stdio: ["ignore", "pipe", "pipe"], detached: !onWindows, shell: onWindows });
  let log = "";
  child.stdout.on("data", (d) => { log += d; });
  child.stderr.on("data", (d) => { log += d; });
  try {
    for (let i = 0; ; i++) {
      const up = await fetch(url).then(() => true, () => false);
      if (up) break;
      if (i > 120 || child.exitCode !== null) throw new Error(`the server does not start:\n${log}`);
      await new Promise((r) => setTimeout(r, 500));
    }
    return await use();
  } catch (error) {
    error.message += `\n${log.slice(-2000)}`;
    throw error;
  } finally {
    if (onWindows) child.kill();
    else process.kill(-child.pid, "SIGKILL");
  }
}

const TYPES = `
import { PDF, type FormField, type SearchHit, LimitError, pageRange } from "pdfsheaf";
async function use(input: File | Uint8Array | Response): Promise<Uint8Array> {
  using doc: PDF = await PDF.open(input, { limits: { memory: 1 << 26 } });
  const hits: SearchHit[] = doc.search("x");
  const fields: FormField[] = doc.fields();
  doc.label((page, i) => \`\${page.rotation} \${i} \${hits.length} \${fields.length}\`, { pages: pageRange("1-2", doc.pageCount), position: { x: 1, y: 2 } });
  // @ts-expect-error There is no such option.
  doc.save({ compress: true });
  // @ts-expect-error Pages are numbers.
  doc.remove("1");
  return doc.save();
}
export const caught = (e: unknown): string | undefined => (e instanceof LimitError ? e.limit : undefined);
export default use;
`;

const projects = {
  "node with import": async () => {
    const dir = project("node-esm", [], { "main.mjs": `import * as api from "pdfsheaf";\n${PROGRAM}\nconsole.log(await program(api));` });
    check(run("node", ["main.mjs"], dir).trim() === "fine", "wrong result");
    // Copied by a bundler that leaves the WebAssembly file behind.
    run("npm", ["install", "--no-audit", "--no-fund", `esbuild@${VERSIONS.esbuild}`], dir);
    run("npx", ["esbuild", "main.mjs", "--bundle", "--platform=node", "--format=esm", "--outfile=lone/out.mjs", "--log-level=error"], dir);
    check(run("node", ["lone/out.mjs"], dir).trim() === "fine", "wrong result when bundled");
    writeFileSync(join(dir, "sample.pdf"), SAMPLE);
    check(run("npx", ["pdfsheaf", "text", "sample.pdf"], dir).trim() === "Hello world", "the command line tool gives another text");
  },
  "node with require": async () => {
    const dir = project("node-cjs", [], { "main.cjs": `const api = require("pdfsheaf");\n${PROGRAM}\nprogram(api).then(console.log);` }, "commonjs");
    check(run("node", ["main.cjs"], dir).trim() === "fine", "wrong result");
  },
  typescript: async () => {
    const options = (module, moduleResolution) => JSON.stringify({ compilerOptions: { strict: true, noEmit: true, target: "es2022", lib: ["es2023", "dom", "esnext.disposable"], module, moduleResolution, skipLibCheck: false, types: [], exactOptionalPropertyTypes: true } });
    const dir = project("types", ["typescript"], { "use.ts": TYPES, "use.cts": TYPES.replace("export default use;", "export { use };") });
    for (const [module, resolution] of [["nodenext", "nodenext"], ["esnext", "bundler"]]) {
      writeFileSync(join(dir, "tsconfig.json"), options(module, resolution).replace(/\}$/, `,"files":["use.ts"${module === "nodenext" ? ',"use.cts"' : ""}]}`));
      run("npx", ["tsc", "-p", "."], dir);
    }
  },
  vite: async () => {
    const dir = project("vite", ["vite"], { "index.html": PAGE, "main.js": MAIN });
    run("npx", ["vite", "build", "--logLevel", "error"], dir);
    const built = await inBrowser(join(dir, "dist"), { policy: "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'" });
    check(built.title === "fine", `built: ${built.title} ${built.errors}`);
    check(built.asked.some((p) => p.endsWith(".wasm")) && !built.asked.some((p) => p.includes("inline")), `it should load only the WebAssembly file: ${built.asked}`);
    await withServer("npx", ["vite", "--port", "5187", "--strictPort"], dir, "http://localhost:5187/", async () => {
      const dev = await visit("http://localhost:5187/");
      check(dev.title === "fine", `while developing: ${dev.title} ${dev.errors}`);
    });
  },
  webpack: async () => {
    const dir = project("webpack", ["webpack", "webpack-cli"], { "public/index.html": PAGE, "main.js": MAIN });
    run("npx", ["webpack", "--mode", "production", "--entry", "./main.js", "--output-path", join(dir, "public"), "--output-filename", "main.js"], dir);
    const built = await inBrowser(join(dir, "public"));
    check(built.title === "fine", `${built.title} ${built.errors}`);
    check(built.asked.some((p) => p.endsWith(".wasm")), `it should load the WebAssembly file: ${built.asked}`);
  },
  esbuild: async () => {
    // esbuild does not copy the WebAssembly file, so the copy in a JavaScript chunk has to do.
    const dir = project("esbuild", ["esbuild"], { "public/index.html": PAGE, "main.js": MAIN });
    run("npx", ["esbuild", "main.js", "--bundle", "--splitting", "--format=esm", "--outdir=public", "--log-level=error"], dir);
    const built = await inBrowser(join(dir, "public"));
    check(built.title === "fine", `${built.title} ${built.errors}`);
  },
  "plain page": async () => {
    const dir = project("plain", [], { "index.html": PAGE.replace("<script", '<script type="importmap">{"imports":{"pdfsheaf":"./node_modules/pdfsheaf/dist/browser.js"}}</script><script'), "main.js": MAIN });
    const seen = await inBrowser(dir);
    check(seen.title === "fine", `${seen.title} ${seen.errors}`);
  },
  "cloudflare worker": async () => {
    const dir = join(WORK, "worker");
    cpSync(join(ROOT, "examples", "cloudflare-worker"), dir, { recursive: true, filter: (from) => !/node_modules|\.wrangler/.test(from) });
    writeFileSync(join(dir, "src", "check.js"), `import * as api from "pdfsheaf";\n${PROGRAM}\nexport default { fetch: async () => new Response(await program(api)) };`);
    project("worker", ["wrangler"]);
    const listed = run("npx", ["wrangler", "deploy", "--dry-run", "--outdir", "out"], dir);
    console.log(`  ${/Total Upload: .*/.exec(listed)?.[0] ?? "no size given"}`);
    check(!readdirSync(join(dir, "out")).some((f) => f.includes("inline")), "the copy for browsers is in the Worker");
    await withServer("npx", ["wrangler", "dev", "--port", "8791", "--ip", "127.0.0.1"], dir, "http://127.0.0.1:8791/", async () => {
      const post = (path, body) => fetch(`http://127.0.0.1:8791${path}`, { method: "POST", body });
      const report = await (await post("/report", SAMPLE)).json();
      check(report.pages === 1 && report.findings.every((f) => f.severity === "info"), `report: ${JSON.stringify(report)}`);
      const clean = await post("/clean", SAMPLE.replace("/Type/Catalog", "/Type/Catalog/OpenAction<</S/JavaScript/JS(x)>>"));
      check(clean.headers.get("x-removed") === "1" && Buffer.from(await clean.arrayBuffer()).toString("latin1").startsWith("%PDF-"), `clean: ${clean.status}`);
      check((await post("/report", "nothing")).status === 422, "a file that is no PDF must be refused");
    });
    await withServer("npx", ["wrangler", "dev", "src/check.js", "--port", "8792", "--ip", "127.0.0.1"], dir, "http://127.0.0.1:8792/", async () => {
      check((await (await fetch("http://127.0.0.1:8792/")).text()) === "fine", "wrong result");
    });
  },
  "node examples": async () => {
    const dir = project("examples");
    cpSync(join(ROOT, "examples", "node"), dir, { recursive: true });
    mkdirSync(join(dir, "in"), { recursive: true });
    for (const name of ["2.pdf", "10.pdf", "1.pdf"]) writeFileSync(join(dir, "in", name), SAMPLE);
    check(run("node", ["bundle.mjs", "in", "out.pdf"], dir).trim() === "3 files, 3 pages", "bundle.mjs");
    const lines = run("node", ["chunks.mjs", "out.pdf"], dir).trim().split("\n").map((l) => JSON.parse(l));
    check(lines.length === 3 && lines[2].page === 3 && lines[2].text === "Hello world 3 / 3", `chunks.mjs: ${JSON.stringify(lines)}`);
  },
  "browser example": async () => {
    const dir = join(WORK, "browser");
    cpSync(join(ROOT, "examples", "browser"), dir, { recursive: true, filter: (from) => !/node_modules/.test(from) });
    project("browser", ["vite"]);
    run("npx", ["vite", "build", "--logLevel", "error"], dir);
    writeFileSync(join(dir, "sample.pdf"), SAMPLE);
    await withServer("npx", ["vite", "preview", "--port", "5188", "--strictPort"], dir, "http://localhost:5188/", async () => {
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage();
        await page.goto("http://localhost:5188/");
        await page.setInputFiles("#file", join(dir, "sample.pdf"));
        await page.fill("#query", "world");
        const [download] = await Promise.all([page.waitForEvent("download"), page.click("#go")]);
        check(download.suggestedFilename() === "marked.pdf", "no download");
        check((await page.textContent("#hits")) === "Page 1: world", await page.textContent("#hits"));
      } finally {
        await browser.close();
      }
    });
  },
  bun: async () => {
    const bun = [join(homedir(), ".bun", "bin", "bun"), "bun"].find((b) => spawnSync(b, ["--version"]).status === 0);
    if (!bun) return "there is no Bun here";
    const dir = project("bun", [], { "main.mjs": `import * as api from "pdfsheaf";\n${PROGRAM}\nconsole.log(await program(api));` });
    check(run(bun, ["main.mjs"], dir).trim() === "fine", "wrong result");
    return `version ${run(bun, ["--version"], dir).trim()}`;
  },
  deno: async () => {
    if (spawnSync("deno", ["--version"]).status !== 0) return "there is no Deno here";
    const dir = project("deno", [], { "main.mjs": `import * as api from "pdfsheaf";\n${PROGRAM}\nconsole.log(await program(api));` });
    check(run("deno", ["run", "--allow-read", "--node-modules-dir=manual", "main.mjs"], dir).trim() === "fine", "wrong result");
    return run("deno", ["--version"], dir).split("\n")[0];
  },
};

let failed = 0;
for (const [name, test] of Object.entries(projects)) {
  if (!name.includes(wanted)) continue;
  try {
    const note = await test();
    console.log(`${note?.startsWith("there is no") ? "–" : "✓"} ${name}${note ? `, ${note}` : ""}`);
  } catch (error) {
    failed++;
    console.log(`✗ ${name}: ${error.message.slice(0, 3000)}`);
  }
}
process.exitCode = failed ? 1 : 0;
