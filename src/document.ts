import { Core, type RawInfo, type Value, asBytes, fillLimits, openIn, readInput } from "./core.js";
import type { Engine } from "./engine.js";
import { ArgumentError, PdfError } from "./errors.js";
import { type Matrix, boundsOf, chain, invert, placeAt, toDisplay, turn, zoom } from "./geometry.js";
import { getModule } from "./loader.js";
import { nameText, parseDate, pdfDate, pdfName, pdfString } from "./syntax.js";
import type {
  AppendOptions, Attachment, Bookmark, CleanOptions, Color, DocumentInfo, EncryptOptions, FieldValue, Finding, FormField, HighlightOptions,
  ImageFile, LabelFont, LabelOptions, Limits, Metadata, MetadataChanges, NewBookmark, OpenOptions, PageImage, PageSelection, Permissions,
  PdfInput, PlaceOptions, Progress, Rect, SaveOptions, SearchHit, SearchOptions, StampOptions, TextOptions, Word,
} from "./types.js";

const PERMISSION_BITS: readonly [keyof Permissions, number][] = [
  ["print", 1 << 2], ["modify", 1 << 3], ["copy", 1 << 4], ["annotate", 1 << 5],
  ["fillForms", 1 << 8], ["accessibility", 1 << 9], ["assemble", 1 << 10], ["printHighQuality", 1 << 11],
];

const FONTS: readonly LabelFont[] = [
  "Helvetica", "Helvetica-Bold", "Times-Roman", "Times-Bold", "Times-Italic", "Times-BoldItalic", "Courier", "Courier-Bold", "Helvetica-Oblique",
];

const INFO_KEYS = {
  title: "Title", author: "Author", subject: "Subject", keywords: "Keywords", creator: "Creator", producer: "Producer",
  created: "CreationDate", modified: "ModDate",
} as const;

const FIELD_TYPES: Record<string, FormField["type"]> = { Tx: "text", Ch: "choice", Sig: "signature" };
const RADIO = 1 << 15;
const PUSH_BUTTON = 1 << 16;

const IMAGE_TYPES: Record<string, string> = { jpg: "image/jpeg", jp2: "image/jp2", png: "image/png", tif: "image/tiff" };

/** One source of `PDF.merge`, with options of its own. */
export interface MergePart extends Omit<AppendOptions, "at"> {
  file: PdfInput | PDF;
}

/**
 * A PDF document.
 *
 * Only opening is asynchronous. Everything else runs at once and returns its result. A long document can keep the thread busy for a
 * while, so use a Web Worker in a browser when that matters.
 */
export class PDF {
  readonly #core: Core;
  readonly #made = new Map<number, Page>();

  private constructor(core: Core) {
    this.#core = core;
  }

  // ---- Opening -------------------------------------------------------------------------------

  /** Opens a file. Encrypted files need `password`, unless they open without one. The input is not changed. */
  static async open(input: PdfInput, options: OpenOptions = {}): Promise<PDF> {
    const limits = fillLimits(options.limits);
    const [module, pieces] = await Promise.all([getModule(), readInput(input, limits.input)]);
    return new PDF(Core.start(module, limits, (engine) => openIn(engine, pieces, options.password)));
  }

  /** Makes a document without pages. */
  static async create(options: { limits?: Limits } = {}): Promise<PDF> {
    const module = await getModule();
    return new PDF(Core.start(module, fillLimits(options.limits), (engine) => engine.create()));
  }

  /** Puts documents one after the other into a new one. */
  static async merge(
    parts: Iterable<PdfInput | PDF | MergePart>,
    options: { limits?: Limits; onProgress?: Progress } = {},
  ): Promise<PDF> {
    const list = [...parts];
    const out = await PDF.create(options);
    try {
      for (const [i, part] of list.entries()) {
        const { file, ...how } = typeof part === "object" && part !== null && "file" in part ? part : { file: part };
        out.append(file instanceof PDF ? file : await collect(file, out.#core.limits.input), how);
        options.onProgress?.(i + 1, list.length);
      }
    } catch (error) {
      out.close();
      throw error;
    }
    return out;
  }

  // ---- Reading -------------------------------------------------------------------------------

  get pageCount(): number {
    return this.#core.pages.length;
  }

  /** Every page, in order. The list is a copy; use `reorder`, `remove` and `append` to change the document. */
  get pages(): Page[] {
    return this.#core.pages.map((num) => this.#page(num));
  }

  /** Page `index`, counted from 0. */
  page(index: number): Page {
    const [i] = this.#core.select(index) as [number];
    return this.#page(this.#core.pages[i] as number);
  }

  info(): DocumentInfo {
    const raw = this.#core.json<RawInfo>("info");
    return {
      version: raw.version,
      pageCount: raw.pages,
      objectCount: raw.objects,
      encrypted: raw.encrypted,
      encryption: raw.method,
      access: raw.access === 2 ? "owner" : raw.access === 1 ? "user" : "none",
      permissions: Object.fromEntries(PERMISSION_BITS.map(([name, bit]) => [name, !raw.encrypted || (raw.permissions & bit) !== 0])) as unknown as Permissions,
      warnings: raw.warnings,
    };
  }

  /** The text of the pages, in the order in which it is drawn. */
  text(options: TextOptions & { pages?: PageSelection; separator?: string; onProgress?: Progress } = {}): string {
    const nums = this.#nums(options.pages);
    const out: string[] = [];
    this.#core.engine.spend(() => {
      for (const [i, num] of nums.entries()) {
        out.push(this.#core.engine.callText("text", this.#core.handle, num, options.layout ? 1 : 0));
        options.onProgress?.(i + 1, nums.length);
      }
    });
    return out.join(options.separator ?? "\n\n");
  }

  /** Finds text. Upper and lower case count as the same, and white space matches any white space, line ends included. */
  search(query: string, options: SearchOptions = {}): SearchHit[] {
    if (typeof query !== "string") throw new ArgumentError("the search text must be a string");
    const limit = options.limit ?? 1000;
    if (!(limit >= 0)) throw new ArgumentError("limit must not be negative");
    const pages = this.#core.select(options.pages);
    const { engine, handle } = this.#core;
    const hits: SearchHit[] = [];
    engine.spend(() => {
      for (const [i, page] of pages.entries()) {
        if (hits.length >= limit) break;
        const most = BigInt(Math.min(Math.ceil(limit - hits.length), Number.MAX_SAFE_INTEGER));
        const found = JSON.parse(engine.callText("search", handle, query, BigInt(page), BigInt(page + 1), most, options.matchCase ? 1 : 0)) as
          { page: number; text: string; rects: number[][] }[];
        for (const hit of found) hits.push({ page: hit.page, text: hit.text, rects: hit.rects.map(rectOf) });
        options.onProgress?.(i + 1, pages.length);
      }
    });
    return hits;
  }

  metadata(): Metadata {
    const out: Partial<Metadata> = {};
    const custom: [string, string][] = [];
    const known = new Map<string, keyof typeof INFO_KEYS>(Object.entries(INFO_KEYS).map(([ours, pdf]) => [pdf, ours as keyof typeof INFO_KEYS]));
    for (const [name] of this.#infoEntries()) {
      const text = textOf(this.#core.value(0, `Info/${name}`));
      if (text === undefined) continue;
      const key = known.get(name);
      if (key === "created" || key === "modified") {
        const date = parseDate(text);
        if (date) out[key] = date;
      } else if (key) out[key] = text;
      else custom.push([nameText(name), text]);
    }
    // `fromEntries` makes plain properties, whatever the names are.
    return { ...out, custom: Object.fromEntries(custom) };
  }

  /** The XMP metadata as it is in the file: XML, or `null`. */
  xmp(): string | null {
    const at = this.#core.value<{ at?: [number, string] }>(0, "Root/Metadata")?.at;
    if (!at || at[1] !== "") return null;
    return new TextDecoder().decode(this.#core.bytes("data", at[0], 1));
  }

  bookmarks(): Bookmark[] {
    const raw = this.#core.json<
      { num: number; level: number; title: string; target: { page: number }; uri: string; bold: boolean; italic: boolean; open: boolean }[]
    >("outline");
    const top: Bookmark[] = [];
    const above: Bookmark[] = [];
    for (const m of raw) {
      const mark: Bookmark = {
        title: m.title, page: m.target.page < 0 ? null : m.target.page, url: m.uri || null, bold: m.bold, italic: m.italic, open: m.open,
        children: [], id: m.num,
      };
      above.length = Math.min(above.length, m.level);
      (above.at(-1)?.children ?? top).push(mark);
      above.push(mark);
    }
    return top;
  }

  attachments(): Attachment[] {
    return this.#core.json<{ name: string; num: number; size: number; description: string }[]>("attachments").map((a) => ({
      name: a.name,
      description: a.description,
      size: a.size < 0 ? null : a.size,
      data: () => this.#core.bytes("data", a.num, 1),
    }));
  }

  fields(): FormField[] {
    return this.#core.json<
      {
        name: string; kind: string; value: string | null; values: string[]; default: string | null; flags: number;
        options: { value: string; label: string }[]; states: string[]; pages: number[]; tooltip: string;
      }[]
    >("fields").map((f) => {
      const type = FIELD_TYPES[f.kind] ?? (f.flags & PUSH_BUTTON ? "button" : f.flags & RADIO ? "radio" : "checkbox");
      return {
        name: f.name,
        type,
        value: f.value,
        values: f.values.length > 0 || f.value === null ? f.values : [f.value],
        defaultValue: f.default,
        options: f.options,
        states: f.states,
        pages: [...new Set(f.pages.filter((p) => p >= 0))],
        tooltip: f.tooltip,
        readOnly: (f.flags & 1) !== 0,
        required: (f.flags & 2) !== 0,
        multiline: type === "text" && (f.flags & (1 << 12)) !== 0,
        password: type === "text" && (f.flags & (1 << 13)) !== 0,
        multiple: type === "choice" && (f.flags & (1 << 21)) !== 0,
      };
    });
  }

  /** Lists scripts, links, attached files and other things a PDF can hold besides pages. */
  audit(): Finding[] {
    return this.#core.json<{ severity: Finding["severity"]; kind: string; num: number; detail: string }[]>("audit")
      .map((f) => ({ severity: f.severity, kind: f.kind, object: f.num, detail: f.detail }));
  }

  // ---- Changing pages ------------------------------------------------------------------------

  /**
   * Copies pages of another document into this one, with links, form fields and bookmarks. The source is a `PDF`, or the bytes of a file.
   * Returns the new pages.
   */
  append(source: PDF | Uint8Array | ArrayBuffer | ArrayBufferView | readonly Uint8Array[], options: AppendOptions = {}): Page[] {
    const core = this.#core;
    const count = core.pages.length;
    const at = options.at ?? count;
    if (!Number.isInteger(at) || at < 0 || at > count) throw new ArgumentError(`cannot insert at ${at}: the document has ${count} pages`);
    const made = this.#withSource(source, options.password, (handle, pages) => {
      const list = selectFrom(options.pages, pages.length);
      if (list.length === 0) return [];
      const flags = (options.bookmarks === false ? 0 : 1) | (options.title === undefined ? 0 : 2);
      return JSON.parse(
        core.engine.callText("append", core.handle, handle, BigUint64Array.from(list, BigInt), BigInt(at), options.title ?? "", flags),
      ) as number[];
    });
    core.pagesChanged();
    return made.map((num) => this.#page(num));
  }

  /** Adds an empty page. The size is in points; A4 is 595 by 842. Default: at the end. */
  addBlankPage(size: { width: number; height: number }, at?: number): Page {
    const count = this.pageCount;
    const to = at ?? count;
    if (!Number.isInteger(to) || to < 0 || to > count) throw new ArgumentError(`cannot insert at ${to}: the document has ${count} pages`);
    const num = Number(this.#core.change("add_blank", BigInt(to), size.width, size.height));
    this.#core.pagesChanged();
    return this.#page(num);
  }

  /** Copies pages into a new document, in the given order. */
  extract(pages: PageSelection): PDF {
    const core = this.#core;
    const list = core.select(pages);
    const out = new PDF(Core.start(core.module, core.limits, (engine) => engine.create()));
    try {
      out.append(this, { pages: list });
      const info = this.#core.value<{ at?: unknown }>(0, "Info");
      if (info?.at) out.setMetadata(this.metadata());
    } catch (error) {
      out.close();
      throw error;
    }
    return out;
  }

  /**
   * Cuts the document into new ones. Give a number of pages for each part, or the page numbers at which a new part starts.
   * The parts are made one at a time, so you can save and close each before the next.
   */
  *split(by: number | readonly number[] = 1): Generator<PDF, void, undefined> {
    const count = this.pageCount;
    let starts: number[];
    if (typeof by === "number") {
      if (!Number.isInteger(by) || by < 1) throw new ArgumentError("a part needs at least one page");
      starts = Array.from({ length: Math.ceil(count / by) }, (_, i) => i * by);
    } else {
      starts = [...new Set([0, ...this.#core.select(by)])].sort((a, b) => a - b);
      if (count === 0) starts = [];
    }
    for (const [i, start] of starts.entries()) {
      const end = starts[i + 1] ?? count;
      yield this.extract(Array.from({ length: end - start }, (_, k) => start + k));
    }
  }

  /** Puts the pages into a new order. `order` holds every current page number once. */
  reorder(order: Iterable<number>): void {
    const list = this.#core.select(order);
    if (list.length !== this.pageCount || new Set(list).size !== list.length) {
      throw new ArgumentError("the new order must hold every page once; use remove() or extract() to leave pages out");
    }
    this.#setPages(list);
  }

  /** Moves one page. */
  movePage(from: number, to: number): void {
    const list = this.#core.select(undefined);
    this.#core.select([from, to]);
    list.splice(to, 0, ...list.splice(from, 1));
    this.#setPages(list);
  }

  /** Takes pages out. */
  remove(pages: PageSelection): void {
    const gone = new Set(this.#core.select(pages));
    this.#setPages(this.#core.select(undefined).filter((i) => !gone.has(i)));
  }

  /** Turns pages clockwise by a multiple of 90 degrees, on top of the turn they have. */
  rotate(degrees: number, pages?: PageSelection): void {
    if (!Number.isInteger(degrees) || degrees % 90 !== 0) throw new ArgumentError("pages turn by multiples of 90 degrees");
    for (const num of this.#nums(pages)) {
      const page = this.#page(num);
      this.#core.change("set", num, "Rotate", String((((page.rotation + degrees) % 360) + 360) % 360));
    }
  }

  /**
   * Draws a page of another document onto pages of this one: a letterhead, a logo or a watermark. The page is drawn as it is displayed,
   * so a rotated page needs no extra care.
   */
  stamp(source: PDF | Uint8Array | ArrayBuffer | ArrayBufferView | readonly Uint8Array[], options: StampOptions = {}): void {
    const core = this.#core;
    const nums = this.#nums(options.pages);
    const opacity = opacityOf(options);
    const scale = options.scale ?? 1;
    if (scale !== "fit" && !(scale > 0)) throw new ArgumentError("scale must be a number above 0, or \"fit\"");
    const own = source === this;
    const draw = (handle: bigint, pages: readonly number[]): void => {
      const [from] = selectFrom(options.sourcePage ?? 0, pages.length) as [number];
      const page = pages[from] as number;
      const box = rectOf(JSON.parse(core.engine.callText("box", handle, page, "CropBox")));
      const upright = toDisplay(box, rotationIn(core, handle, page));
      const shape = boundsOf(box, upright);
      for (const [i, num] of nums.entries()) {
        const target = this.#page(num);
        const { width, height } = target;
        const size = scale === "fit" ? Math.min(width / (shape.x1 - shape.x0), height / (shape.y1 - shape.y0)) : scale;
        const formed = chain(zoom(size), turn(options.rotate ?? 0));
        const m = chain(
          upright, formed, placeAt(boundsOf(shape, formed), { width, height }, options.position ?? "center", options.margin ?? 0),
          invert(target.displayMatrix()),
        );
        core.engine.callText("stamp", core.handle, num, handle, page, Float64Array.from([...m, opacity]), options.under ? 0 : 1);
        options.onProgress?.(i + 1, nums.length);
      }
    };
    if (own) {
      core.version++;
      core.engine.spend(() => draw(core.handle, core.pages));
    } else this.#withSource(source, options.password, draw);
  }

  /**
   * Writes a line of text on pages: a watermark, a page number or a date. Give a function to write something else on each page.
   *
   * The standard fonts only have Western European characters. Others, such as Arabic or Chinese, are an `ArgumentError`. For those, make a
   * page with the text elsewhere and use `stamp`.
   */
  label(text: string | ((page: Page, index: number) => string), options: LabelOptions = {}): void {
    const core = this.#core;
    const nums = this.#nums(options.pages);
    const font = FONTS.indexOf(options.font ?? "Helvetica");
    if (font < 0) throw new ArgumentError(`there is no standard font "${String(options.font)}"; the choice is ${FONTS.join(", ")}`);
    const size = options.size ?? 12;
    if (!(size > 0)) throw new ArgumentError("the font size must be above 0");
    const color = colorOf(options.color ?? [0, 0, 0]);
    const opacity = opacityOf(options);
    // Every text is checked before the first page changes.
    const lines = nums.map((num) => {
      const line = typeof text === "function" ? text(this.#page(num), core.indexOf(num)) : text;
      if (typeof line !== "string") throw new ArgumentError("the text of a label must be a string");
      if (/[\r\n]/.test(line)) throw new ArgumentError("a label is one line; call label() again for the next one");
      return line;
    });
    const widths = new Map<string, number>();
    core.engine.spend(() => {
      for (const line of new Set(lines)) {
        widths.set(line, (JSON.parse(core.engine.callText("label_width", core.handle, line, BigInt(font))) as [number])[0]);
      }
      core.version++;
      for (const [i, num] of nums.entries()) {
        const line = lines[i] as string;
        const page = this.#page(num);
        // From the bottom of a `g` to the top of a capital, so that text looks centred.
        const shape = { x0: 0, y0: -0.21 * size, x1: (widths.get(line) as number) * size, y1: 0.72 * size };
        const turned = turn(options.rotate ?? 0);
        const m = chain(
          zoom(size), turned, placeAt(boundsOf(shape, turned), page, options.position ?? "bottom", options.margin ?? 36),
          invert(page.displayMatrix()),
        );
        if (line !== "") {
          core.engine.callText("label", core.handle, num, line, BigInt(font), Float64Array.from([...color, opacity, ...m]), options.under ? 0 : 1);
        }
        options.onProgress?.(i + 1, nums.length);
      }
    });
  }

  // ---- Changing the document -----------------------------------------------------------------

  /**
   * Changes the metadata. A viewer may prefer the XMP copy of these values, which would now be out of date. So the XMP metadata is removed,
   * unless you set `keepXmp`.
   */
  setMetadata(changes: MetadataChanges, options: { keepXmp?: boolean } = {}): void {
    const core = this.#core;
    const list: [string, string | null][] = [];
    for (const [ours, pdf] of Object.entries(INFO_KEYS) as [keyof typeof INFO_KEYS, string][]) {
      const value = changes[ours];
      if (value === undefined) continue;
      if (value !== null && (ours === "created" || ours === "modified")) {
        if (!(value instanceof Date) || Number.isNaN(value.getTime())) throw new ArgumentError(`${ours} must be a valid Date`);
        list.push([pdf, pdfDate(value)]);
      } else if (value === null || typeof value === "string") list.push([pdf, value as string | null]);
      else throw new ArgumentError(`${ours} must be a string`);
    }
    for (const [name, value] of Object.entries(changes.custom ?? {})) {
      if (name === "") throw new ArgumentError("a metadata entry needs a name");
      if (value !== null && typeof value !== "string") throw new ArgumentError(`the metadata entry ${name} must be a string`);
      list.push([pdfName(name), value]);
    }
    if (list.length === 0) return;
    let info = core.value<{ at?: [number, string] }>(0, "Info")?.at;
    if (!info || info[1] !== "" || info[0] === 0) {
      const entries = this.#infoEntries();
      const num = Number(core.change("add", "<<>>"));
      for (const [name] of entries) {
        const text = textOf(core.value(0, `Info/${name}`));
        if (text !== undefined) core.change("set", num, name, pdfString(text));
      }
      core.change("set", 0, "Info", `${num} 0 R`);
      info = [num, ""];
    }
    const has = new Set(this.#infoEntries().map(([name]) => name));
    for (const [name, value] of list) {
      if (value !== null) core.change("set", info[0], name, pdfString(value));
      else if (has.has(name)) core.change("remove", info[0], name);
    }
    if (!options.keepXmp && core.value(0, "Root/Metadata") !== undefined) core.change("remove", this.#root(), "Metadata");
  }

  /** Adds a bookmark at the end of its level and returns its `id`. */
  addBookmark(title: string, target: NewBookmark = {}): number {
    if (target.page !== undefined && target.url !== undefined) throw new ArgumentError("a bookmark leads to a page or to a web address, not to both");
    const dest = target.page === undefined ? "" : `[${this.page(target.page).object} 0 R /Fit]`;
    const flags = (target.italic ? 1 : 0) | (target.bold ? 2 : 0) | (target.open === false ? 0 : 4);
    return Number(this.#core.change("add_outline", target.parent ?? 0, title, dest, target.url ?? "", new Float64Array(3), flags));
  }

  /** Removes every bookmark. */
  removeBookmarks(): void {
    if (this.#core.value(0, "Root/Outlines") !== undefined) this.#core.change("remove", this.#root(), "Outlines");
  }

  attach(name: string, data: Uint8Array | ArrayBuffer | ArrayBufferView | string, options: { type?: string; description?: string } = {}): void {
    if (name === "") throw new ArgumentError("an attachment needs a name");
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : asBytes(data);
    if (!bytes) throw new ArgumentError("the content of an attachment must be bytes or text");
    this.#core.change("attach", name, bytes, options.type ?? "", options.description ?? "");
  }

  /**
   * Fills in form fields by name. The last part of a name is enough when it is unique. `true` and `false` set check boxes.
   * Every name is checked before the first field changes. With `flatten`, the values become part of the page and nobody can change them.
   */
  fill(values: Record<string, FieldValue>, options: { flatten?: boolean } = {}): void {
    const fields = this.fields();
    const todo = Object.entries(values).map(([name, value]) => {
      const exact = fields.filter((f) => f.name === name);
      const hits = exact.length > 0 ? exact : fields.filter((f) => f.name.endsWith(`.${name}`));
      const [field] = hits;
      if (!field) throw new ArgumentError(`there is no form field "${name}"${fields.length ? `; the document has: ${listOf(fields.map((f) => f.name))}` : ""}`);
      if (exact.length === 0 && hits.length > 1) throw new ArgumentError(`several form fields end in "${name}"; use the full name`);
      return [field.name, JSON.stringify(valuesFor(field, value))] as const;
    });
    for (const [name, list] of todo) this.#core.change("fill", name, list, 1);
    if (options.flatten) this.flatten();
  }

  /** Makes form fields part of the page, and removes the form. With `annotations`, notes, stamps and highlights too, but no links. */
  flatten(options: { annotations?: boolean } = {}): void {
    if (options.annotations) for (const num of this.#core.pages) this.#core.change("flatten", num, 1);
    this.#core.change("flatten", 0, 0);
  }

  /**
   * Removes active content: scripts, actions that start programs or send data, attached files and multimedia. Returns what was removed.
   *
   * This lowers the risk of opening a file. It does not make a file safe: an image or font that attacks a bug in a viewer stays.
   */
  clean(options: CleanOptions = {}): { kind: string; count: number }[] {
    const on = (value: boolean | undefined, or: boolean, bit: number): number => ((value ?? or) ? bit : 0);
    const what = on(options.scripts, true, 1) | on(options.actions, true, 2) | on(options.files, true, 4) | on(options.media, true, 8)
      | on(options.links, false, 16) | on(options.metadata, false, 32);
    const removed = JSON.parse(this.#core.change("sanitize", what)) as { kind: string; count: number }[];
    this.#core.pagesChanged();
    return removed;
  }

  /**
   * Encrypts the file with AES-256 when it is saved.
   *
   * Nobody independent has audited the encryption code, and its timing depends on the data. Do not use it where an attacker can measure
   * how long it takes.
   */
  encrypt(options: EncryptOptions): void {
    this.#core.engine.check();
    const user = options.userPassword ?? "";
    const owner = options.ownerPassword ?? "";
    if (user === "" && owner === "") throw new ArgumentError("encryption needs a user password, an owner password or both");
    const limits = Object.values(options.permissions ?? {}).includes(false);
    if (limits && (owner === "" || owner === user)) {
      throw new ArgumentError("permissions need an owner password that differs from the user password, or everyone can change them");
    }
    for (const password of [user, owner]) {
      if (passwordBytes(password).length > 127) throw new ArgumentError("a password can have 127 bytes at most");
    }
    getRandom(new Uint8Array(1));
    this.#core.lock = { ...options };
  }

  /**
   * Takes back `encrypt`. A file that was encrypted when you opened it is saved without encryption unless you call `encrypt`, so you do
   * not need this for that.
   */
  decrypt(): void {
    this.#core.engine.check();
    this.#core.lock = undefined;
  }

  // ---- Saving --------------------------------------------------------------------------------

  /** The finished file. Objects that nothing uses are left out. */
  save(options: SaveOptions = {}): Uint8Array<ArrayBuffer> {
    const core = this.#core;
    if (options.dedupe) core.change("dedupe");
    const lock = core.lock;
    const compact = options.compact === false ? 0 : 1;
    if (!lock) return core.bytes("save", compact, "", "", 0n, "");
    const user = lock.userPassword ?? "";
    // Without an owner password, whoever can open the file owns it.
    const owner = lock.ownerPassword || user;
    let bits = 0xfffff0c0 | 0;
    for (const [name, bit] of PERMISSION_BITS) if (lock.permissions?.[name] !== false) bits |= bit;
    const seed = getRandom(new Uint8Array(32));
    return core.bytes("save", compact | 2, passwordBytes(user), passwordBytes(owner), BigInt(bits), seed);
  }

  /** Frees the memory now. Without it, the garbage collector does so later. Calling it twice is fine. */
  close(): void {
    this.#core.close();
    this.#made.clear();
  }

  /** For `using doc = await PDF.open(...)`. */
  [Symbol.dispose](): void {
    this.close();
  }

  get closed(): boolean {
    return this.#core.engine.closed;
  }

  // ---- Inside --------------------------------------------------------------------------------

  #page(num: number): Page {
    let page = this.#made.get(num);
    if (!page) {
      page = new Page(this, this.#core, num);
      this.#made.set(num, page);
    }
    return page;
  }

  #nums(pages: PageSelection | undefined): number[] {
    return this.#core.select(pages).map((i) => this.#core.pages[i] as number);
  }

  #setPages(order: readonly number[]): void {
    const list = Uint32Array.from(order, (i) => this.#core.pages[i] as number);
    this.#core.change("set_pages", list);
    this.#core.pagesChanged();
  }

  #root(): number {
    const at = this.#core.value<{ at: [number, string] }>(0, "Root")?.at;
    if (!at) throw new PdfError("the document has no catalog", "invalid");
    return at[0];
  }

  #infoEntries(): [string, Value][] {
    return this.#core.value<{ d?: [string, Value][] }>(0, "Info")?.d ?? [];
  }

  /** Runs something that needs another document, with that document inside this engine. */
  #withSource<T>(
    source: PDF | Uint8Array | ArrayBuffer | ArrayBufferView | readonly Uint8Array[],
    password: OpenOptions["password"],
    use: (handle: bigint, pages: readonly number[]) => T,
  ): T {
    const core = this.#core;
    return core.engine.spend(() => {
      if (source instanceof PDF) {
        const handle = core.guest(source.#core);
        core.version++;
        return use(handle, pagesIn(core.engine, handle));
      }
      const pieces = Array.isArray(source) ? (source as readonly Uint8Array[]) : [asBytes(source)];
      if (!pieces.every((p) => p instanceof Uint8Array)) throw new ArgumentError("the source must be a PDF or the bytes of a file");
      const handle = openIn(core.engine, pieces as Uint8Array[], password);
      core.version++;
      try {
        return use(handle, pagesIn(core.engine, handle));
      } finally {
        if (core.engine.usable) core.engine.drop(handle);
      }
    });
  }
}

// Runtimes without `Symbol.dispose` get the name that compilers fall back to for `using`.
if (!Symbol.dispose) Object.defineProperty(PDF.prototype, Symbol.for("Symbol.dispose"), { value: PDF.prototype.close });

/** One page of a document. It stays the same page when others are added, moved or removed. */
export class Page {
  readonly #core: Core;
  readonly #num: number;
  /** The document it belongs to. */
  readonly document: PDF;

  /** @internal */
  constructor(document: PDF, core: Core, num: number) {
    this.document = document;
    this.#core = core;
    this.#num = num;
  }

  /** Page number from 0, or -1 after the page was removed. */
  get index(): number {
    return this.#core.indexOf(this.#num);
  }

  /** Number of the page object in the file. */
  get object(): number {
    return this.#num;
  }

  /** What a viewer shows as page number, such as `iv` or `A-3`. */
  get label(): string {
    return this.#core.json<string[]>("labels")[this.index] ?? "";
  }

  /** Clockwise turn: 0, 90, 180 or 270. */
  get rotation(): 0 | 90 | 180 | 270 {
    return rotationIn(this.#core, this.#core.handle, this.#here()) as 0 | 90 | 180 | 270;
  }

  /** Width in points of the page as it is displayed. */
  get width(): number {
    const b = this.box();
    return this.rotation % 180 === 0 ? b.x1 - b.x0 : b.y1 - b.y0;
  }

  /** Height in points of the page as it is displayed. */
  get height(): number {
    const b = this.box();
    return this.rotation % 180 === 0 ? b.y1 - b.y0 : b.x1 - b.x0;
  }

  /** One of the page boxes. `crop` is the part that viewers show. */
  box(kind: "crop" | "media" | "trim" | "bleed" | "art" = "crop"): Rect {
    const key = { crop: "CropBox", media: "MediaBox", trim: "TrimBox", bleed: "BleedBox", art: "ArtBox" }[kind];
    if (!key) throw new ArgumentError(`there is no page box "${String(kind)}"`);
    return rectOf(this.#core.json<number[]>("box", this.#here(), key));
  }

  /** Sets the part of the page that viewers show. What is outside stays in the file. */
  crop(box: Rect): void {
    const list = [box.x0, box.y0, box.x1, box.y1];
    if (!list.every(Number.isFinite) || !(box.x1 > box.x0) || !(box.y1 > box.y0)) throw new ArgumentError("a crop box needs x0 below x1 and y0 below y1");
    this.#core.change("set", this.#here(), "CropBox", `[${list.map((v) => v.toFixed(4)).join(" ")}]`);
  }

  text(options: TextOptions = {}): string {
    return this.#core.text("text", this.#here(), options.layout ? 1 : 0);
  }

  /** The words with their boxes, in drawing order. */
  words(): Word[] {
    const raw = this.#core.json<{
      fonts: string[];
      words: { text: string; x0: number; y0: number; x1: number; y1: number; size: number; line: number; font: number; ux: number; uy: number }[];
    }>("words", this.#here());
    return raw.words.map((w) => ({
      text: w.text, rect: { x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1 }, size: w.size, font: raw.fonts[w.font] ?? "", line: w.line,
      angle: Math.round((Math.atan2(w.uy, w.ux) * 1800) / Math.PI) / 10 || 0,
    }));
  }

  search(query: string, options: Omit<SearchOptions, "pages" | "onProgress"> = {}): SearchHit[] {
    this.#here();
    return this.document.search(query, { ...options, pages: this.index });
  }

  images(): PageImage[] {
    const page = this.#here();
    let inline = 0;
    return this.#core.json<{ name: string; num: number; width: number; height: number; filter: string }[]>("images", page).map((raw) => {
      const index = raw.num === 0 ? inline++ : 0;
      return { name: raw.name, width: raw.width, height: raw.height, filter: raw.filter, file: () => imageFile(this.#core.bytes("image", page, raw.num, BigInt(index))) };
    });
  }

  /** Turns the page clockwise by a multiple of 90 degrees, on top of the turn it has. */
  rotate(degrees: number): void {
    this.#here();
    this.document.rotate(degrees, this.index);
  }

  /** Marks places on the page, such as the `rects` of a search hit. */
  highlight(rects: Rect | readonly Rect[], options: HighlightOptions = {}): void {
    const list = Array.isArray(rects) ? (rects as readonly Rect[]) : [rects as Rect];
    const boxes = Float64Array.from(list.flatMap((r) => [r.x0, r.y0, r.x1, r.y1]));
    this.#core.change("highlight", this.#here(), boxes, Float64Array.from(colorOf(options.color ?? [1, 0.92, 0.23])), options.note ?? "");
  }

  /**
   * Deletes all text, all images or both from the page, for good. It covers the content of the page, not its annotations.
   * There is no way to remove a single area: do not use this to black out parts of a page.
   */
  strip(what: { text?: boolean; images?: boolean }): void {
    const flags = (what.text ? 1 : 0) | (what.images ? 2 : 0);
    if (flags) this.#core.change("strip", this.#here(), flags);
  }

  /** Turns a box of this page into a place on the displayed page, from its top left corner. For drawing over a rendered page. */
  toView(rect: Rect, scale = 1): { left: number; top: number; width: number; height: number } {
    const b = boundsOf(rect, this.displayMatrix());
    return { left: b.x0 * scale, top: (this.height - b.y1) * scale, width: (b.x1 - b.x0) * scale, height: (b.y1 - b.y0) * scale };
  }

  /** @internal */
  displayMatrix(): Matrix {
    return toDisplay(this.box(), this.rotation);
  }

  #here(): number {
    if (this.index < 0) throw new ArgumentError("this page was removed from its document");
    return this.#num;
  }
}

// ---- Helpers -----------------------------------------------------------------------------------

async function collect(input: PdfInput, most: number): Promise<readonly Uint8Array[]> {
  return readInput(input, most);
}

const rectOf = (v: number[]): Rect => ({ x0: v[0] as number, y0: v[1] as number, x1: v[2] as number, y1: v[3] as number });

function pagesIn(engine: Engine, handle: bigint): number[] {
  return JSON.parse(engine.callText("pages", handle)) as number[];
}

function rotationIn(core: Core, handle: bigint, page: number): number {
  const raw = core.engine.spend(() => core.engine.callText("get", handle, page, "Rotate", 1));
  const value = raw === "" ? 0 : (JSON.parse(raw) as unknown);
  if (typeof value !== "number") return 0;
  return Math.trunc((((value % 360) + 360) % 360) / 90) * 90;
}

function selectFrom(selection: PageSelection | undefined, count: number): number[] {
  const list = selection === undefined ? Array.from({ length: count }, (_, i) => i) : typeof selection === "number" ? [selection] : [...selection];
  for (const i of list) {
    if (!Number.isInteger(i) || i < 0 || i >= count) throw new ArgumentError(`the source has no page ${i}: it has ${count} pages, and they count from 0`);
  }
  return list;
}

function textOf(value: Value | undefined): string | undefined {
  if (typeof value === "object" && value !== null) return "t" in value ? value.t : "n" in value ? nameText(value.n) : undefined;
  return value === undefined || value === null ? undefined : String(value);
}

function opacityOf(options: PlaceOptions): number {
  const opacity = options.opacity ?? 1;
  if (!(opacity >= 0 && opacity <= 1)) throw new ArgumentError("opacity must be from 0 to 1");
  for (const [name, value] of [["rotate", options.rotate ?? 0], ["margin", options.margin ?? 0]] as const) {
    if (!Number.isFinite(value)) throw new ArgumentError(`${name} must be a number`);
  }
  const at = options.position;
  if (typeof at === "object") {
    if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) throw new ArgumentError("a position needs the numbers x and y");
  } else if (at !== undefined && !/^(?:center|top|bottom|left|right|(?:top|bottom)-(?:left|right))$/.test(at)) {
    throw new ArgumentError(`there is no position "${String(at)}"`);
  }
  return opacity;
}

function colorOf(color: Color): [number, number, number] {
  if (typeof color === "string") {
    const m = /^#(?:([\da-f])([\da-f])([\da-f])|([\da-f]{2})([\da-f]{2})([\da-f]{2}))$/i.exec(color);
    if (!m) throw new ArgumentError(`"${color}" is not a colour such as #c00 or #cc0000`);
    const part = (short: string | undefined, long: string | undefined): number => Number.parseInt(long ?? `${short}${short}`, 16) / 255;
    return [part(m[1], m[4]), part(m[2], m[5]), part(m[3], m[6])];
  }
  if (color.length !== 3 || !color.every((c) => c >= 0 && c <= 1)) throw new ArgumentError("a colour has three numbers from 0 to 1");
  return [color[0], color[1], color[2]];
}

function imageFile(raw: Uint8Array<ArrayBuffer>): ImageFile {
  const end = raw.indexOf(10);
  const extension = new TextDecoder().decode(raw.subarray(0, end)) as ImageFile["extension"];
  return { extension, type: IMAGE_TYPES[extension] ?? "", data: raw.slice(end + 1) };
}

function valuesFor(field: FormField, value: FieldValue): string[] {
  if (field.type === "button") throw new ArgumentError(`"${field.name}" is a push button and has no value`);
  if (field.type === "signature") throw new ArgumentError(`"${field.name}" is a signature field; signing is not supported`);
  if (field.type === "checkbox" || field.type === "radio") {
    if (value === false) return ["Off"];
    const state = value === true ? field.states.find((s) => s !== "Off") : String(value);
    if (value === true && (state === undefined || field.type === "radio")) {
      throw new ArgumentError(`"${field.name}" needs one of its states: ${listOf(field.states)}`);
    }
    if (!field.states.includes(state as string)) throw new ArgumentError(`"${state}" is not a state of "${field.name}"; it has: ${listOf(field.states)}`);
    return [state as string];
  }
  if (typeof value === "boolean") throw new ArgumentError(`"${field.name}" is not a check box, so it needs text`);
  const list = Array.isArray(value) ? value.map(String) : [String(value)];
  if (list.length !== 1 && !field.multiple) throw new ArgumentError(`"${field.name}" takes one value`);
  return list;
}

function listOf(names: readonly string[]): string {
  return names.length > 20 ? `${names.slice(0, 20).join(", ")} and ${names.length - 20} more` : names.join(", ");
}

const passwordBytes = (password: string): Uint8Array => new TextEncoder().encode(password.normalize("NFKC"));

/** Random bytes from the system. There is no fallback on purpose: weak random numbers would make the encryption worthless. */
function getRandom(bytes: Uint8Array<ArrayBuffer>): Uint8Array {
  const crypto = (globalThis as { crypto?: { getRandomValues?: (b: Uint8Array<ArrayBuffer>) => unknown } }).crypto;
  if (typeof crypto?.getRandomValues !== "function") {
    throw new PdfError("encryption needs crypto.getRandomValues, which is missing here", "unsupported");
  }
  crypto.getRandomValues(bytes);
  return bytes;
}
