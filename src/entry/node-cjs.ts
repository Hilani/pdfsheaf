/** The same for `require`. The build turns this into dist/cjs/index.js. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setFinder } from "../loader.js";
import { unpack } from "./unpack.js";

setFinder(async () => {
  let file: Uint8Array<ArrayBuffer>;
  try {
    file = readFileSync(join(__dirname, "..", "pdfsheaf.wasm"));
  } catch {
    return unpack((await import("./inline.js")).default);
  }
  return new WebAssembly.Module(file);
});

export * from "../index.js";
