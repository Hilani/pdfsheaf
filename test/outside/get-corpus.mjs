/**
 * Fetches the real PDFs that the comparisons, the fuzzer and the benchmark use: about 3,200 files, 1.3 GB with everything around them.
 *
 *     node test/outside/get-corpus.mjs [FOLDER] [NAME...]        the default folder is test/corpus, which Git ignores
 *
 * With names, such as `sample-files r-doc-pdf`, it fetches only those.
 *
 * They come from four open source repositories, each at a fixed commit, and from the documentation packages of Ubuntu 24.04, each checked
 * against its SHA-256. None of them is part of pdfsheaf. Needs git and dpkg-deb.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const folder = resolve(process.argv[2] ?? join(import.meta.dirname, "..", "corpus"));
const only = process.argv.slice(3);
const { repositories, packages } = JSON.parse(readFileSync(join(import.meta.dirname, "corpus.json"), "utf8"));
mkdirSync(folder, { recursive: true });

/** Makes a folder under another name first, so that a stopped download is never taken for a finished one. */
const once = (name, make) => {
  if (only.length > 0 && !only.includes(name)) return;
  const to = join(folder, name);
  if (existsSync(to)) return;
  const draft = `${to}.part`;
  rmSync(draft, { recursive: true, force: true });
  mkdirSync(draft, { recursive: true });
  return Promise.resolve(make(draft)).then(() => {
    renameSync(draft, to);
    console.log(name);
  });
};

for (const { name, url, commit } of repositories) {
  await once(name, (to) => {
    const git = (...args) => execFileSync("git", ["-C", to, ...args], { stdio: ["ignore", "ignore", "inherit"] });
    git("init", "-q");
    git("fetch", "-q", "--depth", "1", url, commit);
    git("checkout", "-q", "FETCH_HEAD");
  });
}

for (const [path, sha256] of packages) {
  await once(basename(path).split("_")[0], async (to) => {
    const response = await fetch(`http://archive.ubuntu.com/ubuntu/${path}`);
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (createHash("sha256").update(bytes).digest("hex") !== sha256) throw new Error(`${path} is not the file it should be`);
    const file = join(to, "package.deb");
    writeFileSync(file, bytes);
    execFileSync("dpkg-deb", ["-x", file, to]);
    rmSync(file);
  });
}
