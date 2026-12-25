/** Node.js, Deno and Bun: the file lies next to this module. */
import { readFileSync } from "node:fs";
import { setFinder } from "../loader.js";
import { unpack } from "./unpack.js";

setFinder(async () => {
  let file: Uint8Array<ArrayBuffer>;
  try {
    file = readFileSync(new URL("./pdfsheaf.wasm", import.meta.url));
  } catch {
    // A bundler moved this code away from the file. The same file is in here as text.
    return unpack((await import("./inline.js")).default);
  }
  return new WebAssembly.Module(file);
});

export * from "../index.js";
