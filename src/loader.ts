/** Finds and compiles the WebAssembly file, once. */

import { ArgumentError, PdfError } from "./errors.js";

/** A compiled module, the bytes of the file, a response with it, or its address. */
export type WasmSource = WebAssembly.Module | ArrayBuffer | ArrayBufferView | { arrayBuffer(): Promise<ArrayBuffer> } | URL | string;

let find: () => WebAssembly.Module | Promise<WebAssembly.Module> = () => {
  throw new PdfError("no WebAssembly file is known; call init() with one", "load");
};
let ready: Promise<WebAssembly.Module> | undefined;

/** Each entry point says here how files are found where it runs. */
export function setFinder(finder: typeof find): void {
  find = finder;
}

/** The compiled module. After a failure the next call tries again. */
export function getModule(): Promise<WebAssembly.Module> {
  if (!ready) {
    const attempt = (async () => find())();
    ready = attempt;
    attempt.catch(() => {
      if (ready === attempt) ready = undefined;
    });
  }
  return ready;
}

/**
 * Loads the WebAssembly file before it is needed, or from another place than usual. You only need this when your setup does not find
 * the file by itself, or to choose the moment. Resolves when documents can be opened.
 */
export async function init(options: { wasm?: WasmSource | Promise<WasmSource> } = {}): Promise<void> {
  if (options.wasm !== undefined) {
    const attempt = Promise.resolve(options.wasm).then(compile);
    ready = attempt;
    attempt.catch(() => {
      if (ready === attempt) ready = undefined;
    });
  }
  await getModule();
}

export async function compile(source: WasmSource): Promise<WebAssembly.Module> {
  if (source instanceof WebAssembly.Module) return source;
  if (typeof source === "string" || source instanceof URL) source = await fetch(source);
  if ("ok" in source && source.ok === false) throw new PdfError("the WebAssembly file could not be fetched", "load");
  const bytes = "arrayBuffer" in source && typeof source.arrayBuffer === "function" ? await source.arrayBuffer() : source;
  if (!ArrayBuffer.isView(bytes) && Object.prototype.toString.call(bytes) !== "[object ArrayBuffer]") {
    throw new ArgumentError("wasm must be a WebAssembly.Module, bytes, a Response or an address");
  }
  try {
    return await WebAssembly.compile(bytes as BufferSource);
  } catch (cause) {
    throw new PdfError("the WebAssembly file could not be compiled", "load", { cause });
  }
}
