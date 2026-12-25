/** Reading and writing the few PDF values that are made in JavaScript. */

const HEX = "0123456789ABCDEF";

/** Text as a PDF string. Written as hex, so nothing in it can end the string early. */
export function pdfString(text: string): string {
  let out = "<";
  // eslint-disable-next-line no-control-regex
  const plain = /^[\t\n\r\x20-\x7e]*$/.test(text);
  if (!plain) out += "FEFF";
  for (let i = 0; i < text.length; i++) out += text.charCodeAt(i).toString(16).padStart(plain ? 2 : 4, "0");
  return `${out}>`;
}

/** The engine's form of a name: printable ASCII, and `#XX` for every other byte. Without the slash. */
export function pdfName(text: string): string {
  let out = "";
  for (const b of new TextEncoder().encode(text)) {
    const c = String.fromCharCode(b);
    out += b > 32 && b < 127 && !"#/()<>[]{}%".includes(c) ? c : `#${HEX[b >> 4]}${HEX[b & 15]}`;
  }
  return out;
}

/** The text that a name in the engine's form stands for. */
export function nameText(name: string): string {
  const raw = new TextEncoder().encode(name);
  const out: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const code = raw[i] === 35 ? Number.parseInt(name.slice(i + 1, i + 3), 16) : Number.NaN;
    if (Number.isNaN(code)) out.push(raw[i] as number);
    else {
      out.push(code);
      i += 2;
    }
  }
  return new TextDecoder().decode(Uint8Array.from(out));
}

export function pdfDate(date: Date): string {
  const iso = date.toISOString().replace(/^\+?0*(\d{4})/, "$1");
  return `D:${iso.slice(0, 19).replace(/[-:T]/g, "")}Z`;
}

/** Reads `D:20260131120000+01'00'` and its shorter forms. */
export function parseDate(text: string): Date | undefined {
  const m = /^\s*(?:D:)?(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?\s*(?:([Zz+-])(?:(\d\d)'?(?:(\d\d)'?)?)?)?/.exec(text);
  if (!m) return undefined;
  const n = (i: number, or: number): number => (m[i] === undefined ? or : Number(m[i]));
  if (n(2, 1) < 1 || n(2, 1) > 12 || n(3, 1) < 1 || n(3, 1) > 31 || n(4, 0) > 23 || n(5, 0) > 59 || n(6, 0) > 59) return undefined;
  const away = (n(8, 0) * 60 + n(9, 0)) * (m[7] === "-" ? -1 : m[7] === "+" ? 1 : 0);
  const time = Date.UTC(n(1, 0), n(2, 1) - 1, n(3, 1), n(4, 0), n(5, 0), n(6, 0)) - away * 60_000;
  return new Date(time);
}
