/** Cloudflare Workers, which take WebAssembly only as a module that is part of the Worker. */
import wasm from "./pdfsheaf.wasm";
import { setFinder } from "../loader.js";

setFinder(() => wasm);

export * from "../index.js";
