/** Builds dist/ from src/ and wasm/pdfsheaf.wasm. `npm run build`. */

import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

const ROOT = resolve(import.meta.dirname, "..");
const DIST = join(ROOT, "dist");
const { version } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

rmSync(DIST, { recursive: true, force: true });
mkdirSync(join(DIST, "cjs"), { recursive: true });

const wasm = readFileSync(join(ROOT, "wasm", "pdfsheaf.wasm"));
writeFileSync(join(DIST, "pdfsheaf.wasm"), wasm);
writeFileSync(join(DIST, "inline.js"), `/* pdfsheaf.wasm: gzip, then Base64. */\nexport default "${gzipSync(wasm, { level: 9 }).toString("base64")}";\n`);

const banner = { js: `/*! pdfsheaf ${version} | BSD-3-Clause | contains bpypdf and Blood, see THIRD_PARTY.md */` };
const common = { bundle: true, target: "es2022", charset: "utf8", legalComments: "none", banner, logLevel: "warning" };
/** Files that stay files next to the code. */
const external = ["./pdfsheaf.wasm", "./inline.js", "../inline.js", "./node.js"];
const entry = (name) => join(ROOT, "src", "entry", name);

await build({ ...common, entryPoints: { node: entry("node.ts") }, outdir: DIST, format: "esm", platform: "node", external });
await build({ ...common, entryPoints: { browser: entry("browser.ts"), workerd: entry("workerd.ts") }, outdir: DIST, format: "esm", platform: "neutral", external });
await build({
  ...common, entryPoints: { index: entry("node-cjs.ts") }, outdir: join(DIST, "cjs"), format: "cjs", platform: "node", external,
  plugins: [{ name: "inline-one-up", setup: (b) => b.onResolve({ filter: /^\.\/inline\.js$/ }, () => ({ path: "../inline.js", external: true })) }],
});
await build({ ...common, entryPoints: { cli: join(ROOT, "src", "cli.ts") }, outdir: DIST, format: "esm", platform: "node", external, define: { VERSION: JSON.stringify(version) } });
chmodSync(join(DIST, "cli.js"), 0o755);

// Types: once for `import` and once for `require`, which must lie in a CommonJS package.
execFileSync(process.execPath, [join(ROOT, "node_modules", "typescript", "bin", "tsc"), "-p", join(ROOT, "tsconfig.build.json")], { cwd: ROOT, stdio: "inherit" });
writeFileSync(join(DIST, "cjs", "package.json"), '{ "type": "commonjs" }\n');
// Only what index.d.ts leads to; the rest describes the inside.
const types = new Set(["index.d.ts"]);
for (const name of types) {
  const text = readFileSync(join(DIST, "types", name), "utf8");
  for (const [, next] of text.matchAll(/from "\.\/([\w-]+)\.js"/g)) types.add(`${next}.d.ts`);
}
for (const name of types) {
  copyFileSync(join(DIST, "types", name), join(DIST, "cjs", name));
  copyFileSync(join(DIST, "types", name), join(DIST, name));
}
rmSync(join(DIST, "types"), { recursive: true });

const size = (file) => {
  const bytes = readFileSync(join(DIST, file));
  return `${file} ${bytes.length} (${gzipSync(bytes, { level: 9 }).length} gzip)`;
};
console.log(["pdfsheaf.wasm", "node.js", "browser.js", "workerd.js", "cli.js"].map(size).join("\n"));
