#!/usr/bin/env node
/** The command line tool. Pages count from 1 here, as people do. */

import { randomBytes } from "node:crypto";
import { chmodSync, closeSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { stdin, stderr, stdout } from "node:process";
import { parseArgs } from "node:util";
// The build leaves this as it is, so that it is the published module.
import type * as Api from "./index.js";
// @ts-expect-error This file lies next to the built one.
import * as built from "./node.js";

const { ArgumentError, PDF, PdfError, pageRange, safeName } = built as typeof Api;
declare const VERSION: string;

const HELP = `pdfsheaf ${VERSION}: read, change, search and clean PDF files

  pdfsheaf info FILE [--json]
  pdfsheaf text FILE [--pages 1-3,last] [--layout] [-o OUT]
  pdfsheaf search FILE TEXT [--pages 1-3] [--match-case] [--json]
  pdfsheaf merge FILE FILE... -o OUT [--bookmarks]      FILE can be "a.pdf[1-3,last]"
  pdfsheaf split FILE -o FOLDER [--every N]
  pdfsheaf pages FILE --pages 3,1-2 -o OUT              take pages out, or put them in another order
  pdfsheaf rotate FILE DEGREES -o OUT [--pages 1-3]
  pdfsheaf stamp FILE STAMP.pdf -o OUT [place options] [--scale 0.5|fit]
  pdfsheaf label FILE "{page} / {pages}" -o OUT [place options] [--size 12] [--color "#c00"] [--font Helvetica]
  pdfsheaf fields FILE [--json]
  pdfsheaf fill FILE name=value... -o OUT [--flatten]
  pdfsheaf encrypt FILE -o OUT [--user-password WORD] [--owner-password WORD] [--deny print,copy]
  pdfsheaf decrypt FILE --password WORD -o OUT
  pdfsheaf audit FILE [--json]                          ends with 1 when it finds something risky
  pdfsheaf clean FILE -o OUT [--links] [--metadata]
  pdfsheaf images FILE -o FOLDER [--pages 1-3]
  pdfsheaf attachments FILE [-o FOLDER]

Place options: --pages, --position top-right, --margin 36, --rotate 45, --opacity 0.3, --under
--password WORD opens an encrypted file. Write - for a password, and you are asked for it: words that you type in a command can end up in
your shell history. Write - for a FILE to read it from standard input, and -o - to write to standard output.
--memory MIB and --work N change the limits, which are 1024 and 20000.
`;

const OPTIONS = {
  output: { type: "string", short: "o" }, pages: { type: "string" }, password: { type: "string" }, json: { type: "boolean" },
  layout: { type: "boolean" }, "match-case": { type: "boolean" }, bookmarks: { type: "boolean" }, every: { type: "string" },
  position: { type: "string" }, margin: { type: "string" }, rotate: { type: "string" }, opacity: { type: "string" }, under: { type: "boolean" },
  scale: { type: "string" }, size: { type: "string" }, color: { type: "string" }, font: { type: "string" }, flatten: { type: "boolean" },
  "user-password": { type: "string" }, "owner-password": { type: "string" }, deny: { type: "string" },
  links: { type: "boolean" }, metadata: { type: "boolean" }, memory: { type: "string" }, work: { type: "string" },
  help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" },
} as const;

type Options = ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>["values"];

/** What each command takes besides `--password`, `--memory` and `--work`: positional arguments, at least and at most, and options. */
const PLACE = ["pages", "position", "margin", "rotate", "opacity", "under", "output"];
const COMMANDS: Record<string, [number, number, string[]]> = {
  info: [1, 1, ["json"]],
  text: [1, 1, ["pages", "layout", "output"]],
  search: [2, 2, ["pages", "match-case", "json"]],
  merge: [1, Number.POSITIVE_INFINITY, ["output", "bookmarks"]],
  split: [1, 1, ["output", "every"]],
  pages: [1, 1, ["pages", "output"]],
  rotate: [2, 2, ["pages", "output"]],
  stamp: [2, 2, [...PLACE, "scale"]],
  label: [2, 2, [...PLACE, "size", "color", "font"]],
  fields: [1, 1, ["json"]],
  fill: [2, Number.POSITIVE_INFINITY, ["output", "flatten"]],
  encrypt: [1, 1, ["output", "user-password", "owner-password", "deny"]],
  decrypt: [1, 1, ["output"]],
  audit: [1, 1, ["json"]],
  clean: [1, 1, ["output", "links", "metadata"]],
  images: [1, 1, ["pages", "output"]],
  attachments: [1, 1, ["output"]],
};

class UsageError extends Error {}

/** Text from a PDF can hold codes that control a terminal. They never reach one. */
// eslint-disable-next-line no-control-regex
const tame = (text: string): string => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "\ufffd");
const line = (text: string): string => tame(text).replace(/\s+/g, " ").trim();
/** JSON in which characters that control a terminal are written as `\\u009b`. */
const json = (value: unknown): string => JSON.stringify(value, null, 2)
  .replace(/[\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
const print = (text: string): void => void write(1, Buffer.from(`${text}\n`));

function write(file: number, data: Uint8Array): void {
  for (let at = 0; at < data.length; ) {
    try {
      at += writeSync(file, data, at);
    } catch (error) {
      // A pipe that is full for the moment.
      if ((error as NodeJS.ErrnoException).code !== "EAGAIN") throw error;
    }
  }
}

function numberOf(options: Options, name: keyof Options): number | undefined {
  const raw = options[name];
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (raw === "" || !Number.isFinite(value)) throw new UsageError(`--${name} needs a number`);
  return value;
}

/** What was typed and not asked for yet. */
let typed = "";

/** Asks for a password without showing it. */
async function ask(what: string): Promise<string> {
  if (!stdin.isTTY) throw new UsageError(`${what}: there is no terminal to ask in`);
  stderr.write(`${what}: `);
  stdin.setRawMode(true);
  stdin.setEncoding("utf8");
  let word = "";
  /** Goes through the keys up to the end of the line. */
  const done = (): boolean => {
    for (const c of typed) {
      typed = typed.slice(c.length);
      if (c === "\r" || c === "\n" || c === "\u0004") return true;
      if (c === "\u0003") throw new UsageError("stopped");
      word = c === "\u007f" || c === "\b" ? [...word].slice(0, -1).join("") : word + c;
    }
    return false;
  };
  try {
    while (!done()) {
      typed += await new Promise<string>((next, stop) => {
        stdin.once("data", (keys) => next(String(keys)));
        stdin.once("end", () => stop(new UsageError("stopped")));
        stdin.resume();
      });
    }
    return word;
  } finally {
    stdin.removeAllListeners("end");
    stdin.pause();
    stdin.setRawMode(false);
    stderr.write("\n");
  }
}

const secret = async (value: string | undefined, what: string): Promise<string | undefined> => (value === "-" ? ask(what) : value);

function writeTo(path: string, how: string, data: Uint8Array, mode = 0o666): void {
  const file = openSync(path, how, mode);
  try {
    write(file, data);
  } finally {
    closeSync(file);
  }
}

/** Writes a file so that it is either complete or as it was before. It keeps its permissions, and a link stays a link. */
function save(path: string, data: Uint8Array): void {
  if (path === "-") return write(1, data);
  const old = statSync(path, { throwIfNoEntry: false });
  // A device or a pipe, or a link that leads to a file that does not exist yet.
  if ((old && !old.isFile()) || (!old && lstatSync(path, { throwIfNoEntry: false }))) return writeTo(path, "w", data);
  const target = old ? realpathSync(path) : path;
  const temporary = join(dirname(target), `.${basename(target).slice(0, 100)}.${randomBytes(6).toString("hex")}`);
  try {
    // Nobody else can read the copy of a private file, not even for a moment.
    writeTo(temporary, "wx", data, old ? 0o600 : 0o666);
    if (old) chmodSync(temporary, old.mode & 0o7777);
    renameSync(temporary, target);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/** Writes a file with a name from a PDF into a folder. It never replaces a file and never leaves the folder. */
function saveIn(folder: string, name: string, data: Uint8Array): string {
  const dot = name.lastIndexOf(".");
  const [stem, end] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let i = 1; ; i++) {
    const path = join(folder, i === 1 ? name : `${stem}-${i}${end}`);
    let file: number;
    try {
      file = openSync(path, "wx");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST" && i < 10_000) continue;
      throw error;
    }
    try {
      write(file, data);
    } finally {
      closeSync(file);
    }
    return path;
  }
}

async function run(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  const { values: options, positionals } = parsed;
  if (options.version) {
    print(VERSION);
    return 0;
  }
  const [command, ...args] = positionals;
  if (options.help || command === undefined) {
    print(HELP.trimEnd());
    return options.help ? 0 : 2;
  }
  const rule = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
  if (!rule) throw new UsageError(`there is no command "${command}"`);
  const [least, most, allowed] = rule;
  if (args.length < least || args.length > most) throw new UsageError(`${command} needs ${least === most ? least : `at least ${least}`} argument${most === 1 ? "" : "s"}, not ${args.length}`);
  for (const name of Object.keys(options)) {
    if (!allowed.includes(name) && !["password", "memory", "work"].includes(name)) throw new UsageError(`${command} does not take --${name}`);
  }
  const password = await secret(options.password, "Password");
  const [memory, work] = [numberOf(options, "memory"), numberOf(options, "work")];
  const limits = { ...(memory === undefined ? {} : { memory: memory * 1_048_576 }), ...(work === undefined ? {} : { work }) };
  const how = { limits, ...(password === undefined ? {} : { password }) };
  const read = (path: string): Uint8Array => readFileSync(path === "-" ? 0 : path);
  const out = (): string => {
    if (!options.output) throw new UsageError(`${command} needs -o`);
    return options.output;
  };
  const folder = (): string => {
    const path = out();
    mkdirSync(path, { recursive: true });
    return path;
  };

  if (command === "merge") {
    const target = out();
    const parts = args.map((arg) => {
      const m = /^(.+)\[([^[\]]+)\]$/s.exec(arg);
      return { path: m?.[1] ?? arg, range: m?.[2] };
    });
    using doc = await PDF.create({ limits });
    for (const { path, range } of parts) {
      using source = await PDF.open(read(path), how);
      doc.append(source, {
        ...(range === undefined ? {} : { pages: pageRange(range, source.pageCount) }),
        ...(options.bookmarks ? { title: basename(path).replace(/\.pdf$/i, "") } : {}),
      });
    }
    save(target, doc.save({ dedupe: true }));
    return 0;
  }

  const [path = "", second = ""] = args;
  using doc = await PDF.open(read(path), how);
  const picked = options.pages === undefined ? {} : { pages: pageRange(options.pages, doc.pageCount) };
  const place = () => {
    const [margin, rotate, opacity] = [numberOf(options, "margin"), numberOf(options, "rotate"), numberOf(options, "opacity")];
    return {
      ...picked,
      ...(options.position === undefined ? {} : { position: options.position as Api.Corner }),
      ...(margin === undefined ? {} : { margin }),
      ...(rotate === undefined ? {} : { rotate }),
      ...(opacity === undefined ? {} : { opacity }),
      ...(options.under ? { under: true } : {}),
    };
  };

  switch (command) {
    case "info": {
      const all = { ...doc.info(), metadata: doc.metadata() };
      if (options.json) {
        print(json(all));
        return 0;
      }
      const { width, height } = doc.pageCount > 0 ? doc.page(0) : { width: 0, height: 0 };
      const { custom, ...meta } = all.metadata;
      const rows: [string, string][] = [
        ["Pages", String(all.pageCount)], ["First page", `${width.toFixed(0)} x ${height.toFixed(0)} pt`], ["PDF version", all.version],
        ["Encryption", all.encrypted ? `${all.encryption}, opened as ${all.access}` : "none"],
        ...Object.entries(meta).map(([k, v]): [string, string] => [k[0]?.toUpperCase() + k.slice(1), v instanceof Date ? v.toISOString() : v]),
        ...Object.entries(custom), ...all.warnings.map((w): [string, string] => ["Repaired", w]),
      ];
      for (const [name, value] of rows) print(`${line(name).padEnd(12)} ${line(value)}`);
      return 0;
    }
    case "text": {
      const text = doc.text({ ...picked, ...(options.layout ? { layout: true } : {}) });
      if (options.output && options.output !== "-") save(options.output, Buffer.from(`${text}\n`));
      else print(stdout.isTTY ? tame(text) : text);
      return 0;
    }
    case "search": {
      const hits = doc.search(second, { ...picked, ...(options["match-case"] ? { matchCase: true } : {}), limit: 1_000_000 });
      if (options.json) print(json(hits.map((h) => ({ ...h, page: h.page + 1 }))));
      else for (const h of hits) print(`page ${h.page + 1}  ${h.rects.map((r) => `${r.x0},${r.y0},${r.x1},${r.y1}`).join(" ")}  ${line(h.text)}`);
      return hits.length > 0 ? 0 : 1;
    }
    case "split": {
      const target = folder();
      const every = numberOf(options, "every") ?? 1;
      const digits = String(doc.pageCount).length;
      const name = path === "-" ? "part" : basename(path).replace(/\.pdf$/i, "");
      let first = 1;
      for (const part of doc.split(every)) {
        const last = first + part.pageCount - 1;
        const range = [first, last].map((n) => String(n).padStart(digits, "0"));
        print(line(saveIn(target, `${name}-${every === 1 ? range[0] : range.join("-")}.pdf`, part.save())));
        first = last + 1;
        part.close();
      }
      return 0;
    }
    case "pages": {
      if (!picked.pages) throw new UsageError("pages needs --pages");
      const target = out();
      using part = doc.extract(picked.pages);
      save(target, part.save());
      return 0;
    }
    case "rotate":
      doc.rotate(Number(second), picked.pages);
      break;
    case "stamp": {
      const scale = options.scale === "fit" ? "fit" as const : numberOf(options, "scale");
      doc.stamp(read(second), { ...place(), ...(scale === undefined ? {} : { scale }) });
      break;
    }
    case "label": {
      const size = numberOf(options, "size");
      doc.label((_, i) => second.replaceAll("{pages}", String(doc.pageCount)).replaceAll("{page}", String(i + 1)), {
        ...place(),
        ...(size === undefined ? {} : { size }),
        ...(options.color === undefined ? {} : { color: options.color }),
        ...(options.font === undefined ? {} : { font: options.font as Api.LabelFont }),
      });
      break;
    }
    case "fields": {
      const fields = doc.fields();
      if (options.json) print(json(fields));
      else for (const f of fields) {
        const choice = f.type === "choice" ? f.options.map((o) => o.value) : f.states;
        print(`${line(f.name)}  ${f.type}  ${JSON.stringify(line(f.value ?? ""))}${choice.length ? `  one of: ${line(choice.join(", "))}` : ""}`);
      }
      return 0;
    }
    case "fill": {
      const byName = new Map(doc.fields().map((f) => [f.name, f]));
      const values: [string, Api.FieldValue][] = args.slice(1).map((arg) => {
        const at = arg.indexOf("=");
        if (at < 1) throw new UsageError(`"${arg}" is not name=value`);
        const [name, value] = [arg.slice(0, at), arg.slice(at + 1)];
        const field = byName.get(name) ?? [...byName.values()].find((f) => f.name.endsWith(`.${name}`));
        const flag = field?.type === "checkbox" && !field.states.includes(value) ? { yes: true, true: true, no: false, false: false }[value.toLowerCase()] : undefined;
        return [name, flag ?? value];
      });
      doc.fill(Object.fromEntries(values), options.flatten ? { flatten: true } : {});
      break;
    }
    case "encrypt": {
      const [userPassword, ownerPassword] = [await secret(options["user-password"], "New user password"), await secret(options["owner-password"], "New owner password")];
      const known = Object.keys(doc.info().permissions);
      const denied = (options.deny ?? "").split(",").map((d) => d.trim()).filter(Boolean);
      for (const d of denied) if (!known.includes(d)) throw new UsageError(`--deny does not know "${d}"; it knows ${known.join(", ")}`);
      doc.encrypt({
        ...(userPassword === undefined ? {} : { userPassword }),
        ...(ownerPassword === undefined ? {} : { ownerPassword }),
        permissions: Object.fromEntries(denied.map((d) => [d, false])),
      });
      break;
    }
    case "decrypt":
      break;
    case "audit": {
      const found = doc.audit();
      if (options.json) print(json(found));
      else for (const f of found) print(`${f.severity.padEnd(7)} ${f.kind.padEnd(16)} ${line(f.detail)}`.trimEnd());
      return found.some((f) => f.severity !== "info") ? 1 : 0;
    }
    case "clean": {
      out();
      const removed = doc.clean({ links: options.links ?? false, metadata: options.metadata ?? false });
      for (const r of removed) stderr.write(`removed ${r.count} x ${r.kind}\n`);
      break;
    }
    case "images": {
      const target = folder();
      for (const i of picked.pages ?? doc.pages.keys()) {
        for (const image of doc.page(i).images()) {
          const { extension, data } = image.file();
          print(line(saveIn(target, `${i + 1}-${safeName(image.name.replace(/^.*\./, ""), "image")}.${extension}`, data)));
        }
      }
      return 0;
    }
    case "attachments": {
      const files = doc.attachments();
      if (options.output) {
        const target = folder();
        for (const f of files) print(line(saveIn(target, safeName(f.name, "attachment"), f.data())));
      } else for (const f of files) print(`${String(f.size ?? "?").padStart(10)}  ${line(f.name)}${f.description ? `  ${line(f.description)}` : ""}`);
      return 0;
    }
  }
  const target = out();
  save(target, doc.save());
  return 0;
}

try {
  process.exitCode = await run(process.argv.slice(2));
} catch (error) {
  // The reader of a pipe left, as `head` does.
  if ((error as NodeJS.ErrnoException).code === "EPIPE") process.exit(0);
  const known = error instanceof PdfError || error instanceof UsageError || error instanceof ArgumentError || (error as NodeJS.ErrnoException).syscall !== undefined;
  stderr.write(`pdfsheaf: ${known ? line((error as Error).message) : String((error as Error).stack ?? error)}\n`);
  if (error instanceof UsageError) stderr.write("Run pdfsheaf --help to see how it works.\n");
  process.exitCode = 2;
}
