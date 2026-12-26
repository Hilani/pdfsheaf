import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { transformSync } from "esbuild";
import * as api from "pdfsheaf";
import { describe, expect, it } from "vitest";
import { form, marked } from "../samples.js";

const root = join(import.meta.dirname, "..", "..");
const read = (name: string): string => readFileSync(join(root, name), "utf8");
const pagesOfDocs = ["README.md", "CHANGELOG.md", "CONTRIBUTING.md", "SECURITY.md", "THIRD_PARTY.md", "engine/CHANGES.md", ...readdirSync(join(root, "docs")).filter((n) => n.endsWith(".md")).map((f) => `docs/${f}`)];

/** The JavaScript blocks of a page, each with the number of its line. */
const blocks = (name: string): [string, string][] => {
  const text = read(name);
  return [...text.matchAll(/^```js\n([^]*?)^```$/gm)].map((m) => [`${name}:${text.slice(0, m.index).split("\n").length}`, m[1] as string]);
};

/** Runs a block. `expression; // value` is also checked when the value is JSON. */
async function run(code: string): Promise<void> {
  const body = code.replace(/^import .*\n/gm, "")
    .replace(/^(?!const |let |for |if |\/\/)(\S.*?); \/\/ (.+)$/gm, (_, expression: string, note: string) => `check(${expression}, ${JSON.stringify(note)});`);
  const { code: js } = transformSync(`export default async () => {{\n${body}\n}}`, { target: "es2022", format: "cjs", logLevel: "silent" });
  const doc = await api.PDF.open(code.includes("agree: true }, {") ? form() : marked());
  const files = [marked(), marked()];
  const scope = {
    ...api, doc, page: doc.page(0), bytes: marked(), formBytes: form(), files, upload: marked(), console: { log: () => {} }, module: { exports: {} as { default?: () => Promise<void> } },
    readFile: async () => marked(), writeFile: async (_: string, data: Uint8Array) => void expect(data.length).toBeGreaterThan(500),
    store: (data: Uint8Array) => void expect(data.length).toBeGreaterThan(0), reject: (reason: string) => { throw new Error(reason); },
    check: (value: unknown, note: string) => {
      let want: unknown;
      try {
        want = JSON.parse(note);
      } catch {
        return;
      }
      expect(value).toEqual(want);
    },
  };
  new Function(...Object.keys(scope), js)(...Object.values(scope));
  await (scope.module.exports.default as () => Promise<void>)();
}

describe("the documentation", () => {
  it("shows pictures that exist", () => {
    const pictures = [...read("README.md").matchAll(/(?:src|srcset)="([^"]+)"/g)].map((m) => m[1] as string);
    expect(pictures.length).toBeGreaterThan(4);
    for (const picture of pictures) expect(existsSync(join(root, picture)), picture).toBe(true);
  });

  const examples = [...blocks("docs/api.md"), ...blocks("docs/limits.md"), ...blocks("README.md"), ...blocks("docs/coming-from-pdf-lib.md")]
    .filter(([, code]) => !code.includes("export default") && !code.startsWith("// pdf-lib"));

  it.each(examples)("runs: %s", async (_, code) => run(code));

  it("has a Worker that works", async () => {
    const [, code] = blocks("README.md").find(([, c]) => c.includes("export default")) as [string, string];
    const { code: js } = transformSync(code.replace(/^import .*\n/gm, ""), { format: "cjs" });
    const module = { exports: {} as { default: { fetch(r: Request): Promise<Response> } } };
    new Function("PDF", "module", js)(api.PDF, module);
    const answer = await module.exports.default.fetch(new Request("https://x/", { method: "POST", body: new Blob([marked().slice()]) }));
    expect(await answer.json()).toEqual({ pages: 3, text: "One\n\nTwo\n\nThree" });
  });

  it("leads nowhere that does not exist", () => {
    for (const name of pagesOfDocs) {
      for (const [, target] of read(name).matchAll(/\]\((?!https?:)([^)#\s]*)(#[^)\s]*)?\)/g)) {
        if (target) expect(existsSync(join(root, dirname(name), target)), `${name}: ${target}`).toBe(true);
      }
      for (const [, page, anchor] of read(name).matchAll(/\]\((?!https?:)([^)#\s]*)#([^)\s]*)\)/g)) {
        const text = page ? read(join(dirname(name), page)) : read(name);
        const titles = [...text.matchAll(/^#+ (.+)$/gm)].map((m) => (m[1] as string).toLowerCase().replace(/[^\p{L}\p{N} -]/gu, "").replaceAll(" ", "-"));
        expect(titles, `${name}: #${anchor}`).toContain(anchor);
      }
    }
  });

  it("tells the real size of the download", () => {
    const zipped = (name: string): number => gzipSync(readFileSync(join(root, "dist", name)), { level: 9 }).length;
    const size = (zipped("pdfsheaf.wasm") + zipped("browser.js")) / 1000;
    const said = Number(/<!-- size -->(\d+) KB<!-- \/size -->/.exec(read("README.md"))?.[1]);
    expect(Math.abs(said - size), `it is ${size}`).toBeLessThan(5);
  });

  it("tells how much of it is Blood", () => {
    const lines = (folder: string, end: string): number => (readdirSync(join(root, folder), { recursive: true }) as string[])
      .filter((f) => f.endsWith(end) && !f.includes(".blood/") && !f.startsWith(".blood")).reduce((sum, f) => sum + read(`${folder}/${f}`).split("\n").length - 1, 0);
    for (const [mark, count] of [["blood", lines("engine", ".blood")], ["typescript", lines("src", ".ts")]] as const) {
      const said = Number(new RegExp(`<!-- ${mark} -->([\\d,]+)<!--`).exec(read("README.md"))?.[1]?.replace(",", ""));
      expect(Math.abs(said - count) / count, `${mark}: ${count} lines`).toBeLessThan(0.02);
    }
  });

  it("names every method and option of the API", () => {
    const text = read("docs/api.md");
    const methods = ["PDF", "Page"].flatMap((name) => Object.getOwnPropertyNames((api as unknown as Record<string, { prototype: object }>)[name]?.prototype));
    for (const name of methods.filter((m) => !["constructor", "displayMatrix", "document", "object", "closed", "images"].includes(m))) expect(text, name).toMatch(new RegExp(`\\b${name}\\b`));
  });
});
