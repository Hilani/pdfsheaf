/** One WebAssembly instance: its memory, its limits, and what happens when it stops. */

import { fits } from "./check.js";
import { ArgumentError, ClosedError, EngineError, InvalidPdfError, LimitError, PasswordError, PdfError, UnsupportedError } from "./errors.js";

/** Must match `ABI_VERSION` in engine/cabi/abi.blood. */
const ABI_VERSION = 100;
const PAGE_SIZE = 65_536;
/** Data goes in and out in pieces of this size, so a large file is never in this memory twice. */
const CHUNK = 1 << 20;
/** Steps of the engine's counter for one unit of `limits.work`. */
const STEPS = 4_000_000n;

/** Limits with every value filled in. */
export interface EngineLimits {
  memory: number;
  work: number;
  stream: number;
  objects: number;
}

/** What can be passed to the engine. Lists go in as a pointer and a length. */
export type Arg = number | bigint | string | Uint8Array | Uint32Array | Float64Array | BigUint64Array;

type Fn = (...args: (number | bigint)[]) => bigint;
interface Exports {
  memory: WebAssembly.Memory;
  work_left: WebAssembly.Global<"i64">;
  memory_pages: WebAssembly.Global<"i32">;
  memory_refused: WebAssembly.Global<"i32">;
  blood_alloc(size: number, align: number): number;
  blood_free(at: number, size: number): void;
  bpdf_abi_version(): number;
  [name: string]: unknown;
}

const encoder = new TextEncoder();
let ids = 0n;

export class Engine {
  #x: Exports | undefined;
  #failure: PdfError | undefined;
  #busy = false;
  /** Characters of text that the operation has handed out so far. */
  #given = 0;
  readonly #most: number;
  readonly #budget: bigint;
  readonly #limits: EngineLimits;

  constructor(module: WebAssembly.Module, limits: EngineLimits) {
    this.#limits = limits;
    // The text lands in the memory of JavaScript, which no limit of the engine covers. JavaScript cannot make a string of 2^29 characters.
    this.#most = Math.min(limits.memory / 4, 2 ** 28);
    this.#budget = BigInt(Math.max(1, Math.round(limits.work))) * STEPS;
    let x: Exports;
    try {
      x = new WebAssembly.Instance(module, {}).exports as unknown as Exports;
    } catch (cause) {
      if (cause instanceof RangeError) throw new LimitError("there is no memory for another document", "memory");
      throw new PdfError("the WebAssembly file could not be started", "load", { cause });
    }
    if (typeof x.bpdf_abi_version !== "function" || !x.work_left || !x.memory_pages) {
      throw new PdfError("this is not pdfsheaf's WebAssembly file", "load");
    }
    this.#x = x;
    x.memory_pages.value = Math.min(65_536, Math.max(Math.floor(limits.memory / PAGE_SIZE), x.memory.buffer.byteLength / PAGE_SIZE + 4));
    this.spend(() => {
      this.#run((e) => (e["__wasm_call_ctors"] as (() => void) | undefined)?.());
      const version = this.#run((e) => e.bpdf_abi_version());
      if (version !== ABI_VERSION) throw new PdfError(`the WebAssembly file is of another version (${version}, not ${ABI_VERSION})`, "load");
    });
  }

  /** Bytes of memory in use, for tests and diagnosis. */
  get memory(): number {
    return this.#x?.memory.buffer.byteLength ?? 0;
  }

  /** False once it was closed or stopped. */
  get usable(): boolean {
    return this.#x !== undefined;
  }

  get closed(): boolean {
    return this.#failure instanceof ClosedError;
  }

  /** Throws when the document was closed or lost. */
  check(): void {
    this.#alive();
  }

  /** Lets go of the instance. The garbage collector takes its memory. */
  close(): void {
    this.#failure = new ClosedError();
    this.#x = undefined;
  }

  /**
   * Runs one operation of the API with a full work counter. What it consists of shares that counter, however many calls it makes: an
   * operation inside another one does not get a new counter.
   */
  spend<T>(operation: () => T): T {
    const x = this.#alive();
    if (this.#busy) return operation();
    this.#busy = true;
    this.#given = 0;
    x.work_left.value = this.#budget;
    x.memory_refused.value = 0;
    try {
      return operation();
    } finally {
      this.#busy = false;
    }
  }

  /** Runs code of the caller in the middle of an operation. What it asks of the document is an operation of its own. */
  pause<T>(callback: () => T): T {
    const x = this.#alive();
    const [left, given] = [x.work_left.value, this.#given];
    this.#busy = false;
    try {
      return callback();
    } finally {
      this.#busy = true;
      this.#given = given;
      x.work_left.value = left;
    }
  }

  /** Starts a document from the pieces of a file and returns its handle. */
  open(pieces: readonly Uint8Array[], password: Uint8Array): bigint {
    const size = pieces.reduce((n, p) => n + p.length, 0);
    const handle = this.#begin(size);
    for (const piece of pieces) {
      for (let at = 0; at < piece.length; at += CHUNK) this.call("feed", handle, piece.subarray(at, at + CHUNK));
    }
    this.#start("open", handle, password, ++ids);
    return handle;
  }

  /** Starts an empty document. */
  create(): bigint {
    const handle = this.#begin(0);
    this.#start("new", handle, ++ids);
    return handle;
  }

  /** Copies the result that waits at `from` in another engine into a new document here. */
  openFrom(other: Engine, from: bigint): bigint {
    const size = other.#waiting(from);
    const handle = this.#begin(size);
    // In the same memory, making room for the piece could move it away under our hands.
    other.#pieces(from, size, (piece) => this.call("feed", handle, other === this ? piece.slice() : piece));
    this.#start("open", handle, new Uint8Array(), ++ids);
    return handle;
  }

  /** Closes a document whose engine goes on, such as the source of a merge. */
  drop(handle: bigint): void {
    this.#run((x) => (x["bpdf_close"] as Fn)(handle));
  }

  /** Calls `bpdf_<name>`. What it returns waits for `bytes`, `text` or `json`. */
  call(name: string, handle: bigint, ...args: Arg[]): void {
    const code = this.#invoke(name, handle, args);
    if (code > 0n) return;
    const message = code === -1n ? "" : this.text(handle);
    throw errorOf(Number(code), message);
  }

  /** The waiting result as bytes of their own. */
  bytes(handle: bigint): Uint8Array<ArrayBuffer> {
    const size = this.#waiting(handle);
    const out = new Uint8Array(size);
    let at = 0;
    this.#pieces(handle, size, (piece) => {
      out.set(piece, at);
      at += piece.length;
    });
    return out;
  }

  text(handle: bigint): string {
    // A byte order mark in the text of a page is text. Decoding must not eat it.
    const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
    let out = "";
    const size = this.#waiting(handle);
    this.take(size, this.#most);
    this.#pieces(handle, size, (piece) => {
      out += decoder.decode(piece, { stream: true });
    });
    return out + decoder.decode();
  }

  /** Counts text that is about to be handed out, and stops an operation that gives more than `most` bytes of it. */
  take(size: number, most: number): void {
    this.#given += Math.max(size, 0);
    if (this.#given > most) throw new LimitError(`the call gives more than ${mib(most)} of text; ask for less at a time, or raise limits.memory`, "content");
  }

  /** `call` and `text` in one. */
  callText(name: string, handle: bigint, ...args: Arg[]): string {
    this.call(name, handle, ...args);
    return this.text(handle);
  }

  json<T>(handle: bigint): T {
    return JSON.parse(this.text(handle)) as T;
  }

  // ---- Below here: pointers ----

  #alive(): Exports {
    if (this.#x) return this.#x;
    const f = this.#failure;
    if (f instanceof ClosedError || !f) throw new ClosedError();
    // The document died in an earlier call. Say so again, with the same kind of error.
    const message = `the document was lost in an earlier call: ${f.message}`;
    throw f instanceof LimitError ? new LimitError(message, f.limit) : new EngineError(message);
  }

  /** Runs code of the engine. Whatever it throws means that this instance cannot be trusted any more. */
  #run<T>(f: (x: Exports) => T): T {
    const x = this.#alive();
    try {
      return f(x);
    } catch (cause) {
      this.#failure = this.#explain(x, cause);
      this.#x = undefined;
      throw this.#failure;
    }
  }

  #explain(x: Exports, cause: unknown): PdfError {
    if (x.memory_refused.value !== 0) {
      return new LimitError(`the document needs more than ${mib(this.#limits.memory)} of memory; limits.memory allows no more`, "memory");
    }
    if (x.work_left.value < 0n) {
      return new LimitError("the document takes too much work; limits.work allows no more", "work");
    }
    return new EngineError(`the engine stopped: ${trapOf(x) ?? String(cause)}. Please report this`, { cause });
  }

  #begin(size: number): bigint {
    const handle = this.#run((x) => (x["bpdf_begin"] as Fn)(BigInt(size)));
    if (handle === 0n) throw new LimitError("there is no memory for this file", "memory");
    return handle;
  }

  /** Turns what was fed into a document. When that fails, the handle is of no use to anyone. */
  #start(name: string, handle: bigint, ...args: Arg[]): void {
    try {
      this.call(name, handle, ...args, BigInt(Math.round(this.#limits.stream)), BigInt(Math.round(this.#limits.objects)));
    } catch (error) {
      if (this.usable) this.drop(handle);
      throw error;
    }
  }

  #waiting(handle: bigint): number {
    return Number(this.#run((x) => (x["bpdf_waiting"] as Fn)(handle)));
  }

  /** Hands out the waiting result piece by piece and then forgets it. A piece is only valid during the call. */
  #pieces(handle: bigint, size: number, use: (piece: Uint8Array) => void): void {
    if (size <= 0) return;
    const room = Math.min(size, CHUNK);
    const at = this.#allocate(room);
    try {
      for (let from = 0; from < size; from += room) {
        const n = Number(this.#run((x) => (x["bpdf_read"] as Fn)(handle, BigInt(from), at, room)));
        if (n !== Math.min(room, size - from)) throw new EngineError("the engine returned less than it promised");
        use(new Uint8Array(this.#alive().memory.buffer, at, n));
      }
    } finally {
      if (this.#x) {
        this.#run((x) => {
          x.blood_free(at, room);
          (x["bpdf_forget"] as Fn)(handle);
        });
      }
    }
  }

  #allocate(size: number): number {
    const at = this.#run((x) => x.blood_alloc(size, 16) >>> 0);
    if (at === 0) throw new LimitError("there is no memory for the arguments of this call", "memory");
    return at;
  }

  #invoke(name: string, handle: bigint, args: Arg[]): bigint {
    fits(name, args);
    const flat: (number | bigint)[] = [handle];
    const taken: [number, number][] = [];
    for (const arg of args) {
      if (typeof arg === "number" || typeof arg === "bigint") {
        flat.push(arg);
        continue;
      }
      const list = typeof arg === "string" ? encoder.encode(arg) : arg;
      if (list.length === 0) {
        flat.push(0, 0);
        continue;
      }
      const at = this.#allocate(list.byteLength);
      taken.push([at, list.byteLength]);
      // The memory may have moved, so the view is made after the last allocation that could move it.
      new Uint8Array(this.#alive().memory.buffer, at, list.byteLength).set(new Uint8Array(list.buffer, list.byteOffset, list.byteLength));
      flat.push(at, list.length);
    }
    return this.#run((x) => {
      const code = (x[`bpdf_${name}`] as Fn)(...flat);
      for (const [at, size] of taken) x.blood_free(at, size);
      return code;
    });
  }
}

const mib = (n: number): string => `${Math.round(n / 1_048_576)} MiB`;

/** Error kinds of engine/cabi/abi.blood. */
function errorOf(code: number, message: string): PdfError {
  switch (code) {
    case -2:
    case -3:
      return new InvalidPdfError(message);
    case -4:
      return new LimitError(message, "content");
    case -5:
      return new PasswordError("the document needs a password", "password_needed");
    case -6:
      return new UnsupportedError(message);
    case -7:
      return new ArgumentError(message);
    default:
      return new EngineError(`the engine gave the unknown status ${code}`);
  }
}

/** The record that Blood leaves behind at a trap: kind, place, and the name of the function. */
function trapOf(x: Exports): string | undefined {
  const find = x["__blood_last_trap_ptr"] as (() => number) | undefined;
  if (!find) return undefined;
  try {
    const buffer = x.memory.buffer;
    const view = new DataView(buffer, find() >>> 0, 16);
    const kind = view.getUint32(0, true);
    const at = view.getUint32(8, true);
    const size = view.getUint32(12, true);
    const name = size > 0 && size < 1000 ? new TextDecoder().decode(new Uint8Array(buffer, at, size)) : "";
    return kind || name ? `trap ${kind}${name && ` in ${name}`}` : undefined;
  } catch {
    return undefined;
  }
}
