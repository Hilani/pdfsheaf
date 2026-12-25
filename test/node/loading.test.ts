import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { hello } from "../samples.js";

type Api = typeof import("pdfsheaf");
const dist = join(import.meta.dirname, "..", "..", "dist");
const wasm = readFileSync(join(dist, "pdfsheaf.wasm"));
const folder = mkdtempSync(join(tmpdir(), "pdfsheaf-"));
afterAll(() => rmSync(folder, { recursive: true }));

let copies = 0;
/** A fresh copy of dist, so that each test starts without a loaded module. */
async function fresh(entry: string, change?: (at: string) => void): Promise<Api> {
  const at = join(folder, String(copies++));
  cpSync(dist, at, { recursive: true });
  writeFileSync(join(at, "package.json"), '{"type":"module"}');
  change?.(at);
  return (await import(/* @vite-ignore */ pathToFileURL(join(at, entry)).href)) as Api;
}

describe("loading", () => {
  it("works with require", async () => {
    const api = createRequire(import.meta.url)(join(dist, "cjs", "index.js")) as Api;
    expect((await api.PDF.open(hello())).pageCount).toBe(3);
  });

  it("falls back to the copy in the code when the file is gone", async () => {
    for (const entry of ["node.js", "browser.js"]) {
      const { PDF } = await fresh(entry, (at) => rmSync(join(at, "pdfsheaf.wasm")));
      expect((await PDF.open(hello())).pageCount, entry).toBe(3);
    }
  });

  it("does the same in a browser when a server answers with a web page", async () => {
    const { PDF } = await fresh("browser.js");
    vi.stubGlobal("fetch", async () => new Response("<!doctype html><title>Not found</title>"));
    try {
      expect((await PDF.open(hello())).pageCount).toBe(3);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("takes the file from init in every form, and tries again after a failure", async () => {
    const { PDF, init } = await fresh("node.js", (at) => {
      rmSync(join(at, "pdfsheaf.wasm"));
      writeFileSync(join(at, "inline.js"), 'export default "";');
    });
    await expect(PDF.open(hello())).rejects.toThrow();
    await expect(init({ wasm: new Uint8Array([1, 2, 3]) })).rejects.toMatchObject({ code: "load" });
    await expect(init({ wasm: {} as never })).rejects.toMatchObject({ code: "argument" });
    await expect(init({ wasm: new Response("", { status: 404 }) })).rejects.toMatchObject({ code: "load" });
    const module = new WebAssembly.Module(wasm);
    for (const source of [wasm, module, new Response(wasm), Promise.resolve(module), `data:application/wasm;base64,${wasm.toString("base64")}`]) {
      await init({ wasm: source });
      expect((await PDF.open(hello())).pageCount).toBe(3);
    }
    const other = new WebAssembly.Module(Uint8Array.from([0, 97, 115, 109, 1, 0, 0, 0]));
    await init({ wasm: other });
    await expect(PDF.open(hello())).rejects.toMatchObject({ code: "load" });
  });

  it("says what is missing when a policy forbids WebAssembly", async () => {
    const { PDF } = await fresh("browser.js");
    const compile = vi.spyOn(WebAssembly, "compile").mockRejectedValue(new WebAssembly.CompileError("blocked by CSP"));
    try {
      await expect(PDF.open(hello())).rejects.toThrow(/wasm-unsafe-eval/);
    } finally {
      compile.mockRestore();
    }
  });
});

describe("memory", () => {
  it("stays flat over 10,000 documents, closed or not", { timeout: 180_000 }, () => {
    const script = `
      import { PDF } from ${JSON.stringify(pathToFileURL(join(dist, "node.js")).href)};
      const bytes = Buffer.from(${JSON.stringify(Buffer.from(hello()).toString("base64"))}, "base64");
      const all = () => { const m = process.memoryUsage(); return m.rss / 1048576; };
      const run = async (n, close) => { let top = 0; for (let i = 0; i < n; i++) { const d = await PDF.open(bytes); d.text(); d.save(); if (close) d.close(); if (i % 100 === 0) top = Math.max(top, all()); } return top; };
      const first = await run(1000, true); const closed = await run(10000, true); const left = await run(10000, false);
      console.log(JSON.stringify({ first, closed, left }));`;
    const out = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" })) as Record<"first" | "closed" | "left", number>;
    console.log("resident memory in MiB", out);
    expect(out.closed).toBeLessThan(out.first * 1.6 + 60);
    expect(out.left).toBeLessThan(out.first * 1.6 + 60);
  });
});
