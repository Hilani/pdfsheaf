import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { harden } from "../../tools/harden-wasm.mjs";

const root = join(import.meta.dirname, "..", "..");
const read = (...path: string[]): string => readFileSync(join(root, ...path), "utf8");
const wasm = readFileSync(join(root, "wasm", "pdfsheaf.wasm"));

describe("the WebAssembly file", () => {
  it("imports nothing at all", () => {
    expect(WebAssembly.Module.imports(new WebAssembly.Module(wasm))).toEqual([]);
  });

  it("does nothing before somebody gives it work", () => {
    const x = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports as { work_left: WebAssembly.Global<"i64">; bpdf_begin: (n: bigint) => bigint };
    expect(x.work_left.value).toBe(0n);
    expect(() => x.bpdf_begin(1000n)).toThrow(WebAssembly.RuntimeError);
  });

  it("is the one that is published", () => {
    expect(readFileSync(join(root, "dist", "pdfsheaf.wasm")).equals(wasm)).toBe(true);
  });
});

describe("the engine source", () => {
  it("has no capabilities, and native names only for its exports", () => {
    for (const name of ["core", "cabi"]) expect(read("engine", name, "package.blood")).toMatch(/^ {4}caps: \[\]$/m);
    expect(read("engine", "core", "package.blood")).not.toMatch(/^ {4}ffi:/m);
    expect(read("engine", "cabi", "package.blood")).toContain('ffi: Ffi { symbols: ["bpdf_*"] }');
    expect(read("engine", "workspace.blood")).toContain('toolchain: "0.0.22"');
    for (const file of readdirSync(join(root, "engine", "core"))) expect(read("engine", "core", file), file).not.toMatch(/std\.Unsafe|std\.os\.|extern service/);
  });
});

describe("the package", () => {
  it("has no dependencies and runs nothing when installed", () => {
    const json = JSON.parse(read("package.json")) as Record<string, unknown> & { scripts: Record<string, string> };
    for (const key of ["dependencies", "peerDependencies", "optionalDependencies", "bundledDependencies"]) expect(json[key]).toBeUndefined();
    for (const key of ["preinstall", "install", "postinstall", "prepare"]) expect(json.scripts[key]).toBeUndefined();
  });

  it("makes no code from text", () => {
    for (const file of ["node.js", "browser.js", "workerd.js", "cli.js", "cjs/index.js"]) {
      expect(existsSync(join(root, "dist", file)), file).toBe(true);
      expect(read("dist", file), file).not.toMatch(/\beval\s*\(|new Function|\bFunction\s*\(|setTimeout\s*\(\s*["'`]|child_process/);
    }
  });
});

describe("harden-wasm", () => {
  const list = (...items: number[][]): number[] => [items.length, ...items.flat()];
  const section = (id: number, body: number[]): number[] => [id, body.length, ...body];
  const name = (text: string): number[] => [text.length, ...new TextEncoder().encode(text)];
  const body = (...code: number[]): number[] => [code.length + 2, 0, ...code, 0x0b];
  /** An endless loop, a function that grows the memory, a copy and a fill. */
  const small = Uint8Array.from([
    0, 97, 115, 109, 1, 0, 0, 0,
    ...section(1, list([0x60, 0, 0], [0x60, 1, 0x7f, 1, 0x7f])), // () -> (), (i32) -> i32
    ...section(3, [4, 0, 1, 1, 1]),
    ...section(5, [1, 0, 1]),
    ...section(6, list([0x7f, 1, 0x41, 0, 0x0b])),
    ...section(7, list([...name("memory"), 2, 0], [...name("spin"), 0, 0], [...name("grow"), 0, 1], [...name("copy"), 0, 2], [...name("fill"), 0, 3])),
    ...section(10, list(
      body(0x03, 0x40, 0x0c, 0, 0x0b), body(0x20, 0, 0x40, 0),
      body(0x41, 0, 0x41, 1, 0x20, 0, 0xfc, 10, 0, 0, 0x20, 0), body(0x41, 0, 0x41, 7, 0x20, 0, 0xfc, 11, 0, 0x20, 0),
    )),
  ]);
  type Small = { memory: WebAssembly.Memory; work_left: WebAssembly.Global; memory_pages: WebAssembly.Global; memory_refused: WebAssembly.Global } & Record<"spin" | "grow" | "copy" | "fill", (n?: number) => number>;
  const start = (): Small => new WebAssembly.Instance(new WebAssembly.Module(harden(small).bytes)).exports as unknown as Small;

  it("ends an endless loop", () => {
    const x = start();
    x.work_left.value = 1_000_000n;
    expect(() => x.spin()).toThrow(WebAssembly.RuntimeError);
    expect(x.work_left.value < 0n).toBe(true);
  });

  it("holds the memory below its ceiling", () => {
    const x = start();
    x.memory_pages.value = 3;
    expect(x.grow(2)).toBe(1);
    expect(x.memory_refused.value).toBe(0);
    expect(x.grow(1)).toBe(-1);
    expect(x.memory_refused.value).toBe(1);
    expect(x.grow(-1)).toBe(-1); // 4 billion pages as an unsigned number
    expect(x.memory.buffer.byteLength).toBe(3 * 65_536);
  });

  it("grows a large memory by more than one page at a time, but never past the ceiling", () => {
    const x = start();
    x.memory_pages.value = 50;
    expect(x.grow(39)).toBe(1);
    expect(x.grow(1)).toBe(40);
    expect(x.memory.buffer.byteLength).toBe(45 * 65_536);
    expect(x.grow(1)).toBe(45);
    expect(x.memory.buffer.byteLength).toBe(50 * 65_536);
    expect(x.memory_refused.value).toBe(0);
    expect(x.grow(1)).toBe(-1);
  });

  it("makes long copies and fills pay for their length", () => {
    const x = start();
    x.work_left.value = 5_000n;
    expect(x.copy(8_000)).toBe(8_000);
    expect(x.work_left.value).toBe(4_000n);
    expect(x.fill(16_000)).toBe(16_000);
    expect(x.work_left.value).toBe(2_000n);
    expect(new Uint8Array(x.memory.buffer)[15_999]).toBe(7);
    expect(() => x.copy(40_000)).toThrow(WebAssembly.RuntimeError);
  });

  it("refuses what it does not know", () => {
    const odd = small.slice();
    odd[odd.lastIndexOf(0x03) + 2] = 0x06; // An instruction of the old exception handling, where the loop had a branch
    expect(() => harden(odd)).toThrow(/unknown instruction/);
    expect(() => harden(small.slice(0, 40))).toThrow();
    expect(() => harden(new Uint8Array(20))).toThrow(/not a WebAssembly/);
  });
});
