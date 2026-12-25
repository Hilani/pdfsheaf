import { InvalidPdfError, LimitError, PDF, ArgumentError, pageRange, safeName, type PdfInput, type Rect } from "pdfsheaf";
import { describe, expect, it } from "vitest";
import { form, hello, hostile, images, marked, pages, pdf, stream, words } from "../samples.js";

describe("open", () => {
  it("takes every kind of input", async () => {
    const bytes = hello();
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const padded = new Uint8Array(bytes.length + 7);
    padded.set(bytes, 7);
    const inputs: PdfInput[] = [
      bytes, buffer, new DataView(buffer), padded.subarray(7), new Blob([buffer]), new Response(buffer), new Blob([buffer]).stream(),
      (async function* () {
        yield bytes.subarray(0, 100);
        yield bytes.subarray(100);
      })(),
    ];
    for (const input of inputs) {
      const doc = await PDF.open(input);
      expect(doc.pageCount).toBe(3);
      doc.close();
    }
  });

  it("leaves the input alone", async () => {
    const bytes = hello();
    const before = bytes.slice();
    const doc = await PDF.open(bytes);
    bytes.fill(0, 0, 200);
    expect(doc.text()).toContain("Hello world");
    before.fill(0, 0, 200);
    expect(bytes).toEqual(before);
  });

  it("refuses what is not a PDF", async () => {
    await expect(PDF.open(new Uint8Array())).rejects.toThrow(InvalidPdfError);
    await expect(PDF.open(new TextEncoder().encode("<html>no</html>"))).rejects.toMatchObject({ name: "InvalidPdfError", code: "invalid" });
    await expect(PDF.open("file.pdf" as never)).rejects.toThrow(ArgumentError);
    await expect(PDF.open(null as never)).rejects.toThrow(ArgumentError);
    await expect(PDF.open({} as never)).rejects.toThrow(ArgumentError);
    await expect(PDF.open((async function* () { yield "text" as never; })())).rejects.toThrow(ArgumentError);
  });

  it("stops at limits.input, also in a stream", async () => {
    await expect(PDF.open(hello(), { limits: { input: 100 } })).rejects.toMatchObject({ name: "LimitError", limit: "content" });
    let given = 0;
    const endless = (async function* () {
      for (;;) {
        given += 1000;
        yield new Uint8Array(1000);
      }
    })();
    await expect(PDF.open(endless, { limits: { input: 10_000 } })).rejects.toThrow(LimitError);
    expect(given).toBeLessThan(20_000);
  });

  it("checks the limits themselves", async () => {
    for (const bad of [0, -1, Number.NaN, "1" as never]) await expect(PDF.open(hello(), { limits: { memory: bad } })).rejects.toThrow(ArgumentError);
  });

  it("repairs a file without a usable cross-reference table", async () => {
    const bytes = hello();
    const text = new TextDecoder("latin1").decode(bytes);
    const cut = bytes.slice(0, text.indexOf("xref"));
    const doc = await PDF.open(cut);
    expect(doc.pageCount).toBe(3);
    expect(doc.info().warnings.length).toBeGreaterThan(0);
  });

  it("reads a cross-reference table that begins one too late", async () => {
    const text = new TextDecoder("latin1").decode(hello());
    const wrong = text.replace(/xref\n0 /, "xref\n1 ");
    expect(wrong).not.toBe(text);
    const doc = await PDF.open(Uint8Array.from(wrong, (c) => c.charCodeAt(0)));
    expect(doc.info().warnings).toEqual([]);
    expect(doc.text()).toBe((await PDF.open(hello())).text());
  });
});

describe("info and metadata", () => {
  it("describes a plain document", async () => {
    const doc = await PDF.open(hello());
    expect(doc.info()).toMatchObject({ version: "1.7", pageCount: 3, encrypted: false, encryption: "", access: "none", warnings: [] });
    expect(Object.values(doc.info().permissions).every(Boolean)).toBe(true);
    expect(doc.metadata()).toEqual({ custom: {} });
    expect(doc.xmp()).toBeNull();
  });

  it("reads metadata of every form", async () => {
    const doc = await PDF.open(pdf([
      "<</Type/Catalog/Pages 2 0 R/Metadata 4 0 R>>", "<</Type/Pages/Kids[]/Count 0>>",
      "<</Title<FEFF00470072006F00DF>/Author(A\\)B)/CreationDate(D:20260131120000+01'30')/ModDate(nonsense)/Trapped/False/__proto__(x)>>",
      stream("<x:xmpmeta/>", "/Type/Metadata/Subtype/XML"),
    ], "/Info 3 0 R"));
    const meta = doc.metadata();
    expect(meta.title).toBe("Groß");
    expect(meta.author).toBe("A)B");
    expect(meta.created?.toISOString()).toBe("2026-01-31T10:30:00.000Z");
    expect(meta.modified).toBeUndefined();
    expect(meta.custom["Trapped"]).toBe("False");
    expect(Object.keys(meta.custom)).toContain("__proto__");
    expect(({} as Record<string, unknown>)["x"]).toBeUndefined();
    expect(doc.xmp()).toBe("<x:xmpmeta/>");
  });
});

describe("text", () => {
  it("comes from all pages or some", async () => {
    const doc = await PDF.open(hello());
    expect(doc.text()).toBe("Hello world\n\nSecond page\n\nThird page");
    expect(doc.text({ pages: [2, 0], separator: "|" })).toBe("Third page|Hello world");
    expect(doc.text({ pages: 1 })).toBe("Second page");
    expect(doc.page(0).text()).toBe("Hello world");
    const seen: number[][] = [];
    doc.text({ onProgress: (done, total) => seen.push([done, total]) });
    expect(seen).toEqual([[1, 3], [2, 3], [3, 3]]);
  });

  it("can be stopped from onProgress, and the document lives on", async () => {
    const doc = await PDF.open(hello());
    expect(() => doc.text({ onProgress: () => { throw new Error("enough"); } })).toThrow("enough");
    expect(doc.text({ pages: 0 })).toBe("Hello world");
  });

  it("keeps columns in layout mode", async () => {
    const doc = await PDF.open(pages(["x"], "", ["null"]).slice());
    expect(doc.page(0).text({ layout: true })).toBe("x");
    const two = await PDF.open(pdf([
      "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 600 800]>>",
      "<</Type/Page/Parent 2 0 R/Resources<</Font<</F 5 0 R>>>>/Contents 4 0 R>>",
      stream("BT /F 10 Tf 50 700 Td (left) Tj 200 0 Td (right) Tj -200 -12 Td (more) Tj 200 0 Td (text) Tj ET"),
      "<</Type/Font/Subtype/Type1/BaseFont/Courier>>",
    ]));
    const lines = two.page(0).text({ layout: true }).split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]?.indexOf("right")).toBe(lines[1]?.indexOf("text"));
  });

  it("gives words with their boxes", async () => {
    const [one, two] = (await PDF.open(hello())).page(0).words();
    expect(one).toMatchObject({ text: "Hello", size: 24, font: "Helvetica", line: 0 });
    expect(one?.rect.x0).toBe(72);
    expect(one?.rect.y0).toBeLessThan(700);
    expect(one?.rect.y1).toBeGreaterThan(700);
    expect(two?.rect.x0).toBeGreaterThan(one?.rect.x1 ?? 0);
    expect(one?.angle).toBe(0);
    const doc = await PDF.open(hello());
    for (const rotate of [30, 90, 180, -90]) {
      doc.label("turned", { pages: 0, rotate, position: "center" });
      expect(doc.page(0).words().at(-1)?.angle).toBeCloseTo(rotate === 180 ? 180 : rotate, 1);
    }
  });
});

describe("streams", () => {
  const line = Array.from({ length: 900 }, (_, i) => `(w${(i * 7919) % 10_007}) Tj 0 -9 Td`).join(" ");
  const content = `BT /F1 8 Tf 20 780 Td ${line} ET`;
  const want = Array.from({ length: 900 }, (_, i) => `w${(i * 7919) % 10_007}`).join(" ");

  /** The variable-width codes of TIFF and PDF, which grow one code early unless told otherwise. */
  const lzw = (text: string, early: 0 | 1): string => {
    let table = new Map<string, number>();
    let next = 258;
    let width = 9;
    let bits = "";
    const put = (code: number): void => void (bits += code.toString(2).padStart(width, "0"));
    put(256);
    let run = "";
    for (const c of text) {
      if (run === "" || table.has(run + c)) {
        run += c;
        continue;
      }
      put(run.length === 1 ? run.charCodeAt(0) : (table.get(run) as number));
      table.set(run + c, next++);
      if (next + early > 1 << width && width < 12) width++;
      if (next === 4094) {
        put(256);
        table = new Map();
        next = 258;
        width = 9;
      }
      run = c;
    }
    put(run.length === 1 ? run.charCodeAt(0) : (table.get(run) as number));
    if (next + 1 + early > 1 << width && width < 12) width++;
    put(257);
    return (bits.match(/.{1,8}/g) ?? []).map((b) => String.fromCharCode(Number.parseInt(b.padEnd(8, "0"), 2))).join("");
  };
  const ascii85 = (text: string): string => {
    let out = "";
    for (let i = 0; i < text.length; i += 4) {
      const part = text.slice(i, i + 4);
      let n = 0;
      for (let k = 0; k < 4; k++) n = n * 256 + (part.charCodeAt(k) || 0);
      let five = "";
      for (let k = 0; k < 5; k++, n = Math.floor(n / 85)) five = String.fromCharCode(33 + (n % 85)) + five;
      out += part.length === 4 && five === "!!!!!" ? "z" : five.slice(0, part.length + 1);
    }
    return `${out}~>`;
  };
  const hex = (text: string): string => `${Array.from(text, (c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("")}>`;
  const runs = (text: string): string => `${(text.match(/[^]{1,100}/g) ?? []).map((part) => String.fromCharCode(part.length - 1) + part).join("")}\x80`;

  it("come out of every packing for text", async () => {
    for (const [name, data, dict] of [
      ["LZW", lzw(content, 1), "/Filter/LZWDecode"], ["late LZW", lzw(content, 0), "/Filter/LZWDecode/DecodeParms<</EarlyChange 0>>"],
      // The last letter shows the text, whatever the length leaves over.
      ...["", " ", "  ", "   "].map((space) => [`ASCII85 after "${space}"`, ascii85(space + content.slice(0, content.lastIndexOf("Tj") + 2)), "/Filter/A85"] as const),
      ["ASCII85", ascii85(content), "/Filter/ASCII85Decode"], ["hex", hex(content), "/Filter[/ASCIIHexDecode]"],
      ["run length", runs(content), "/Filter/RunLengthDecode"], ["two", hex(lzw(content, 1)), "/Filter[/ASCIIHexDecode/LZWDecode]/DecodeParms[null null]"],
    ] as const) {
      const bytes = pdf([
        "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 612 792]>>",
        "<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>", stream(data, dict), "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
      ]);
      expect(words((await PDF.open(bytes)).page(0)), name).toBe(want);
    }
  });
});

describe("search", () => {
  it("ignores case unless told otherwise", async () => {
    const doc = await PDF.open(hello());
    const [hit] = doc.search("HELLO   WORLD");
    expect(hit).toMatchObject({ page: 0, text: "Hello world" });
    expect(hit?.rects).toHaveLength(1);
    expect(hit?.rects[0]?.x0).toBe(72);
    expect(doc.search("HELLO", { matchCase: true })).toEqual([]);
    expect(doc.search("page").map((h) => h.page)).toEqual([1, 2]);
    expect(doc.search("page", { limit: 1 })).toHaveLength(1);
    expect(doc.search("page", { limit: 0 })).toEqual([]);
    expect(doc.search("page", { pages: 2 }).map((h) => h.page)).toEqual([2]);
    expect(doc.page(1).search("page")).toHaveLength(1);
    expect(doc.search("")).toEqual([]);
    expect(() => doc.search(5 as never)).toThrow(ArgumentError);
    expect(() => doc.search("x", { limit: -1 })).toThrow(ArgumentError);
  });
});

describe("structure", () => {
  it("reads bookmarks as a tree", async () => {
    const doc = await PDF.open(marked());
    const [first, web] = doc.bookmarks();
    expect(first).toMatchObject({ title: "First", page: 0, bold: true, italic: false, url: null });
    expect(first?.children).toHaveLength(1);
    expect(first?.children[0]).toMatchObject({ title: "مربحا 😀", page: 1, children: [] });
    expect(web).toMatchObject({ title: "Web", page: null, url: "https://example.com/" });
  });

  it("reads page labels, boxes and turns", async () => {
    const doc = await PDF.open(marked());
    expect(doc.pages.map((p) => p.label)).toEqual(["i", "ii", "A-7"]);
    const turned = (await PDF.open(pages(["x"], "", [], "/Rotate -90/CropBox[10 20 110 220]"))).page(0);
    expect(turned).toMatchObject({ index: 0, rotation: 270, width: 200, height: 100 });
    expect(turned.box()).toEqual({ x0: 10, y0: 20, x1: 110, y1: 220 });
    expect(turned.box("media")).toEqual({ x0: 0, y0: 0, x1: 612, y1: 792 });
    expect(turned.box("art")).toEqual(turned.box("crop"));
    doc.append(hello(), { pages: 0 });
    expect(doc.page(3).label).toBe("1"); // What it was where it came from
    expect(() => turned.box("x" as never)).toThrow(ArgumentError);
  });

  it("reads what pages inherit from the levels above them", async () => {
    const doc = await PDF.open(pdf([
      "<</Type/Catalog/Pages 2 0 R>>",
      "<</Type/Pages/Kids[3 0 R 6 0 R]/Count 3/MediaBox[0 0 300 200]/Rotate 90/Resources<</Font<</F1 7 0 R>>>>>>",
      "<</Type/Pages/Parent 2 0 R/Kids[4 0 R 5 0 R]/Count 2/CropBox[10 10 110 60]>>",
      "<</Type/Page/Parent 3 0 R/Contents 8 0 R>>", "<</Type/Page/Parent 3 0 R/MediaBox[0 0 50 40]/CropBox[0 0 50 40]/Rotate 0>>",
      "<</Type/Page/Parent 2 0 R/Contents 8 0 R>>", "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>", stream("BT /F1 9 Tf 20 20 Td (up) Tj ET"),
    ]));
    for (const it of [doc, doc.extract([0, 1, 2])]) {
      expect(it.pages.map((p) => [p.width, p.height, p.rotation, p.text()])).toEqual([[50, 100, 90, "up"], [50, 40, 0, ""], [200, 300, 90, "up"]]);
    }
  });

  it("turns places on the page into places on the screen", async () => {
    for (const [turn, left, top] of [
      [0, (r: Rect) => r.x0, (r: Rect) => 792 - r.y1], [90, (r: Rect) => r.y0, (r: Rect) => r.x0],
      [180, (r: Rect) => 612 - r.x1, (r: Rect) => r.y0], [270, (r: Rect) => 792 - r.y1, (r: Rect) => 612 - r.x1],
    ] as const) {
      const page = (await PDF.open(pages(["here"], "", [], `/Rotate ${turn}`))).page(0);
      const rect = page.words()[0]?.rect as Rect;
      const view = page.toView(rect, 2);
      expect(view.left, String(turn)).toBeCloseTo(2 * left(rect));
      expect(view.top, String(turn)).toBeCloseTo(2 * top(rect));
      expect(view.width * view.height).toBeCloseTo(4 * (rect.x1 - rect.x0) * (rect.y1 - rect.y0));
    }
  });

  it("reads attachments", async () => {
    const [file] = (await PDF.open(hostile())).attachments();
    expect(file).toMatchObject({ name: "x.exe", description: "", size: null });
    expect(new TextDecoder().decode(file?.data())).toBe("MZ-not-really");
  });

  it("reads form fields", async () => {
    const fields = (await PDF.open(form())).fields();
    expect(fields.map((f) => [f.name, f.type, f.value])).toEqual([
      ["name", "text", null], ["agree", "checkbox", "Off"], ["size", "radio", "Off"], ["country", "choice", "se"], ["langs", "choice", null],
      ["address.city", "text", "Uppsala"], ["send", "button", null],
    ]);
    expect(fields[0]).toMatchObject({ tooltip: "Your full name", pages: [0], readOnly: false, required: false });
    expect(fields[1]?.states).toEqual(["Yes", "Off"]);
    expect(fields[2]?.states).toEqual(["S", "Off", "L"]);
    expect(fields[3]?.options).toEqual([{ value: "se", label: "Sweden" }, { value: "sy", label: "Syria" }]);
    expect(fields[4]).toMatchObject({ multiple: true, values: [] });
    expect(fields[5]).toMatchObject({ readOnly: true, required: true });
  });

  it("exports images", async () => {
    const [png, jpg] = (await PDF.open(images())).page(0).images();
    expect(png).toMatchObject({ name: "Im0", width: 2, height: 2, filter: "" });
    const a = png?.file();
    expect(a).toMatchObject({ extension: "png", type: "image/png" });
    expect([...(a?.data.subarray(0, 4) ?? [])]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    const b = jpg?.file();
    expect(b).toMatchObject({ extension: "jpg", type: "image/jpeg" });
    expect(new TextDecoder("latin1").decode(b?.data)).toBe("ÿØÿànot-a-real-jpegÿÙ");
  });

  it("lists what is active", async () => {
    const found = (await PDF.open(hostile())).audit();
    expect(new Set(found.map((f) => f.kind))).toEqual(new Set(["javascript", "launch", "open-action", "embedded-file", "link", "unsafe-link", "trigger"]));
    expect(found.find((f) => f.kind === "javascript")).toMatchObject({ severity: "high", detail: "app.alert(1)" });
    expect((await PDF.open(hello())).audit()).toEqual([]);
  });
});

describe("pages", () => {
  it("are checked", async () => {
    const doc = await PDF.open(hello());
    for (const bad of [-1, 3, 0.5, Number.NaN]) expect(() => doc.page(bad)).toThrow(ArgumentError);
    expect(() => doc.text({ pages: [0, 9] })).toThrow(/there is no page 9/);
    expect(() => doc.text({ pages: "1-3" as never })).toThrow(/pageRange/);
    expect(doc.page(1)).toBe(doc.pages[1]);
  });
});

describe("pageRange", () => {
  it("reads what people write", () => {
    expect(pageRange("1-3,last,5-4", 9)).toEqual([0, 1, 2, 8, 4, 3]);
    expect(pageRange("all", 3)).toEqual([0, 1, 2]);
    expect(pageRange(" 2 - 3 , last-1", 4)).toEqual([1, 2, 2]);
    expect(pageRange("3-", 5)).toEqual([2, 3, 4]);
    expect(pageRange("-2", 5)).toEqual([0, 1]);
    expect(pageRange("last-2-last", 5)).toEqual([2, 3, 4]);
    for (const bad of ["", "0", "6", "1,,2", "x", "1 2", "-", "1--2", "last-9"]) expect(() => pageRange(bad, 5)).toThrow(ArgumentError);
  });
});

describe("safeName", () => {
  it("leaves no way out of a folder", () => {
    expect(safeName("../../etc/passwd")).toBe("passwd");
    expect(safeName("C:\\Windows\\x.exe")).toBe("x.exe");
    expect(safeName("..")).toBe("file");
    expect(safeName("a\u0000b\u202egpj.exe")).toBe("abgpj.exe");
    expect(safeName("CON.txt")).toBe("_CON.txt");
    expect(safeName(".hidden")).toBe("hidden");
    expect(safeName("", "image")).toBe("image");
    expect(safeName(`${"x".repeat(300)}.pdf`)).toHaveLength(200);
    expect(new TextEncoder().encode(safeName(`${"合同".repeat(150)}.pdf`)).length).toBeLessThanOrEqual(200);
    expect(safeName(`${"合同".repeat(150)}.pdf`)).toMatch(/^合同.*\.pdf$/);
    expect(safeName(`${"x".repeat(300)}.pdf`)).toMatch(/\.pdf$/);
    expect(safeName("تقرير.pdf")).toBe("تقرير.pdf");
  });
});
