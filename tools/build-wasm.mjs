/**
 * Builds the engine from its Blood source into wasm/pdfsheaf.wasm.
 *
 *     node tools/build-wasm.mjs            build and replace the file in the repository
 *     node tools/build-wasm.mjs --check    build and fail when the result differs from it
 *
 * Needs Blood 0.0.22 on the path or in ~/.blood/bin, and clang and wasm-ld 18. You need neither to
 * work on the TypeScript part: the built file is in the repository.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { harden } from "./harden-wasm.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const TARGET = join(ROOT, "wasm", "pdfsheaf.wasm");
const BLOOD_VERSION = "0.0.22";
const CLANG_MAJOR = "18";

const stop = (message) => {
  console.error(message);
  process.exit(1);
};

const local = join(homedir(), ".blood", "bin", "blood");
const blood = existsSync(local) ? local : "blood";
const version = spawnSync(blood, ["--version"], { encoding: "utf8" }).stdout?.match(/\d+\.\d+\.\d+/)?.[0];
if (version !== BLOOD_VERSION) stop(`Blood ${BLOOD_VERSION} is needed, found ${version ?? "none"}. See CONTRIBUTING.md.`);
const clang = spawnSync(process.env.BLOOD_CC ?? "clang", ["--version"], { encoding: "utf8" }).stdout?.match(/version (\d+)/)?.[1];
if (clang !== CLANG_MAJOR) console.warn(`clang ${clang ?? "?"} is not ${CLANG_MAJOR}: the file will work, but it will not match byte for byte.`);

mkdirSync(join(ROOT, "build"), { recursive: true });
// What Blood keeps from the last build changes a few constants in the next one. A build from nothing always gives the same file.
rmSync(join(ROOT, "engine", ".blood"), { recursive: true, force: true });
// The checker that the tests of the engine use. Its commit and its digest are in engine/package.lock. Blood wants it before it builds anything.
execFileSync(blood, ["pkg", "fetch"], { cwd: join(ROOT, "engine"), stdio: ["ignore", "ignore", "inherit"] });
const raw = join(ROOT, "build", "engine.wasm");
execFileSync(blood, ["build", "bpypdf.cabi", "--target", "wasm32-unknown-unknown", "--emit", "cdylib", "--opt", "z", "-o", raw], {
  cwd: join(ROOT, "engine"),
  stdio: ["ignore", "ignore", "inherit"],
});
const { bytes, loops, replaced } = harden(readFileSync(raw));

const digest = (b) => createHash("sha256").update(b).digest("hex");
if (process.argv.includes("--check")) {
  const kept = readFileSync(TARGET);
  if (digest(kept) !== digest(bytes)) stop(`wasm/pdfsheaf.wasm is not what the source gives:\n  kept  ${digest(kept)}\n  built ${digest(bytes)}`);
  console.log(`wasm/pdfsheaf.wasm matches the source: ${digest(bytes)}`);
} else {
  mkdirSync(join(ROOT, "wasm"), { recursive: true });
  writeFileSync(TARGET, bytes);
  console.log(`wasm/pdfsheaf.wasm: ${bytes.length} bytes, ${loops} loops counted, ${replaced.grow} memory request checked`);
  console.log(digest(bytes));
}
