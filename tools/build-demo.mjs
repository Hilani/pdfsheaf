/** Builds the demo page into demo/dist. Run `npm run build` first. With --serve it stays and serves the page with its real headers. */

import { copyFileSync, cpSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { build } from "esbuild";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, "demo", "dist");

rmSync(OUT, { recursive: true, force: true });
cpSync(join(ROOT, "demo", "public"), OUT, { recursive: true });
copyFileSync(join(ROOT, "dist", "pdfsheaf.wasm"), join(OUT, "pdfsheaf.wasm"));
await build({
  entryPoints: [join(ROOT, "demo", "src", "app.ts"), join(ROOT, "demo", "src", "worker.ts")],
  outdir: OUT, bundle: true, minify: true, format: "esm", target: "es2022", legalComments: "none",
  alias: { pdfsheaf: join(ROOT, "dist", "browser.js") },
  // The page always finds the file, so it does not need the copy in the code.
  external: ["./inline.js"],
});

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".wasm": "application/wasm" };

/** Serves demo/dist with the headers of its `_headers` file, as Cloudflare does. */
export function serve(port = 0) {
  const headers = readFileSync(join(OUT, "_headers"), "utf8").split("\n").slice(1).filter(Boolean).map((l) => l.trim().split(/:\s(.*)/s).slice(0, 2));
  const files = new Map(["index.html", "app.js", "worker.js", "style.css", "icon.svg", "pdfsheaf.wasm"].map((f) => [`/${f}`, join(OUT, f)]));
  files.set("/", join(OUT, "index.html"));
  const server = createServer((request, response) => {
    const file = files.get(new URL(request.url ?? "/", "http://localhost").pathname);
    for (const [name, value] of headers) response.setHeader(name, value);
    if (!file || request.method !== "GET") return void response.writeHead(file ? 405 : 404).end();
    response.setHeader("Content-Type", TYPES[extname(file)] ?? "application/octet-stream");
    response.end(readFileSync(file));
  });
  return new Promise((done) => server.listen(port, "127.0.0.1", () => done({ server, port: server.address().port })));
}

if (process.argv.includes("--serve")) {
  const { port } = await serve(8080);
  console.log(`http://127.0.0.1:${port}`);
}
