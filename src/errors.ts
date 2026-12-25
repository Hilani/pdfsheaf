/** What went wrong, for `error.code`. */
export type PdfErrorCode =
  | "invalid"
  | "password_needed"
  | "password_wrong"
  | "limit"
  | "unsupported"
  | "argument"
  | "closed"
  | "engine"
  | "load";

/** The base of every error that pdfsheaf throws. */
export class PdfError extends Error {
  override name = "PdfError";
  readonly code: PdfErrorCode;
  constructor(message: string, code: PdfErrorCode, options?: { cause?: unknown }) {
    super(message, options);
    this.code = code;
  }
}

/** The input is not a PDF, or it is too damaged to repair. */
export class InvalidPdfError extends PdfError {
  override name = "InvalidPdfError";
  constructor(message: string) {
    super(message, "invalid");
  }
}

/** The document is encrypted, and the password is missing (`password_needed`) or wrong (`password_wrong`). */
export class PasswordError extends PdfError {
  override name = "PasswordError";
  constructor(message: string, code: "password_needed" | "password_wrong") {
    super(message, code);
  }
}

/**
 * A limit stopped the operation.
 *
 * - `content`: something in the file is larger than the limits allow. The document stays usable.
 * - `memory`, `work`: the document used up what it may have, and is lost.
 */
export class LimitError extends PdfError {
  override name = "LimitError";
  readonly limit: "memory" | "work" | "content";
  constructor(message: string, limit: "memory" | "work" | "content") {
    super(message, "limit");
    this.limit = limit;
  }
}

/** A valid PDF that uses something this version does not handle. */
export class UnsupportedError extends PdfError {
  override name = "UnsupportedError";
  constructor(message: string) {
    super(message, "unsupported");
  }
}

/** A wrong argument, such as a page that does not exist or a form field with another name. */
export class ArgumentError extends PdfError {
  override name = "ArgumentError";
  constructor(message: string) {
    super(message, "argument");
  }
}

/** The document was closed before this call. */
export class ClosedError extends PdfError {
  override name = "ClosedError";
  constructor(message = "the document is closed") {
    super(message, "closed");
  }
}

/** The engine stopped itself. This is a bug in pdfsheaf: please report it. The document is lost, others are not. */
export class EngineError extends PdfError {
  override name = "EngineError";
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, "engine", options);
  }
}
