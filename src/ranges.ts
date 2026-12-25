import { text as str } from "./check.js";
import { ArgumentError } from "./errors.js";

/**
 * Reads page ranges the way people write them, and gives page numbers from 0 for the rest of the API.
 *
 * People count from 1: `"1-3"` is `[0, 1, 2]`. `last` is the last page, `last-1` the one before, `5-` runs to the end, and `3-1` runs
 * backwards. Parts are separated by commas.
 */
export function pageRange(text: string, pageCount: number): number[] {
  str(text, "a page range");
  const out: number[] = [];
  for (const raw of text.split(",")) {
    const part = raw.trim().toLowerCase();
    if (part === "") throw new ArgumentError(`"${text}" has an empty part`);
    if (part === "all") {
      for (let i = 0; i < pageCount; i++) out.push(i);
      continue;
    }
    const m = /^(\d+|last(?:-\d+)?)?(\s*-\s*)?(\d+|last(?:-\d+)?)?$/.exec(part);
    const one = m?.[1];
    if (!m || (one === undefined && m[3] === undefined) || (m[2] === undefined && m[3] !== undefined)) {
      throw new ArgumentError(`"${raw.trim()}" is not a page range such as 1-3, 5- or last`);
    }
    const page = (word: string): number => {
      const n = word.startsWith("last") ? pageCount - Number(word.slice(5) || 0) : Number(word);
      if (n < 1 || n > pageCount) throw new ArgumentError(`there is no page ${word}: the document has ${pageCount} pages`);
      return n - 1;
    };
    const from = one === undefined ? 0 : page(one);
    const to = m[2] === undefined ? from : m[3] === undefined ? pageCount - 1 : page(m[3]);
    for (let i = from; from <= to ? i <= to : i >= to; i += from <= to ? 1 : -1) out.push(i);
  }
  return out;
}

/**
 * Makes a file name out of a name from a PDF: no folders, no control characters, nothing that Windows reserves, at most 200 bytes.
 * Gives `fallback` when nothing is left.
 */
export function safeName(name: string, fallback = "file"): string {
  str(name, "the name");
  // Nobody needs more of a name than this, and the steps below would be slow for a name of a megabyte.
  const short = name.length > 1000 ? name.slice(0, 500) + name.slice(-500) : name;
  const base = short.normalize("NFC").split(/[/\\]/).at(-1) ?? "";
  // Control, format and direction characters can hide what a name really is.
  let out = base.replace(/[\p{C}<>:"|?*]/gu, "").replace(/^[\s.]+|[\s.]+$/gu, "");
  if (/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(out)) out = `_${out}`;
  // File systems count bytes, and stop at 255. The end of the name stays, because it says what the file is.
  const size = (text: string): number => new TextEncoder().encode(text).length;
  if (size(out) > 200) {
    const tail = /\.[^.]{1,12}$/u.exec(out)?.[0] ?? "";
    const letters = [...out.slice(0, out.length - tail.length)].slice(0, 200);
    while (size(letters.join("") + tail) > 200) letters.pop();
    out = letters.join("") + tail;
  }
  return out || fallback;
}
