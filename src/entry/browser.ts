/**
 * Browsers. Bundlers that know `new URL(..., import.meta.url)` copy the file and put its new address here. Others lose it, and then
 * a copy that is stored as text in a JavaScript chunk takes its place. That chunk is only loaded when it is needed.
 */
import { PdfError } from "../errors.js";
import { setFinder } from "../loader.js";
import { unpack } from "./unpack.js";

setFinder(async () => {
  const bytes = await fetchFile();
  try {
    return bytes ? await WebAssembly.compile(bytes) : await unpack((await import("./inline.js")).default);
  } catch (cause) {
    const agent = globalThis.navigator?.userAgent;
    throw new PdfError(
      agent === "Cloudflare-Workers"
        ? "Cloudflare Workers do not compile WebAssembly at run time: import from \"pdfsheaf/workerd\""
        : "the WebAssembly file could not be compiled; a content security policy needs 'wasm-unsafe-eval' in script-src",
      "load",
      { cause },
    );
  }
});

async function fetchFile(): Promise<ArrayBuffer | undefined> {
  try {
    const response = await fetch(new URL("./pdfsheaf.wasm", import.meta.url));
    if (!response.ok) return undefined;
    const bytes = await response.arrayBuffer();
    // Development servers answer with a web page when they do not know a file.
    return bytes.byteLength > 8 && new DataView(bytes).getUint32(0) === 0x0061736d ? bytes : undefined;
  } catch {
    return undefined;
  }
}

export * from "../index.js";
