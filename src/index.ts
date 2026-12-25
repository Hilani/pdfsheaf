/// <reference lib="esnext.disposable" preserve="true" />
export { PDF, Page, type MergePart } from "./document.js";
export {
  ArgumentError, ClosedError, EngineError, InvalidPdfError, LimitError, PasswordError, PdfError, type PdfErrorCode, UnsupportedError,
} from "./errors.js";
export { init, type WasmSource } from "./loader.js";
export { pageRange, safeName } from "./ranges.js";
export type * from "./types.js";
