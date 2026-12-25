/** Cases that once went wrong. */
import { ArgumentError, LimitError, PDF, type Page, PdfError, UnsupportedError, safeName } from "pdfsheaf";
import { describe, expect, it } from "vitest";
import { form, hello, hostile, includes, marked, opened, pages, pdf, stream, words } from "../samples.js";

const again = async (doc: PDF): Promise<PDF> => PDF.open(doc.save());
const plain = (doc: PDF): Uint8Array => doc.save({ compact: false });
const deflate = async (text: string): Promise<string> => {
  const packed = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer();
  return Array.from(new Uint8Array(packed), (b) => String.fromCharCode(b)).join("");
};
/** Two pages with one field in two places, and one field on each page alone. */
const spread = (): Uint8Array => {
  const at = (page: number, y: number): string => `/Subtype/Widget/Rect[72 ${y} 300 ${y + 20}]/P ${page} 0 R/F 4/DA(/F1 12 Tf 0 g)`;
  return pdf([
    "<</Type/Catalog/Pages 2 0 R/AcroForm<</Fields[8 0 R 11 0 R]/DR<</Font<</F1 3 0 R>>>>>>>>", "<</Type/Pages/Kids[4 0 R 6 0 R]/Count 2/MediaBox[0 0 612 792]>>",
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    "<</Type/Page/Parent 2 0 R/Contents 5 0 R/Resources<</Font<</F1 3 0 R>>>>/Annots[9 0 R 12 0 R]>>", stream("BT /F1 9 Tf 9 9 Td (one) Tj ET"),
    "<</Type/Page/Parent 2 0 R/Contents 7 0 R/Resources<</Font<</F1 3 0 R>>>>/Annots[10 0 R 13 0 R]>>", stream("BT /F1 9 Tf 9 9 Td (two) Tj ET"),
    "<</FT/Tx/T(both)/V(shared)/Kids[9 0 R 10 0 R]>>", `<</Parent 8 0 R${at(4, 600)}>>`, `<</Parent 8 0 R${at(6, 600)}>>`,
    "<</T(person)/Kids[12 0 R 13 0 R]>>", `<</Parent 11 0 R/FT/Tx/T(name)/V(Ada)${at(4, 500)}>>`, `<</Parent 11 0 R/FT/Tx/T(salary)/V(SECRET-VALUE)${at(6, 500)}>>`,
  ]);
};
const names = (doc: PDF): string[] => doc.fields().map((f) => `${f.name}@${f.pages.join()}`);

describe("fields go with their pages", () => {
  it("when a page is removed", async () => {
    const doc = await PDF.open(spread());
    doc.remove(1);
    expect(names(doc)).toEqual(["both@0", "person.name@0"]);
    expect(includes(await opened(doc), "SECRET-VALUE")).toBe(false);
    expect(names(await again(doc))).toEqual(["both@0", "person.name@0"]);
    doc.remove(0);
    expect(doc.fields()).toEqual([]);
  });

  it("when pages are copied, one by one or again", async () => {
    const doc = await PDF.open(spread());
    const first = doc.extract(0);
    expect(names(first)).toEqual(["both@0", "person.name@0"]);
    expect(includes(await opened(first), "SECRET-VALUE")).toBe(false);
    const out = await PDF.create();
    out.append(doc, { pages: 0 });
    out.append(doc, { pages: 1 });
    expect(names(out)).toEqual(["both@0,1", "person.name@0", "person.salary@1"]);
    out.append(doc);
    expect(names(out)).toEqual(["both@0,1", "person.name@0", "person.salary@1", "both_2@2,3", "person_2.name@2", "person_2.salary@3"]);
    out.fill({ both: "x", both_2: "y" }, { flatten: true });
    expect((await again(out)).pages.map(words)).toEqual(["one x Ada", "two x SECRET-VALUE", "one y Ada", "two y SECRET-VALUE"]);
    expect(names(doc.extract([0, 0]))).toEqual(["both@0", "person.name@0", "both_2@1", "person_2.name@1"]);
    expect(names(await PDF.merge([doc, doc]))).toHaveLength(6);
  });

  it("with the export names of a radio group", async () => {
    const box = (page: number): string => `/Subtype/Widget/Rect[9 9 29 29]/P ${page} 0 R/AP<</N<</a 8 0 R/Off 8 0 R>>>>`;
    const doc = await PDF.open(pdf([
      "<</Type/Catalog/Pages 2 0 R/AcroForm<</Fields[5 0 R]>>>>", "<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2/MediaBox[0 0 99 99]>>",
      "<</Type/Page/Parent 2 0 R/Annots[6 0 R]>>", "<</Type/Page/Parent 2 0 R/Annots[7 0 R]>>",
      "<</FT/Btn/Ff 32768/T(r)/Kids[6 0 R 7 0 R]/Opt[(first)(second)]>>", `<</Parent 5 0 R${box(3)}>>`, `<</Parent 5 0 R${box(4)}>>`,
      stream("", "/Type/XObject/Subtype/Form/BBox[0 0 9 9]"),
    ]));
    expect(includes(plain(doc.extract(1)), "/Opt [(second)]")).toBe(true);
    doc.remove(1);
    expect(includes(plain(doc), "/Opt [(first)]")).toBe(true);
  });

  it("and so does what the structure tree says", async () => {
    const doc = await PDF.open(pages(["one", "two"], "/StructTreeRoot 8 0 R", [
      "<</Type/StructTreeRoot/K[9 0 R 10 0 R 11 0 R]/ParentTree<</Nums[0[9 0 R]1[10 0 R]]>>>>",
      "<</Type/StructElem/S/P/P 8 0 R/Pg 4 0 R/K 0/ActualText(TEXT-ONE)>>", "<</Type/StructElem/S/Figure/P 8 0 R/Pg 6 0 R/K[0 1]/Alt(TEXT-TWO)>>",
      "<</Type/StructElem/S/Sect/P 8 0 R/T(Kept)/K[<</Type/MCR/Pg 4 0 R/MCID 3>><</Type/StructElem/S/Span/Pg 6 0 R/K 5/ActualText(INNER-TWO)>>]>>",
    ]));
    doc.remove(1);
    const bytes = await opened(doc);
    for (const gone of ["TEXT-TWO", "INNER-TWO", "(two)"]) expect(includes(bytes, gone), gone).toBe(false);
    for (const kept of ["TEXT-ONE", "(Kept)", "/MCID 3"]) expect(includes(bytes, kept), kept).toBe(true);
  });
});

describe("nothing of a removed page comes back", () => {
  const box = "/Type/XObject/Subtype/Form/BBox[0 0 9 9]";
  /** Page one links to page two in every way that would drag it along. The pages share one list of drawings. */
  const tied = (): Uint8Array => pdf([
    "<</Type/Catalog/Pages 2 0 R/AcroForm<</Fields[8 0 R 9 0 R 10 0 R]/XFA(XFA-SECRET)>>/StructTreeRoot 11 0 R>>", "<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2/MediaBox[0 0 99 99]/Resources 5 0 R>>",
    "<</Type/Page/Parent 2 0 R/Contents 6 0 R/Annots[8 0 R 13 0 R 14 0 R]>>", "<</Type/Page/Parent 2 0 R/Contents 7 0 R/Annots[9 0 R]>>",
    "<</Font<</F 15 0 R>>/XObject<</One 16 0 R/Two 17 0 R/Outer 18 0 R>>/Pattern<</P 19 0 R>>>>", stream("BT /F 9 Tf (ONE) Tj ET /Outer Do"),
    stream("BT /F 9 Tf (PAGE-SECRET) Tj ET /Two Do /Pattern cs /P scn 0 0 9 9 re f"),
    "<</FT/Btn/Ff 65536/T(reset)/Subtype/Widget/Rect[0 0 9 9]/P 3 0 R/A<</S/ResetForm/Fields[9 0 R]>>>>",
    "<</FT/Tx/T(two)/V(FIELD-SECRET)/Subtype/Widget/Rect[0 0 9 9]/P 4 0 R>>", "<</FT/Tx/T(lost)/V(LOST-SECRET)/Subtype/Widget/Rect[0 0 9 9]/P 4 0 R>>",
    "<</Type/StructTreeRoot/K 12 0 R>>", "<</S/P/P 11 0 R/ActualText(TREE-SECRET)/K[<</Type/StructElem/S/Span/P 12 0 R/Pg 3 0 R/K 0>><</Type/StructElem/S/Span/P 12 0 R/Pg 4 0 R/K 0>>]>>",
    "<</Type/Annot/Subtype/Link/Rect[0 0 9 9]/Dest[4 0 R/Fit]>>", "<</Type/Annot/Subtype/Link/Rect[0 0 9 9]/A<</S/GoTo/D[3 0 R/Fit]/SD[12 0 R/Fit]>>>>",
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>", stream("0 0 1 1 re f % INNER-ONE", box), stream("BT /F 9 Tf (DRAWN-SECRET) Tj ET", box), stream("/One Do", box),
    stream("BT /F 9 Tf (PATTERN-SECRET) Tj ET", "/Type/Pattern/PatternType 1/PaintType 1/TilingType 1/BBox[0 0 9 9]/XStep 9/YStep 9/Resources<<>>"),
  ]);
  const secrets = ["PAGE-SECRET", "FIELD-SECRET", "LOST-SECRET", "DRAWN-SECRET", "TREE-SECRET", "XFA-SECRET", "PATTERN-SECRET"];
  const found = (bytes: Uint8Array): string[] => secrets.filter((s) => includes(bytes, s));

  it("in a file that is saved, extracted, split, merged or stamped", async () => {
    const whole = await PDF.open(tied());
    expect(found(plain(whole))).toEqual(secrets);
    expect(found(plain(whole.extract(0)))).toEqual([]);
    expect(found(await opened([...whole.split(1)][0] as PDF))).toEqual([]);
    const doc = await PDF.open(tied());
    doc.remove(1);
    const target = await PDF.open(hello());
    target.stamp(doc);
    const parts = [doc, doc.extract(0), [...doc.split(1)][0] as PDF, await PDF.merge([doc, hello()]), target];
    for (const [i, out] of parts.entries()) {
      const bytes = await opened(out);
      expect(found(bytes), `case ${i}`).toEqual([]);
      expect(includes(bytes, "INNER-ONE"), `case ${i}`).toBe(true);
    }
  });

  it("and what is still drawn stays, also by drawings inside drawings", async () => {
    const doc = await PDF.open(tied());
    doc.remove(0);
    expect(found(await opened(doc))).toEqual(["PAGE-SECRET", "FIELD-SECRET", "LOST-SECRET", "DRAWN-SECRET", "PATTERN-SECRET"]);
    expect(includes(await opened(doc), "INNER-ONE")).toBe(false);
  });

  it("but nothing of its other copy goes with it", async () => {
    const field = "/FT/Tx/T(name)/V(Ada)/Subtype/Widget/Rect[0 0 99 9]";
    const doc = (await PDF.open(pages(["x"], "/AcroForm<</Fields[6 0 R]>>", [`<<${field}/P 4 0 R>>`], "/Annots[6 0 R]"))).extract([0, 0]);
    expect(names(doc)).toEqual(["name@0", "name_2@1"]);
    doc.remove(1);
    expect(names(await again(doc))).toEqual(["name@0"]);
    // One page object in two places, and a field that says it is on the other page.
    for (const file of [
      pdf(["<</Type/Catalog/Pages 2 0 R/AcroForm<</Fields[4 0 R]>>>>", "<</Type/Pages/Kids[3 0 R 3 0 R]/Count 2/MediaBox[0 0 99 99]>>", "<</Type/Page/Parent 2 0 R/Annots[4 0 R]>>", `<<${field}/P 3 0 R>>`]),
      pages(["x", "y"], "/AcroForm<</Fields[8 0 R]>>", [`<<${field}/P 4 0 R>>`], "/Annots[8 0 R]"),
    ]) {
      const twice = await PDF.open(file);
      twice.remove(0);
      expect(names(await again(twice))).toEqual(["name@0"]);
      expect(includes(plain(twice), "null")).toBe(false);
    }
  });

  it("when the form lists something that is no field", async () => {
    const doc = await PDF.open(pages(["Visible"], "/AcroForm<</Fields[3 0 R]>>"));
    expect(doc.extract(0).text()).toBe("Visible");
  });

  it("when its list of annotations leads elsewhere", async () => {
    const doc = await PDF.open(pdf(["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2/MediaBox[0 0 9 9]>>", "<</Type/Page/Parent 2 0 R/Annots[1 0 R 2 0 R 4 0 R]>>", "<</Type/Page/Parent 2 0 R>>"]));
    doc.remove(0);
    expect((await again(doc)).pageCount).toBe(1);
  });

  it("and other pages can still be added after it", async () => {
    const out = await PDF.create();
    const source = await PDF.open(spread());
    out.append(source, { pages: 0 });
    out.remove(0);
    out.append(source, { pages: 1 });
    expect(names(out)).toEqual(["both@0", "person.salary@0"]);
    out.append(source);
    expect(names(out)).toEqual(["both@0", "person.salary@0", "both_2@1,2", "person_2.name@1", "person_2.salary@2"]);
    expect(names(source.extract([0, 1, 1]))).toEqual(["both@0,1", "person.name@0", "person.salary@1", "both_2@2", "person_2.salary@2"]);
  });
});

describe("inline images", () => {
  it("do not hide the text after them", async () => {
    const image = "q BI /W 1 /H 1 /BPC 8 /CS /G ID";
    for (const middle of [" x EI Q", " xEI Q", " x EI(\\351) pop Q", " x EI (\xe9) pop Q", " E EI EI\nQ\n% \xe9\n"]) {
      const doc = await PDF.open(pdf([
        "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 99 99]>>", "<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>",
        stream(`${image}${middle} BT /F 9 Tf 9 9 Td (after) Tj ET`), "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
      ]));
      expect(doc.text(), middle).toBe("after");
    }
  });
});

describe("files with gaps", () => {
  it("get what every page and catalog must have", async () => {
    const doc = await PDF.open(pdf(["<</Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R>>"]));
    const bytes = plain(doc);
    for (const text of ["/Type /Catalog", "/MediaBox [0 0 612 792]", "/Resources <<>>"]) expect(includes(bytes, text), text).toBe(true);
  });

  it("keep fields that their parent does not list", async () => {
    const at = (y: number): string => `/Parent 6 0 R/Subtype/Widget/Rect[0 ${y} 9 ${y + 9}]/P 4 0 R/AS/Off/AP<</N<</a${y} 9 0 R>>>>`;
    const doc = await PDF.open(pages(["x"], "/AcroForm<</Fields[7 0 R 8 0 R]>>", [
      "<</FT/Btn/T(veg)/V/a0>>", `<<${at(0)}>>`, `<<${at(20)}>>`, stream("", "/Type/XObject/Subtype/Form/BBox[0 0 9 9]"),
    ], "/Annots[7 0 R 8 0 R]"));
    expect([...new Set(names(doc))]).toEqual(["veg@0"]);
    const part = doc.extract(0);
    expect(names(part)).toEqual(["veg@0"]);
    expect(part.fields()[0]?.states).toEqual(["a0", "a20", "Off"]);
  });

  it("read the same after saving, when a graphics state names a font that is not there", async () => {
    const doc = await PDF.open(pdf([
      "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 99 99]>>", "<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</ExtGState<</G<</Font[9 0 R 36]>>>>/Font<</F 5 0 R>>>>>>",
      stream("/F 9 Tf /G gs BT 9 9 Td (text) Tj ET"), "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    ]));
    expect(doc.text()).toBe("text");
    expect((await again(doc)).text()).toBe("text");
  });

  it("keep the last byte of a stream whose length is stored elsewhere", async () => {
    // A line feed before `endstream`, returns elsewhere. So only the stored length tells whether the last return is data.
    let text = "%PDF-1.7\r\n";
    const at: number[] = [];
    const add = (num: number, body: string): void => { at[num] = text.length; text += `${num} 0 obj\r\n${body}\r\nendobj\r\n`; };
    add(1, "<</Type/Catalog/Pages 2 0 R/Names<</EmbeddedFiles<</Names[(a)3 0 R]>>>>>>");
    add(2, "<</Type/Pages/Kids[]/Count 0>>");
    add(3, "<</Type/Filespec/F(a)/EF<</F 4 0 R>>>>");
    add(4, "<</Type/EmbeddedFile/Length 6 0 R>>stream\r\nAB\r\nendstream");
    add(5, "<</Type/ObjStm/N 1/First 4/Length 5>>stream\r\n6 0 3\r\nendstream");
    const place = (type: number, a: number, b: number): string => String.fromCharCode(type, a >> 8, a & 255, b);
    const table = [place(0, 0, 0), ...[1, 2, 3, 4, 5].map((n) => place(1, at[n] as number, 0)), place(2, 5, 0), place(1, text.length, 0)].join("");
    const start = text.length;
    add(7, `<</Type/XRef/Size 8/W[1 2 1]/Root 1 0 R/Length ${table.length}>>stream\r\n${table}\r\nendstream`);
    text += `startxref\r\n${start}\r\n%%EOF`;
    const doc = await PDF.open(Uint8Array.from(text, (c) => c.charCodeAt(0)));
    expect(doc.info().warnings).toEqual([]);
    expect(Array.from(doc.attachments()[0]?.data() ?? [])).toEqual([65, 66, 13]);
  });
});

describe("what a page draws comes along", () => {
  const form = (data: string, more = ""): string => stream(data, `/Type/XObject/Subtype/Form/BBox[0 0 99 99]${more}`);
  const type3 = "<</Type/Font/Subtype/Type3/FontBBox[0 0 9 9]/FontMatrix[1 0 0 1 0 0]/FirstChar 97/LastChar 97/Widths[9]/Encoding<</Differences[97/a]>>/CharProcs<</a 11 0 R>>>>";
  /** Two pages with one list of drawings. The first page draws A in some way, and the second draws B. */
  const two = (first: string, more: { lists?: string; page?: string; extra?: string[]; contents?: string } = {}): Uint8Array => pdf([
    "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2/MediaBox[0 0 99 99]>>",
    `<</Type/Page/Parent 2 0 R/Contents ${more.contents ?? "5 0 R"}/Resources 7 0 R${more.page ?? ""}>>`, "<</Type/Page/Parent 2 0 R/Contents 6 0 R/Resources 7 0 R>>",
    first, stream("/B Do"), `<</XObject<</A 8 0 R/B 9 0 R/F 10 0 R>>${more.lists ?? ""}>>`, form("0 0 1 1 re f % DRAWN-A"), form("0 0 1 1 re f % DRAWN-B"), ...(more.extra ?? []),
  ]);
  const picture = "q BI /W 1 /H 1 /BPC 8 /CS /G ID x EI";
  const cases: Record<string, Uint8Array> = {
    "by name": two(stream("/A Do")),
    "by a name with escapes": two(stream("/#41 Do")),
    "in content in two parts": two(stream("/A"), { contents: "[5 0 R 10 0 R]", extra: [stream(" Do")] }),
    "after an inline image": two(stream(`${picture} Q /A Do`)),
    "after an inline image without a space": two(stream("q BI /W 1 /H 1 /BPC 8 /CS /G ID xEI Q /A Do")),
    "after an inline image and a letter": two(stream(`${picture} (\xe9) pop Q /A Do`)),
    "in content that nobody can unpack": two(stream("/A Do", "/Filter/Nope")),
    "in a drawing without resources": two(stream("/F Do"), { extra: [form("/A Do")] }),
    "in a drawing with empty resources": two(stream("/F Do"), { extra: [form("/A Do", "/Resources<<>>")] }),
    "in a soft mask": two(stream("/G gs"), { lists: "/ExtGState<</G<</SMask<</S/Luminosity/G 10 0 R>>>>>>", extra: [form("/A Do")] }),
    "in a pattern": two(stream("/Pattern cs /P scn 0 0 9 9 re f"), { lists: "/Pattern<</P 10 0 R>>", extra: [stream("/A Do", "/PatternType 1/PaintType 1/TilingType 1/BBox[0 0 9 9]/XStep 9/YStep 9")] }),
    "in an annotation": two(stream("0 g"), { page: "/Annots[10 0 R]", extra: ["<</Type/Annot/Subtype/Stamp/Rect[0 0 9 9]/AP<</N 11 0 R>>>>", form("/A Do", "/Resources<<>>")] }),
    "in a state of a button": two(stream("0 g"), { page: "/Annots[10 0 R]", extra: ["<</Type/Annot/Subtype/Widget/Rect[0 0 9 9]/AS/On/AP<</N<</On 11 0 R>>>>>>", form("/A Do")] }),
    "in a glyph": two(stream("BT /T 1 Tf (a) Tj ET"), { lists: "/Font<</T 10 0 R>>", extra: [type3, stream("9 0 d0 /A Do")] }),
  };

  for (const [name, file] of Object.entries(cases)) {
    it(name, async () => {
      const doc = await PDF.open(file);
      expect(includes(await opened(doc.extract(0)), "DRAWN-A")).toBe(true);
      doc.remove(1);
      const left = await opened(doc);
      expect(includes(left, "DRAWN-A")).toBe(true);
      if (!/letter|nobody|without a space/.test(name)) expect(includes(left, "DRAWN-B")).toBe(false);
    });
  }
});

describe("a call that fails", () => {
  it("leaves the document as it was", async () => {
    const stop = (at: number) => (n: number): void => { if (n === at) throw new Error("stop"); };
    const doc = await PDF.open(form());
    doc.append(marked());
    doc.append(form());
    doc.label("before");
    const state = (): string => new TextDecoder("latin1").decode(plain(doc));
    const before = state();
    const logo = await PDF.open(pages(["Logo"]));
    for (const [i, call] of [
      () => doc.stamp(logo, { onProgress: stop(3) }), () => doc.stamp(doc, { onProgress: stop(3), opacity: 0.5 }), () => doc.label("x", { onProgress: stop(4), opacity: 0.2 }),
      () => doc.fill({ name: "Ada", agree: true, city: "ي" }, { flatten: true }), () => doc.attach("a", "b", { type: 5 as never }),
      () => doc.append(hello(), { onProgress: 5 } as never),
    ].entries()) {
      try {
        call();
      } catch {
        expect(state() === before, `call ${i}`).toBe(true);
      }
    }
    doc.stamp(logo);
    expect(doc.search("Logo")).toHaveLength(doc.pageCount);
    expect((await again(doc)).search("Logo")).toHaveLength(doc.pageCount);
  });

  it("takes back whatever a progress function changed", async () => {
    const doc = await PDF.open(form());
    doc.append(marked());
    doc.append(hostile());
    const before = plain(doc);
    const text = doc.text();
    const changes: ((d: PDF) => unknown)[] = [
      (d) => d.clean({ links: true, metadata: true }), (d) => d.fill({ name: "Ada" }), (d) => d.append(d, { pages: 0, title: "t" }), (d) => d.stamp(d, { sourcePage: 1 }),
      (d) => d.addBlankPage({ width: 9, height: 9 }, 0), (d) => d.page(0).strip({ text: true, images: true }), (d) => d.page(0).highlight({ x0: 1, y0: 1, x1: 9, y1: 9 }),
      (d) => d.rotate(90), (d) => d.remove(0), (d) => d.reorder([...d.pages.keys()].reverse()), (d) => d.flatten({ annotations: true }), (d) => d.setMetadata({ title: "T" }), (d) => d.addBookmark("B"),
      (d) => d.removeBookmarks(), (d) => d.attach("n", "x"), (d) => d.save({ dedupe: true }), (d) => d.encrypt({ userPassword: "u" }),
    ];
    for (const [i, change] of [...changes, (d: PDF) => { for (const c of changes) c(d); }].entries()) {
      expect(() => doc.label("x", { onProgress: () => { change(doc); throw new Error("stop"); } }), `change ${i}`).toThrow("stop");
      expect(includes(plain(doc), "/Encrypt"), `change ${i}`).toBe(false);
      expect(plain(doc).length === before.length && plain(doc).every((b, k) => b === before[k]), `change ${i}`).toBe(true);
      expect(doc.text()).toBe(text);
    }
  });

  it("leaves no numbers behind that lead to something else", async () => {
    const stop = (): never => { throw new Error("stop"); };
    const doc = await PDF.open(hello());
    let lost: Page | undefined;
    expect(() => doc.label("x", { opacity: 0.5, onProgress: () => { [lost] = doc.append(hello()); stop(); } })).toThrow("stop");
    expect(() => doc.label("x", { opacity: 0.5, onProgress: stop })).toThrow("stop");
    const states = Array.from({ length: 30 }, (_, i) => `/G${i} ${4 + i} 0 R`).join("");
    doc.append(pdf([
      "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 9 9]>>", `<</Type/Page/Parent 2 0 R/Resources<</ExtGState<<${states}>>>>>>`,
      ...Array.from({ length: 30 }, () => "<</Type/ExtGState/ca 0/CA 0>>"),
    ]));
    for (let i = 0; i < 9; i++) doc.append(hello(), { pages: 0 });
    expect(lost?.index).toBe(-1);
    doc.label("watermark", { opacity: 0.5, pages: 0 });
    expect(includes(plain(doc.extract(0)), "/ca 0.5")).toBe(true);
  });

  it("inside a progress function makes the call around it fail", async () => {
    const doc = await PDF.open(hello());
    const before = plain(doc);
    const inner = (): void => {
      try {
        doc.label("inner", { onProgress: () => { throw new Error("inner"); } });
      } catch { /* the program goes on */ }
    };
    expect(() => doc.label("outer", { onProgress: inner })).toThrow("inner");
    expect(plain(doc)).toEqual(before);
    doc.label("outer", { onProgress: () => doc.page(0).rotation });
    expect(doc.search("outer")).toHaveLength(3);
  });

  it("when there is no room for more objects", async () => {
    const doc = await PDF.open(hello(), { limits: { objects: 18 } });
    const before = plain(doc);
    expect(() => doc.append(marked())).toThrow(expect.objectContaining({ limit: "content" }));
    expect(doc.pageCount).toBe(3);
    expect(plain(doc)).toEqual(before);
    expect(() => { for (let i = 0; i < 30; i++) doc.addBlankPage({ width: 9, height: 9 }); }).toThrow(LimitError);
    const count = doc.pageCount;
    expect((await again(doc)).pageCount).toBe(count);
    doc.remove(0);
    expect((await again(doc)).pageCount).toBe(count - 1);
  });

  it("does not use up the document", async () => {
    const doc = await PDF.open(hello());
    for (let i = 0; i < 1100; i++) expect(() => doc.append(new Uint8Array(9))).toThrow(PdfError);
    doc.append(hello());
    expect(doc.pageCount).toBe(6);
  });
});

describe("pages", () => {
  it("that are listed twice are there twice", async () => {
    const doc = await PDF.open(pdf(["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R 4 0 R 3 0 R]/Count 3/MediaBox[0 0 99 99]>>", "<</Type/Page/Parent 2 0 R/Rotate 90>>", "<</Type/Page/Parent 2 0 R>>"]));
    expect(doc.pages.map((p) => p.rotation)).toEqual([90, 0, 90]);
    doc.page(0).rotate(90);
    expect((await again(doc)).pages.map((p) => p.rotation)).toEqual([180, 0, 90]);
  });

  it("keep their labels when they move", async () => {
    const doc = await PDF.open(marked());
    const labels = (d: PDF): string[] => d.pages.map((p) => p.label);
    doc.reorder([2, 0, 1]);
    expect(labels(await again(doc))).toEqual(["A-7", "i", "ii"]);
    doc.remove(1);
    expect(labels(doc)).toEqual(["A-7", "ii"]);
    expect(labels(doc.extract([1, 0]))).toEqual(["ii", "A-7"]);
    expect(labels(await PDF.merge([hello(), doc]))).toEqual(["1", "2", "3", "A-7", "ii"]);
    const blank = await PDF.open(marked());
    blank.addBlankPage({ width: 9, height: 9 }, 1);
    expect(labels(blank)).toEqual(["i", "2", "ii", "A-7"]);
  });

  it("end where the media box ends", async () => {
    const page = (await PDF.open(pages(["x"], "", [], "/CropBox[-100 -100 1000 500]"))).page(0);
    expect(page.box()).toEqual({ x0: 0, y0: 0, x1: 612, y1: 500 });
    expect((await PDF.open(pages(["x"], "", [], "/CropBox[5000 0 6000 500]"))).page(0).width).toBe(612);
    for (const bad of [{ x0: 0, y0: 0, x1: 1e21, y1: 5 }, { x0: 0, y0: 0, x1: 0.00001, y1: 5 }, { x0: 700, y0: 0, x1: 800, y1: 50 }]) expect(() => page.crop(bad)).toThrow(ArgumentError);
  });

  it("can be stamped with one of themselves without repeating the stamp", async () => {
    const doc = await PDF.open(pages(["ONE", "TWO"]));
    doc.stamp(doc, { sourcePage: 0, scale: 0.5, position: "bottom" });
    expect(doc.pages.map(words)).toEqual(["ONE ONE", "TWO ONE"]);
  });

  it("can be stamped while other documents are stamped in between", async () => {
    const doc = await PDF.open(hello());
    const logo = await PDF.open(pages(["Logo"]));
    const others = await Promise.all(["a", "b", "c", "d", "e"].map((c) => PDF.open(pages([c]))));
    doc.stamp(logo, { onProgress: (n) => { if (n === 1) for (const o of [...others, doc]) doc.stamp(o, { pages: 0, scale: 0.1 }); } });
    expect(doc.search("Logo", { pages: [1, 2] })).toHaveLength(2);
  });
});

describe("the only page", () => {
  it("can be removed, whatever is wrong with the page tree", async () => {
    const page = "<</Type/Page/MediaBox[0 0 9 9]>>";
    const linked = "<</Type/Catalog/Pages 2 0 R/OpenAction[4 0 R/Fit]>>";
    for (const objects of [
      ["<</Type/Catalog/Pages 2 0 R>>", page], [page, "<</Type/Pages/Kids[1 0 R]/Count 1>>"], [page],
      [linked, "<</Type/Pages/Kids[3 0 R]/Count 1>>", page, "<</Type/Page/MediaBox[0 0 5 5]>>"],
    ]) {
      const doc = await PDF.open(pdf(objects));
      expect(doc.pageCount, objects[0]).toBe(1);
      expect((await again(doc)).pageCount, objects[0]).toBe(1);
      doc.remove(0);
      expect((await again(doc)).pageCount, objects[0]).toBe(0);
    }
  });

  it("is one number in an encoding, however it is written", async () => {
    const font = "<</Type/Font/Subtype/Type1/BaseFont/X/Encoding<</Differences[65.0/B 0.4/C]>>>>";
    const doc = await PDF.open(pdf(["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 99 99]>>",
      "<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>", stream("BT /F 9 Tf 9 9 Td (A\\000) Tj ET"), font]));
    expect(doc.text()).toBe("BC");
    expect((await again(doc)).text()).toBe("BC");
  });
});

describe("cleaning", () => {
  const page = (font: string): Uint8Array => pdf([
    "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 99 99]>>",
    `<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</Font<</F1 5 0 R/${font} 5 0 R>>/XObject<</AA 6 0 R/JS 6 0 R/EF 6 0 R/OnInstantiate 6 0 R>>>>>>`,
    stream(`BT /F1 9 Tf 9 50 Td (first) Tj /${font} 9 Tf 0 -9 Td (second) Tj ET /AA Do /JS Do`), "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    stream("0 0 9 9 re f", "/Type/XObject/Subtype/Form/BBox[0 0 9 9]"),
  ]);

  it("leaves fonts and drawings alone, whatever their names are", async () => {
    for (const font of ["JS", "AA", "EF", "RF", "OnInstantiate", "S"]) {
      const doc = await PDF.open(page(font));
      expect(doc.audit(), font).toEqual([]);
      expect(doc.clean(), font).toEqual([]);
      expect(doc.text(), font).toBe("first\nsecond");
      expect(includes(plain(doc), "/JS 6 0 R") || includes(plain(doc), "/JS "), font).toBe(true);
    }
  });

  it("takes a graphics state for what it is, and ends when a page is dressed up", async () => {
    const doc = await PDF.open(pdf(["<</Type/Catalog/Pages 2 0 R/F(x)/RF<</F 4 0 R>>>>", "<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 99 99]>>",
      "<</Type/Page/Parent 2 0 R/F(x)/RF<</F 4 0 R>>/EF<</F 4 0 R>>/Resources<</ExtGState<</AA<</SMask<</S/Luminosity/G 5 0 R>>>>>>>>>>", stream("DATA"), stream("", "/Type/XObject/Subtype/Form/BBox[0 0 9 9]")]));
    expect(doc.clean()).toEqual([{ kind: "embedded-file", count: 2 }]);
    expect(doc.pageCount).toBe(1);
    expect(includes(plain(doc), "/Luminosity")).toBe(true);
    expect(includes(await opened(doc), "DATA")).toBe(false);
  });

  it("does not lose pages when something hides in the page tree", async () => {
    for (const trap of ["/JS(x)", "/S/Launch/F(cmd)", "/EF<</F 4 0 R>>/F(x)", "/AA<</O<</S/JavaScript/JS(x)>>>>"]) {
      const doc = await PDF.open(pdf(["<</Type/Catalog/Pages 2 0 R>>", `<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 99 99]${trap}>>`, "<</Type/Page/Parent 2 0 R>>", stream("")]));
      doc.clean();
      const back = await again(doc);
      expect(back.pageCount, trap).toBe(1);
      expect(back.audit(), trap).toEqual([]);
    }
  });

  it("is not fooled by a disguise", async () => {
    for (const action of [
      "<</Type/StructElem/S/GoToE/T<</R/C/N(x)>>>>", "<</Type/StructElem/S/Sound/Sound 9 0 R>>", "<</Type/Font/S/JavaScript/JS 9 0 R>>",
      "<</Type/Filespec/F(x.exe)/RF<</F[(x.exe)9 0 R]>>>>", "<</S/GoTo/D[4 0 R/Fit]/JS(app.alert\\(1\\))>>",
    ]) {
      const doc = await PDF.open(pages(["x"], "", ["<</Type/Annot/Subtype/Link/Rect[0 0 9 9]/A 7 0 R/AA<</Type/Font/E 7 0 R>>>>", action, "null", stream("DATA", "/Subtype/Form")], "/Annots[6 0 R]"));
      expect(doc.audit().filter((f) => f.severity !== "info").length, action).toBeGreaterThan(0);
      doc.clean();
      expect(doc.audit().filter((f) => f.severity !== "info"), action).toEqual([]);
      expect(includes(await opened(doc), "DATA"), action).toBe(false);
    }
  });
});

describe("lists of references", () => {
  it("have no holes after cleaning", async () => {
    const doc = await PDF.open(pages(["x"], "", ["<</Type/Annot/Subtype/FileAttachment/Rect[0 0 9 9]/FS 7 0 R>>", "<</Type/Filespec/F(x)/EF<</F 8 0 R>>>>", stream("MZ")], "/Annots[6 0 R]/AF[7 0 R]"));
    expect(doc.clean()).toEqual([{ kind: "embedded-file", count: 2 }]);
    expect(includes(plain(doc), "null")).toBe(false);
  });
});

describe("stripping", () => {
  it("keeps hidden layers hidden", async () => {
    const doc = await PDF.open(pdf([
      "<</Type/Catalog/Pages 2 0 R/OCProperties<</OCGs[5 0 R]/D<</OFF[5 0 R]>>>>>>", "<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 99 99]>>",
      "<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</Properties<</L 5 0 R/T 6 0 R>>/Font<</F1 7 0 R>>>>>>",
      stream("/OC /L BDC 0 0 99 99 re f EMC /P <</ActualText(secret)>> BDC BT /F1 9 Tf (secret) Tj ET EMC /P /T BDC EMC"), "<</Type/OCG/Name(Hidden)>>", "<</ActualText(secret too)>>",
      "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    ]));
    doc.page(0).strip({ text: true });
    const bytes = await opened(await PDF.open(doc.save()));
    expect(includes(bytes, "secret")).toBe(false);
    expect(includes(bytes, "/OC /L BDC")).toBe(true);
    expect(includes(bytes, "(Hidden)")).toBe(true);
  });

  it("reaches the copies of the text", async () => {
    const doc = await PDF.open(pages(["x", "y"], "/StructTreeRoot 8 0 R", [
      "<</Type/StructTreeRoot/K[9 0 R 10 0 R]>>", "<</Type/StructElem/S/P/P 8 0 R/Pg 4 0 R/K 0/ActualText(TREE-ONE)>>", "<</Type/StructElem/S/P/P 8 0 R/Pg 6 0 R/K 0/ActualText(TREE-TWO)>>",
    ]));
    doc.page(0).strip({ text: true });
    expect(includes(await opened(doc), "TREE-ONE")).toBe(false);
    expect(includes(plain(doc), "TREE-TWO")).toBe(true);
  });

  it("keeps what a very deep structure tree says about other pages", async () => {
    const deep = Array.from({ length: 130 }, (_, i) => `<</Type/StructElem/S/Div/P ${i + 9} 0 R/K ${i === 129 ? "0" : `${i + 11} 0 R`}/Pg 4 0 R>>`);
    const doc = await PDF.open(pages(["x", "y"], "/StructTreeRoot 8 0 R", ["<</Type/StructTreeRoot/K[9 0 R 10 0 R]>>", "<</Type/StructElem/S/P/P 8 0 R/Pg 4 0 R/K 1/Alt(KEPT)>>", ...deep]));
    doc.page(1).strip({ text: true });
    expect(includes(plain(doc), "/StructTreeRoot")).toBe(true);
    expect(includes(plain(doc), "KEPT")).toBe(true);
  });

  it("reaches patterns and masks", async () => {
    const image = stream("\xff\x00\x00", "/Type/XObject/Subtype/Image/Width 1/Height 1/BitsPerComponent 8/ColorSpace/DeviceRGB");
    const doc = await PDF.open(pdf([
      "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 99 99]>>",
      "<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</Pattern<</P1 5 0 R>>/ExtGState<</G1<</SMask<</S/Luminosity/G 6 0 R>>>>>>>>>>",
      stream("/G1 gs /Pattern cs /P1 scn 0 0 99 99 re f"),
      stream("BT /F 9 Tf (PATTERNSECRET) Tj ET /I Do", "/Type/Pattern/PatternType 1/PaintType 1/TilingType 1/BBox[0 0 9 9]/XStep 9/YStep 9/Resources<</Font<</F 8 0 R>>/XObject<</I 7 0 R>>>>"),
      stream("BT /F 9 Tf (MASKSECRET) Tj ET", "/Type/XObject/Subtype/Form/BBox[0 0 9 9]/Resources<</Font<</F 8 0 R>>>>"), image, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    ]));
    expect(includes(await opened(doc), "PATTERNSECRET")).toBe(true);
    doc.page(0).strip({ text: true, images: true });
    const bytes = await opened(doc);
    for (const gone of ["PATTERNSECRET", "MASKSECRET", "/Subtype /Image"]) expect(includes(bytes, gone), gone).toBe(false);
    expect(includes(bytes, "/PatternType 1")).toBe(true);
  });
});

describe("flattening", () => {
  const one = (field: string, catalog = "", extra: string[] = []): Uint8Array =>
    pages(["x"], `/AcroForm<</Fields[6 0 R]/DA(/F1 12 Tf 0 g)/DR<</Font<</F1 3 0 R>>>>${catalog}>>`, // The first of two equal keys counts.
    [`<<${field}/FT/Tx/T(t)/Subtype/Widget/Rect[72 600 300 620]>>`, stream("", "/Type/XObject/Subtype/Form/BBox[0 0 9 9]"), ...extra], "/Annots[6 0 R]");

  it("draws the value when the form asks viewers to do so", async () => {
    const doc = await PDF.open(one("/V(Ada Lovelace)/AP<</N 7 0 R>>", "/NeedAppearances true"));
    doc.flatten();
    expect(doc.text()).toBe("x\nAda Lovelace");
  });

  it("draws every value before it draws other annotations", async () => {
    const doc = await PDF.open(one("/V(Ada Lovelace)"));
    doc.flatten({ annotations: true });
    expect(doc.text()).toBe("x\nAda Lovelace");
  });

  it("does not take an empty picture for the value", async () => {
    const doc = await PDF.open(one("/V<FEFF0633064406270645>/AP<</N 7 0 R>>", "/NeedAppearances true"));
    expect(() => doc.flatten()).toThrow(UnsupportedError);
    expect(doc.fields()[0]?.value).toBe("سلام");
  });

  it("shows every option of a list box, and forgets the XML form", async () => {
    const doc = await PDF.open(one("/FT/Ch/Opt[(red)(green)(blue)]/V(green)/Rect[72 500 300 620]", "/XFA(old value)"));
    doc.fill({ t: "red" });
    expect(includes(plain(doc), "old value")).toBe(false);
    doc.fill({ t: "blue" }, { flatten: true });
    expect(doc.text()).toBe("x\nred\ngreen\nblue");
  });

  it("shows the chosen option of a list box that is too small for all", async () => {
    const options = Array.from({ length: 20 }, (_, i) => `(opt${i})`).join("");
    const list = async (fill: string | string[]): Promise<string> => {
      const doc = await PDF.open(one(`/FT/Ch/Ff 2097152/Opt[${options}]/Rect[72 600 300 640]`));
      doc.fill({ t: fill }, { flatten: true });
      return doc.text().replace(/\n/g, " ");
    };
    expect(await list("opt1")).toBe("x opt0 opt1 opt2");
    expect(await list("opt15")).toBe("x opt15 opt16 opt17");
    expect(await list(["opt2", "opt9"])).toBe("x opt2 opt9");
  });

  it("does not take an old value for the new one", async () => {
    const shows = (text: string): Uint8Array => pdf([
      "<</Type/Catalog/Pages 2 0 R/AcroForm<</Fields[4 0 R]/NeedAppearances true/DA(/Helv 12 Tf 0 g)/DR<</Font<</Helv 7 0 R>>>>>>>>", "<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 612 792]>>",
      "<</Type/Page/Parent 2 0 R/Annots[4 0 R]>>", "<</FT/Tx/T(name)/V<FEFF06330644062706450020>/Subtype/Widget/F 4/Rect[72 600 300 620]/AP<</N 6 0 R>>>>",
      "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding<</Differences[97/uni0633/uni0644/uni0627/uni0645]>>>>",
      stream(`BT /H 12 Tf 2 5 Td (${text}) Tj ET`, "/Type/XObject/Subtype/Form/BBox[0 0 228 20]/Resources<</Font<</H 5 0 R>>>>"), "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    ]);
    const old = await PDF.open(shows("ddd"));
    expect(() => old.flatten()).toThrow(UnsupportedError);
    const right = await PDF.open(shows("dcba"));
    right.flatten();
    expect(right.text()).toBe("سلام");
  });

  it("leaves out what is not for the screen, and keeps layers", async () => {
    const hidden = await PDF.open(one("/V(no view)/F 32"));
    hidden.flatten();
    expect(hidden.text()).toBe("x");
    const layer = await PDF.open(one("/V(on a layer)/OC 8 0 R", "", ["<</Type/OCG/Name(L)>>"]));
    layer.flatten();
    expect(includes(plain(layer), "/Bl0 8 0 R") || /\/Properties/.test(new TextDecoder("latin1").decode(plain(layer)))).toBe(true);
  });

  it("does not turn letters into question marks", async () => {
    const doc = await PDF.open(form());
    expect(() => doc.fill({ agree: true, name: "أحمد" }, { flatten: true })).toThrow(ArgumentError);
    expect(doc.fields().map((f) => f.value)).toEqual((await PDF.open(form())).fields().map((f) => f.value));
    doc.fill({ name: "أحمد" });
    expect(doc.fields()[0]?.value).toBe("أحمد");
    expect(includes(plain(doc), "/NeedAppearances true")).toBe(true);
    expect(() => doc.flatten()).toThrow(UnsupportedError);
  });
});

describe("arguments of the wrong kind", () => {
  it("are an ArgumentError, and nothing else happens", async () => {
    const doc = await PDF.open(pages(["TOP-SECRET-PAGE", "public"]));
    doc.remove(0);
    const bad = (value: unknown): never => value as never;
    for (const [i, call] of [
      () => doc.attach("a", "x", { type: bad(1), description: "abc" }), () => doc.attach(bad(1), "x"), () => doc.attach("a", bad({})),
      () => doc.append(hello(), { title: bad(2024) }), () => doc.append(hello(), { pages: bad(null) }), () => doc.append(hello(), { password: bad(5) }), () => doc.append(bad("x")),
      () => doc.addBookmark("x", { url: bad(new URL("https://example.com/")) }), () => doc.addBookmark(bad(5)), () => doc.addBookmark("x", { parent: bad({}) }),
      () => doc.addBookmark("x", { parent: 1.5 }), () => doc.addBlankPage(bad(undefined)), () => doc.addBlankPage({ width: bad("9"), height: 9 }),
      () => doc.page(bad(undefined)), () => doc.remove(bad(undefined)), () => doc.extract(bad(undefined)), () => doc.page(0).crop(bad(undefined)), () => doc.page(0).highlight(bad(undefined)),
      () => doc.encrypt(bad(undefined)), () => doc.encrypt({ userPassword: bad(5) }), () => doc.encrypt({ ownerPassword: "a", permissions: bad({ prnt: false }) }),
      () => doc.stamp(doc, { sourcePage: bad([]) }), () => doc.stamp(doc, { onProgress: bad(1) }), () => doc.stamp(doc, { position: bad(null) }), () => doc.label(bad(5)),
      () => doc.label("x", { size: bad("12") }), () => doc.label("x", { color: bad(5) }), () => doc.search(bad(5)), () => doc.search("x", { limit: bad("5") }), () => doc.text({ separator: bad(5) }),
      () => doc.setMetadata({ title: bad(5) }), () => doc.setMetadata({ custom: bad({ a: 5 }) }), () => doc.setMetadata({ created: new Date(8.64e15) }), () => doc.setMetadata(bad(5)),
      () => doc.fill(bad(5)), () => doc.page(0).box(bad("constructor")), () => safeName(bad(5)), () => doc.page(0).strip(bad(5)),
      () => doc.fill(bad({ x: Symbol("x") })), () => doc.page(0).toView(bad(undefined)), () => doc.page(0).toView({ x0: 0, y0: 0, x1: 1, y1: 1 }, bad("2")),
      () => doc.encrypt({ userPassword: "\u200b\u200d" }), () => doc.encrypt({ userPassword: "pass", ownerPassword: "pa\u00adss", permissions: { print: false } }),
    ].entries()) expect(call, `call ${i}`).toThrow(ArgumentError);
    await expect(PDF.open(hello(), { password: bad(5) })).rejects.toThrow(ArgumentError);
    await expect(PDF.open(hello(), { limits: bad(5) })).rejects.toThrow(ArgumentError);
    await expect(PDF.merge(bad(hello()))).rejects.toThrow(ArgumentError);
    expect((await PDF.open(hello(), bad(null))).pageCount).toBe(3);
    expect((await PDF.open(hello(), { limits: bad(null) })).pageCount).toBe(3);
    expect(doc.clean(bad(null))).toEqual([]);
    expect(doc.text()).toBe("public");
    expect(includes(await opened(doc), "TOP-SECRET-PAGE")).toBe(false);
  });
});

describe("results", () => {
  it("cannot fill the memory of JavaScript", async () => {
    const long = await deflate(`(${"a".repeat(3 << 20)})`);
    // Many metadata entries that lead to one long text.
    const doc = await PDF.open(pdf([
      "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[]/Count 0>>", stream(long, "/Type/ObjStm/N 1/First 4/Filter/FlateDecode"),
      `<<${Array.from({ length: 40 }, (_, i) => `/K${i} 5 0 R`).join("")}>>`, `(${"a".repeat(1 << 20)})`,
    ], "/Info 4 0 R"));
    expect(() => doc.metadata()).toThrow(expect.objectContaining({ name: "LimitError", limit: "content" }));
    const one = pdf([
      "<</Type/Catalog/Pages 2 0 R>>", `<</Type/Pages/Kids[${Array.from({ length: 150 }, (_, i) => `${5 + i} 0 R`).join(" ")}]/Count 150/MediaBox[0 0 9 9]/Resources<</Font<</F 4 0 R>>>>>>`,
      stream(`BT /F 1 Tf (${"b".repeat(100_000)}) Tj ET`), "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>", ...Array.from({ length: 150 }, () => "<</Type/Page/Parent 2 0 R/Contents 3 0 R>>"),
    ]);
    const small = await PDF.open(one, { limits: { memory: 40 << 20 } });
    expect(() => small.text()).toThrow(expect.objectContaining({ name: "LimitError", limit: "content" }));
    expect(small.text({ pages: 3 })).toHaveLength(100_000);
  });

  it("are quick for names of any length", () => {
    const start = Date.now();
    expect(safeName(`a${" ".repeat(1_000_000)}b.pdf`)).toMatch(/^a .*\.pdf$/);
    expect(safeName(`${".".repeat(1_000_000)}x`)).toBe("x");
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it("are read from a Response only as far as the limit goes", async () => {
    let given = 0;
    const body = new ReadableStream<Uint8Array>({ pull: (c) => { given++; if (given > 1000) c.close(); else c.enqueue(new Uint8Array(100_000)); } });
    await expect(PDF.open(new Response(body), { limits: { input: 1_000_000 } })).rejects.toThrow(LimitError);
    expect(given).toBeLessThan(50);
  });
});

describe("other things", () => {
  it("attachments need names of their own", async () => {
    const doc = await PDF.open(hello());
    doc.attach("a", "1");
    expect(() => doc.attach("a", "2")).toThrow(ArgumentError);
    doc.attach("ä", new Uint8Array());
    expect((await again(doc)).attachments().map((f) => [f.name, f.size])).toEqual([["a", 1], ["ä", 0]]);
  });

  it("addresses are ASCII", async () => {
    const doc = await PDF.open(hello());
    doc.addBookmark("x", { url: "https://example.com/ü?q=1 2" });
    expect((await again(doc)).bookmarks()[0]?.url).toBe("https://example.com/%C3%BC?q=1%202");
  });

  it("metadata keep the entry that is not text", async () => {
    const doc = await PDF.open(pages(["x"]).slice());
    doc.setMetadata({ title: "T", custom: { Trapped: "True" } });
    expect(includes(plain(doc.extract(0)), "/Trapped /True")).toBe(true);
  });

  it("a field type with a strange name is a field type", async () => {
    const doc = await PDF.open(pages(["x"], "/AcroForm<</Fields[6 0 R]>>", ["<</FT/constructor/T(t)>>"]));
    expect(typeof doc.fields()[0]?.type).toBe("string");
  });

  it("invisible characters in a password do not count", async () => {
    const doc = await PDF.open(hello());
    doc.encrypt({ userPassword: "pass\u00adword\u3000\u200bx" });
    expect((await PDF.open(doc.save(), { password: "password x" })).pageCount).toBe(3);
    expect((await PDF.open(doc.save(), { password: "pass\u00adword\u3000\u200bx" })).pageCount).toBe(3);
  });

  it("many fields are filled in at once", async () => {
    const fields = Array.from({ length: 3000 }, (_, i) => `<</FT/Tx/T(f${i})/Rect[0 0 99 9]>>`);
    const doc = await PDF.open(pages(["x"], `/AcroForm<</Fields[${fields.map((_, i) => `${6 + i} 0 R`).join(" ")}]>>`, fields), { limits: { work: 2000 } });
    doc.fill(Object.fromEntries(fields.map((_, i) => [`f${i}`, `v${i}`])));
    expect(doc.fields().every((f, i) => f.value === `v${i}`)).toBe(true);
  });

  it("a long name full of dots costs nothing", async () => {
    const fields = Array.from({ length: 5000 }, (_, i) => `<</FT/Tx/T(f${i})/Parent 6 0 R>>`);
    const doc = await PDF.open(pages(["x"], "/AcroForm<</Fields[6 0 R]>>", [`<</T(${"a.".repeat(400)})/Kids[${fields.map((_, i) => `${7 + i} 0 R`).join(" ")}]>>`, ...fields]));
    const start = Date.now();
    expect(() => doc.fill({ nope: "x" })).toThrow(/there is no form field "nope"/);
    expect(Date.now() - start).toBeLessThan(3000);
  });

  it("every error is a PdfError", async () => {
    for (const input of [null, undefined, 5, "x", {}, [], new Uint8Array(), new ArrayBuffer(0)]) await expect(PDF.open(input as never)).rejects.toThrow(PdfError);
  });
});
