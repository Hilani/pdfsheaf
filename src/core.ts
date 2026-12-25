/** One open document: an engine, a handle in it, and what JavaScript remembers about it. */

import { kindOf, options as given } from "./check.js";
import { type Arg, Engine, type EngineLimits } from "./engine.js";
import { ArgumentError, LimitError, PasswordError } from "./errors.js";
import { nameText } from "./syntax.js";
import type { EncryptOptions, Limits, OpenOptions, PageSelection, PdfInput } from "./types.js";

/** Where the values of a dictionary come from, as `Doc.value_json` in the engine writes them. */
export type Value = null | boolean | number | { n: string } | { s: string; t: string } | { r: [number, number] } | { a: unknown } | { d: unknown } | { x: unknown };

export interface RawInfo {
  version: string;
  pages: number;
  objects: number;
  encrypted: boolean;
  access: 0 | 1 | 2;
  method: string;
  permissions: number;
  warnings: string[];
}

const MIB = 1_048_576;
/** Most text in the entries of one dictionary, such as the metadata. Many entries can lead to one large text. */
const MOST_ENTRIES = 16 * MIB;

/** Cloudflare Workers have 128 MB for everything, so the defaults there are smaller. */
function defaults(): EngineLimits & { input: number } {
  const agent = (globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent;
  return agent === "Cloudflare-Workers"
    ? { memory: 80 * MIB, work: 20_000, stream: 48 * MIB, objects: 250_000, input: Number.POSITIVE_INFINITY }
    : { memory: 1024 * MIB, work: 20_000, stream: 256 * MIB, objects: 2_000_000, input: Number.POSITIVE_INFINITY };
}

export function fillLimits(wanted?: Limits): EngineLimits & { input: number } {
  const limits = given(wanted, "limits");
  const out = defaults();
  for (const key of ["memory", "work", "stream", "objects", "input"] as const) {
    const value = limits[key];
    if (value === undefined) continue;
    if (typeof value !== "number" || !(value > 0)) throw new ArgumentError(`limits.${key} must be a number above 0`);
    out[key] = value;
  }
  // Above these the engine has limits of its own, and beyond 2^53 a number stops being exact.
  out.work = Math.min(out.work, 1e9);
  out.stream = Math.min(out.stream, 256 * MIB);
  out.objects = Math.min(out.objects, 8_388_607);
  return out;
}

/** Reads an input to the end, as the pieces it came in. */
export async function readInput(input: PdfInput, most: number): Promise<Uint8Array[]> {
  const pieces: Uint8Array[] = [];
  let size = 0;
  const add = (piece: unknown): void => {
    const bytes = asBytes(piece);
    if (!bytes) throw new ArgumentError("the stream gives something other than bytes");
    size += bytes.length;
    if (size > most) throw new LimitError(`the file is larger than limits.input allows (${most} bytes)`, "content");
    pieces.push(bytes);
  };
  const direct = asBytes(input);
  if (direct) {
    add(direct);
  } else if (typeof input !== "object" || input === null) {
    throw new ArgumentError("a PDF must be given as bytes, or as something that has bytes, such as a File or a Response");
  } else if ("getReader" in input && typeof input.getReader === "function") {
    const reader = input.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        add(value);
      }
    } catch (error) {
      await reader.cancel?.(error).catch(() => {});
      throw error;
    }
  } else if ("body" in input && isStream(input.body)) {
    // A Response. Reading its stream keeps to the limit; `arrayBuffer` would load everything first.
    return readInput(input.body, most);
  } else if ("arrayBuffer" in input && typeof input.arrayBuffer === "function") {
    if ("size" in input && typeof input.size === "number" && input.size > most) {
      throw new LimitError(`the file is larger than limits.input allows (${most} bytes)`, "content");
    }
    add(await input.arrayBuffer());
  } else if (Symbol.asyncIterator in input) {
    for await (const piece of input) add(piece);
  } else {
    throw new ArgumentError("a PDF must be given as bytes, or as something that has bytes, such as a File or a Response");
  }
  return pieces;
}

const isStream = (value: unknown): value is Extract<PdfInput, { getReader(): unknown }> =>
  typeof value === "object" && value !== null && "getReader" in value && typeof value.getReader === "function";

export function asBytes(input: unknown): Uint8Array | undefined {
  if (input instanceof Uint8Array) return input;
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  // Not `instanceof`: a buffer can come from another realm, such as an iframe or a test runner.
  if (Object.prototype.toString.call(input) === "[object ArrayBuffer]") return new Uint8Array(input as ArrayBuffer);
  return undefined;
}

/**
 * A password as PDF 2.0 wants it: SASLprep (RFC 4013), then UTF-8. It drops invisible characters, turns every kind of space into a plain
 * one, and brings letters with several forms into one.
 */
export function preparePassword(password: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(password.replace(/[\u00ad\u034f\u1806\u180b-\u180d\u200b-\u200d\u2060\ufe00-\ufe0f\ufeff]/g, "")
    .replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, " ").normalize("NFKC"));
}

/** The byte forms a password may have. New files use the form above. Other programs often write it as it is, and old ones in Latin-1. */
function passwordForms(password: string | Uint8Array): Uint8Array[] {
  if (password instanceof Uint8Array) return password.length > 127 ? [password, password.slice(0, 127)] : [password];
  if (typeof password !== "string") throw new ArgumentError(`the password must be text or bytes, not ${kindOf(password)}`);
  const forms: Uint8Array[] = [new TextEncoder().encode(password)];
  const normal = preparePassword(password);
  if (String(normal) !== String(forms[0])) forms.push(normal);
  const codes = [...password].map((c) => c.codePointAt(0) as number);
  if (codes.some((c) => c > 127) && codes.every((c) => c < 256)) forms.push(Uint8Array.from(codes));
  // AES-256 only looks at the first 127 bytes, and some programs cut there.
  for (const form of [...forms]) if (form.length > 127) forms.push(form.slice(0, 127));
  return forms;
}

/** Opens a file in an engine and gives its handle. Fails when it stays locked. */
export function openIn(engine: Engine, pieces: readonly Uint8Array[], password: OpenOptions["password"]): bigint {
  const forms = passwordForms(password ?? "");
  const handle = engine.open(pieces, forms[0] as Uint8Array);
  try {
    const locked = (): boolean => {
      engine.call("info", handle);
      const info = engine.json<RawInfo>(handle);
      return info.encrypted && info.access === 0;
    };
    let shut = locked();
    for (const form of shut ? forms.slice(1) : []) {
      engine.call("unlock", handle, form);
      engine.bytes(handle);
      shut = locked();
      if (!shut) break;
    }
    if (shut) {
      const given = password !== undefined && password.length > 0;
      throw new PasswordError(given ? "the password is wrong" : "the document needs a password", given ? "password_wrong" : "password_needed");
    }
  } catch (error) {
    try {
      engine.drop(handle);
    } catch {
      // The engine is gone, and the first error says why.
    }
    throw error;
  }
  return handle;
}

/** A value as text. Containers have none. */
function textOf(value: Value | undefined): string | undefined {
  if (typeof value === "object" && value !== null) return "t" in value ? value.t : "n" in value ? nameText(value.n) : undefined;
  return value === undefined || value === null ? undefined : String(value);
}

/** A copy of another document. `users` counts the calls that work with it now. */
interface Guest {
  version: number;
  handle: bigint;
  users: number;
}

export class Core {
  readonly engine: Engine;
  readonly handle: bigint;
  readonly limits: EngineLimits & { input: number };
  readonly module: WebAssembly.Module;
  /** Goes up with every change. */
  version = 0;
  lock: EncryptOptions | undefined;
  /** Copies of other documents in this engine, for `stamp` and `append`. */
  readonly #guests = new Map<Core, Guest>();
  #changing = false;
  #spoiled: { cause: unknown } | undefined;
  #pages: number[] | undefined;
  #places: Map<number, number> | undefined;
  #labels: { version: number; list: string[] } | undefined;

  constructor(module: WebAssembly.Module, engine: Engine, handle: bigint, limits: EngineLimits & { input: number }) {
    this.module = module;
    this.engine = engine;
    this.handle = handle;
    this.limits = limits;
  }

  static start(module: WebAssembly.Module, limits: EngineLimits & { input: number }, open: (engine: Engine) => bigint): Core {
    const engine = new Engine(module, limits);
    return new Core(module, engine, engine.spend(() => open(engine)), limits);
  }

  /** Reads something. */
  json<T>(name: string, ...args: Arg[]): T {
    return this.engine.spend(() => {
      this.engine.call(name, this.handle, ...args);
      return this.engine.json<T>(this.handle);
    });
  }

  text(name: string, ...args: Arg[]): string {
    return this.engine.spend(() => {
      this.engine.call(name, this.handle, ...args);
      return this.engine.text(this.handle);
    });
  }

  bytes(name: string, ...args: Arg[]): Uint8Array<ArrayBuffer> {
    return this.engine.spend(() => {
      this.engine.call(name, this.handle, ...args);
      return this.engine.bytes(this.handle);
    });
  }

  /** Changes something. */
  change(name: string, ...args: Arg[]): string {
    this.version++;
    return this.text(name, ...args);
  }

  /**
   * Runs a change of the document, and takes everything back when it fails half way. A change inside another one is part of it.
   * `undone` is called after that.
   */
  atomic<T>(change: () => T, undone: () => void): T {
    if (this.#changing) {
      // A change from within a progress function. There is one way back for both, so if this one fails, all of it does.
      try {
        return change();
      } catch (e) {
        this.#spoiled ??= { cause: e };
        throw e;
      }
    }
    return this.engine.spend(() => {
      this.engine.callText("begin_change", this.handle);
      this.#changing = true;
      const { lock } = this;
      let keep = 0;
      try {
        const result = change();
        if (this.#spoiled) throw this.#spoiled.cause;
        keep = 1;
        return result;
      } finally {
        this.#changing = false;
        this.#spoiled = undefined;
        // After a trap or a close there is no document to take back.
        if (this.engine.usable) {
          this.engine.callText("end_change", this.handle, keep);
          if (!keep) {
            this.lock = lock;
            this.version++;
            this.pagesChanged();
            undone();
          }
        }
      }
    });
  }

  /** Object numbers of the pages, in order. */
  get pages(): readonly number[] {
    this.engine.check();
    this.#pages ??= this.json<number[]>("pages");
    return this.#pages;
  }

  /** Must follow every change of the page list. */
  pagesChanged(): void {
    this.#pages = undefined;
    this.#places = undefined;
  }

  indexOf(page: number): number {
    const pages = this.pages;
    this.#places ??= new Map(pages.map((num, i) => [num, i]));
    return this.#places.get(page) ?? -1;
  }

  /** What viewers show as page numbers. */
  get labels(): readonly string[] {
    if (this.#labels?.version !== this.version) this.#labels = { version: this.version, list: this.json<string[]>("labels") };
    return this.#labels.list;
  }

  /** Checks page numbers and gives them as a list. */
  select(selection: PageSelection | undefined): number[] {
    const count = this.pages.length;
    if (selection === undefined) return Array.from({ length: count }, (_, i) => i);
    if (typeof selection !== "number" && (selection === null || typeof selection === "string" || typeof selection?.[Symbol.iterator] !== "function")) {
      throw new ArgumentError("pages must be a page number or a list of page numbers; pageRange() reads text such as \"1-3\"");
    }
    const list = typeof selection === "number" ? [selection] : [...selection];
    for (const i of list) {
      if (!Number.isInteger(i) || i < 0 || i >= count) throw new ArgumentError(`there is no page ${i}: the document has ${count} pages, and they count from 0`);
    }
    return list;
  }

  /** The value at a path in an object; object 0 is the trailer. */
  value<T = Value>(object: number, path: string): T | undefined {
    const raw = this.text("get", object, path, 1);
    return raw === "" ? undefined : (JSON.parse(raw) as T);
  }

  /** The entries of a dictionary that hold text, with the ones that are stored elsewhere followed. */
  texts(object: number, path: string): [string, string][] {
    return this.engine.spend(() => {
      const entries = this.value<{ d?: [string, Value][] }>(object, path)?.d ?? [];
      const out: [string, string][] = [];
      for (const [name, value] of entries) {
        const text = textOf(typeof value === "object" && value !== null && "r" in value ? this.value(value.r[0], "") : value);
        if (text !== undefined) out.push([name, text]);
        this.engine.take(0, MOST_ENTRIES);
      }
      return out;
    });
  }

  /**
   * Runs something with a copy of another document inside this engine. One call can then use both. The copy is kept while neither changes,
   * so a logo that is stamped a hundred times is copied once.
   */
  withGuest<T>(other: Core, use: (handle: bigint) => T): T {
    let guest = this.#guests.get(other);
    if (guest?.version !== other.version) {
      if (guest) this.#dismiss(other, guest);
      const version = other.version;
      const handle = other.engine.spend(() => {
        other.engine.call("save", other.handle, 0, "", "", 0n, "");
        return this.engine.openFrom(other.engine, other.handle);
      });
      guest = { version, handle, users: 0 };
      for (const [core, old] of this.#guests) {
        if (this.#guests.size < 4) break;
        this.#dismiss(core, old);
      }
      this.#guests.set(other, guest);
    }
    guest.users++;
    try {
      return use(guest.handle);
    } finally {
      guest.users--;
      if (this.#guests.get(other) !== guest) this.#drop(guest);
    }
  }

  #dismiss(core: Core, guest: Guest): void {
    this.#guests.delete(core);
    this.#drop(guest);
  }

  /** A callback can bring in other documents while a call still works with this one. Then the end of that call drops it. */
  #drop(guest: Guest): void {
    if (guest.users === 0 && this.engine.usable) this.engine.drop(guest.handle);
  }

  close(): void {
    this.engine.close();
    this.#guests.clear();
  }
}
