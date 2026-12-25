/** Checks what callers pass in. TypeScript does this too, but not everyone uses it, and some values come out of JSON. */

import { ArgumentError } from "./errors.js";

/** An object with options. Leaving it out, or passing `null`, means no options. */
export function options<T extends object>(value: T | null | undefined, what = "the options"): T {
  if (value === undefined || value === null) return {} as T;
  if (typeof value !== "object") throw new ArgumentError(`${what} must be an object`);
  return value;
}

export function text(value: unknown, what: string): string {
  if (typeof value !== "string") throw new ArgumentError(`${what} must be text, not ${kindOf(value)}`);
  return value;
}

/** Text that may be left out. */
export const maybe = (value: unknown, what: string): string => (value === undefined || value === null ? "" : text(value, what));

export function callback(value: unknown, what: string): void {
  if (value !== undefined && typeof value !== "function") throw new ArgumentError(`${what} must be a function`);
}

export const kindOf = (value: unknown): string => (value === null ? "null" : Array.isArray(value) ? "a list" : typeof value === "object" ? "an object" : `a ${typeof value}`);

/** What the functions of the engine take after the handle: names, each with one letter for its kind. */
const SIGNATURES: Record<string, string> = {
  feed: "part:s", open: "password:s id:N stream:N objects:N", new: "id:N stream:N objects:N", unlock: "password:s", info: "", begin_change: "", end_change: "keep:n",
  save: "flags:n user:s owner:s permissions:I seed:s", dedupe: "", get: "object:n path:s follow:n", set: "object:n path:s value:s",
  remove: "object:n path:s", add: "value:s", data: "object:n decoded:n", pages: "", set_pages: "pages:U", box: "object:n name:s",
  add_blank: "at:N width:f height:f", append: "source:I pages:B at:N title:s flags:n", stamp: "page:n source:I from:n look:F flags:n",
  text: "page:n layout:n", words: "page:n", search: "query:s from:N to:N limit:N case:n", outline: "",
  add_outline: "parent:n title:s target:s url:s color:F flags:n", labels: "", attachments: "", attach: "name:s data:s type:s description:s",
  fields: "", fill: "values:s flags:n", flatten: "page:n flags:n", label_width: "text:s font:N", label: "page:n text:s font:N look:F flags:n",
  highlight: "page:n rects:F color:F note:s", images: "page:n", image: "page:n object:n index:N", audit: "", sanitize: "what:n", strip: "page:n flags:n",
};
const FITS: Record<string, [string, (value: unknown) => boolean]> = {
  s: ["text", (v) => typeof v === "string" || v instanceof Uint8Array],
  n: ["a whole number", (v) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 0xffff_ffff],
  N: ["a whole number", (v) => typeof v === "bigint" && v >= 0n && v < 1n << 64n],
  // Permissions, and the handle of another document. Both can be below zero.
  I: ["a whole number", (v) => typeof v === "bigint"],
  f: ["a number", (v) => typeof v === "number" && Number.isFinite(v)],
  F: ["a list of numbers", (v) => v instanceof Float64Array && v.every(Number.isFinite)],
  U: ["a list of whole numbers", (v) => v instanceof Uint32Array],
  B: ["a list of whole numbers", (v) => v instanceof BigUint64Array],
};

/**
 * Compares the arguments of a call with what the engine takes. A text becomes two numbers there, a place and a length. If a number came
 * instead, everything after it would be read from the wrong place. So this is the last check, for every call.
 */
export function fits(name: string, args: readonly unknown[]): void {
  const wanted = SIGNATURES[name]?.split(" ").filter(Boolean);
  if (!wanted || wanted.length !== args.length) throw new ArgumentError(`${name} takes other arguments`);
  wanted.forEach((part, i) => {
    const [what, kind] = part.split(":") as [string, string];
    const [say, test] = FITS[kind] as [string, (value: unknown) => boolean];
    if (!test(args[i])) throw new ArgumentError(`${what} must be ${say}, not ${typeof args[i] === "number" ? String(args[i]) : kindOf(args[i])}`);
  });
}
