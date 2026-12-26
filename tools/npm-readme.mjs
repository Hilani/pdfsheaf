/**
 * Writes the README for npm: links and pictures that lead into the repository get full addresses, because npm shows the page on its own site.
 * Only the release workflow runs this. `node tools/npm-readme.mjs v0.1.0`
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const tag = process.argv[2];
if (!/^v\d+\.\d+\.\d+/.test(tag ?? "")) throw new Error("usage: node tools/npm-readme.mjs v0.1.0");
const root = resolve(import.meta.dirname, "..");
const { url } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).repository;
const repository = url.replace(/^git\+/, "").replace(/\.git$/, "");
const raw = repository.replace("https://github.com/", "https://raw.githubusercontent.com/");
const file = join(root, "README.md");
const text = readFileSync(file, "utf8")
  .replace(/<!-- before npm -->[\s\S]*?<!-- \/before npm -->\n+/, "")
  .replace(/((?:src|srcset)=")(?!https?:)([^"]+")/g, (_, a, b) => `${a}${raw}/${tag}/${b}`)
  .replace(/(\]\()(?!https?:|#)([^)]+\))/g, (_, a, b) => `${a}${repository}/blob/${tag}/${b}`);
writeFileSync(file, text);
