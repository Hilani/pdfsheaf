import { ArgumentError, ClosedError, LimitError, PDF, PasswordError, PdfError } from "pdfsheaf";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encrypted } from "../fixtures.js";
import { form, hello, includes, pages, pdf, stream } from "../samples.js";

const unbase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const deflate = async (data: Uint8Array<ArrayBuffer>): Promise<string> => {
  const packed = new Response(new Blob([data]).stream().pipeThrough(new CompressionStream("deflate")));
  return new Uint8Array(await packed.arrayBuffer()).reduce((s, b) => s + String.fromCharCode(b), "");
};

describe("encryption", () => {
  it("writes AES-256 that needs the password", async () => {
    const doc = await PDF.open(hello());
    doc.encrypt({ userPassword: "öppna", ownerPassword: "ägare", permissions: { print: false, copy: false } });
    const bytes = doc.save({ compact: false });
    expect(includes(bytes, "Hello")).toBe(false);
    await expect(PDF.open(bytes)).rejects.toMatchObject({ name: "PasswordError", code: "password_needed" });
    await expect(PDF.open(bytes, { password: "x" })).rejects.toMatchObject({ code: "password_wrong" });
    const user = await PDF.open(bytes, { password: "öppna" });
    expect(user.info()).toMatchObject({ encrypted: true, encryption: "AES-256", access: "user", permissions: { print: false, copy: false, modify: true } });
    expect(user.text()).toContain("Hello world");
    expect((await PDF.open(bytes, { password: "ägare" })).info().access).toBe("owner");
    // The same password typed on a system that takes letters apart.
    expect((await PDF.open(bytes, { password: "öppna".normalize("NFD") })).pageCount).toBe(3);
  });

  it("never uses the same random bytes twice", async () => {
    const doc = await PDF.open(hello());
    doc.encrypt({ userPassword: "a" });
    const [one, two] = [doc.save(), doc.save()];
    expect(one).not.toEqual(two);
    expect((await PDF.open(two, { password: "a" })).pageCount).toBe(3);
  });

  it("saves without encryption unless asked", async () => {
    const doc = await PDF.open(hello());
    doc.encrypt({ userPassword: "a" });
    const locked = await PDF.open(doc.save(), { password: "a" });
    expect((await PDF.open(locked.save())).info().encrypted).toBe(false);
    doc.decrypt();
    expect((await PDF.open(doc.save())).info().encrypted).toBe(false);
  });

  it("opens with only an owner password set, and keeps permissions honest", async () => {
    const doc = await PDF.open(hello());
    doc.encrypt({ ownerPassword: "boss", permissions: { modify: false } });
    expect((await PDF.open(doc.save())).info()).toMatchObject({ access: "user", permissions: { modify: false, print: true } });
    for (const bad of [{}, { userPassword: "a", permissions: { print: false } }, { userPassword: "a", ownerPassword: "a", permissions: { print: false } }, { userPassword: "x".repeat(128) }]) {
      expect(() => doc.encrypt(bad)).toThrow(ArgumentError);
    }
  });

  it("reads files that qpdf encrypted, old methods included", async () => {
    for (const [name, file] of Object.entries(encrypted)) {
      const bytes = unbase64(file.data);
      await expect(PDF.open(bytes), name).rejects.toThrow(PasswordError);
      for (const [password, access] of [[file.user, "user"], [file.owner, "owner"]] as const) {
        const doc = await PDF.open(bytes, { password });
        expect(doc.info(), name).toMatchObject({ encrypted: true, encryption: file.method, access });
        expect(doc.text(), name).toContain("Hello world");
      }
    }
  });

  describe("without a random source", () => {
    afterEach(() => void vi.unstubAllGlobals());
    it("fails, and does not make do", async () => {
      const doc = await PDF.open(hello());
      doc.encrypt({ userPassword: "a" });
      vi.stubGlobal("crypto", undefined);
      expect(() => doc.save()).toThrow(/getRandomValues/);
      expect(() => doc.encrypt({ userPassword: "a" })).toThrow(PdfError);
      vi.stubGlobal("crypto", {});
      expect(() => doc.save()).toThrow(/getRandomValues/);
    });
  });
});

/** The smallest work budget that is enough for something. */
async function leastWork(bytes: Uint8Array, use: (doc: PDF) => void): Promise<number> {
  for (let work = 1; ; work++) {
    try {
      use(await PDF.open(bytes, { limits: { work } }));
      return work;
    } catch (e) {
      expect(e).toMatchObject({ limit: "work" });
    }
  }
}

describe("limits", () => {
  it("stop a decompression bomb in a content stream, and the document lives on", async () => {
    const bomb = await deflate(new Uint8Array(40 << 20).fill(32));
    const doc = await PDF.open(pages(["x"], "", [stream(bomb, "/Filter/FlateDecode")]).slice(), { limits: { stream: 1 << 20 } });
    expect(doc.pageCount).toBe(1);
    const bad = pdf([
      "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R 5 0 R]/Count 2/MediaBox[0 0 9 9]>>",
      "<</Type/Page/Parent 2 0 R/Contents 4 0 R>>", stream(bomb, "/Filter/FlateDecode"), "<</Type/Page/Parent 2 0 R>>",
    ]);
    const small = await PDF.open(bad, { limits: { stream: 1 << 20 } });
    expect(() => small.page(0).text()).toThrow(LimitError);
    expect(small.page(1).text()).toBe("");
    expect(small.closed).toBe(false);
  });

  it("stop at the memory ceiling, and only that document is lost", async () => {
    const other = await PDF.open(hello());
    const bomb = await deflate(new Uint8Array(100 << 20));
    const doc = await PDF.open(pdf([
      "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 9 9]>>", "<</Type/Page/Parent 2 0 R/Contents 4 0 R>>",
      stream(bomb, "/Filter/FlateDecode"),
    ]), { limits: { memory: 16 << 20 } });
    expect(() => doc.text()).toThrow(expect.objectContaining({ name: "LimitError", limit: "memory" }));
    expect(() => doc.pageCount || doc.text()).toThrow(expect.objectContaining({ name: "LimitError", limit: "memory" }));
    expect(() => doc.save()).toThrow(/lost in an earlier call/);
    expect(doc.closed).toBe(false);
    doc.close();
    expect(() => doc.save()).toThrow(ClosedError);
    expect(other.text()).toContain("Hello");
  });

  it("stop endless work", async () => {
    // Forms that draw each other many times: 40 lines that would run for ages.
    const level = (n: number): string => stream(`/F${n + 1} Do `.repeat(60), `/Type/XObject/Subtype/Form/BBox[0 0 9 9]/Resources<</XObject<</F${n + 1} ${5 + n} 0 R>>>>`);
    const bytes = pdf([
      "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 9 9]>>",
      "<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</XObject<</F1 5 0 R>>>>>>", stream("/F1 Do"),
      ...Array.from({ length: 20 }, (_, i) => level(i + 1)), stream("", "/Type/XObject/Subtype/Form/BBox[0 0 9 9]"),
    ]);
    const doc = await PDF.open(bytes, { limits: { work: 20 } });
    expect(() => doc.text()).toThrow(expect.objectContaining({ name: "LimitError", limit: "work" }));
  });

  it("give every call a work budget of its own, and one call only one", async () => {
    const bytes = pages(["a", "b", "c"].map((c) => `${c} `.repeat(60_000)));
    const start = async (work: number): Promise<PDF> => PDF.open(bytes, { limits: { work } });
    const enough = await leastWork(bytes, (doc) => doc.text({ pages: 0 }));
    const doc = await start(enough);
    for (let i = 0; i < 5; i++) expect(doc.text({ pages: 0 })).toHaveLength(119_999);
    expect(() => doc.text()).toThrow(expect.objectContaining({ limit: "work" }));
    // What a callback does is not on the account of the call it interrupts, and does not fill that account up either.
    const other = await start(enough);
    expect(() => other.text({ onProgress: () => void other.info() })).toThrow(expect.objectContaining({ limit: "work" }));
    const third = await start(2 * enough);
    let seen = 0;
    third.text({ pages: 0, onProgress: () => void (seen = third.text({ pages: 1 }).length + third.text({ pages: 2 }).length) });
    expect(seen).toBe(239_998);
    // Filling in many fields is many calls of the engine, but one for the budget.
    const fields = Array.from({ length: 4000 }, (_, i) => `<</FT/Tx/T(f${i})/Rect[0 0 9 9]>>`);
    const many = pages(["x"], `/AcroForm<</Fields[${fields.map((_, i) => `${6 + i} 0 R`).join(" ")}]>>`, fields);
    const forOne = await leastWork(many, (doc) => doc.fill({ f1: "a" }));
    const full = await PDF.open(many, { limits: { work: forOne } });
    expect(() => full.fill(Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`f${i}`, "a"])))).toThrow(expect.objectContaining({ limit: "work" }));
  });

  it("count objects", async () => {
    await expect(PDF.open(pages(Array.from({ length: 60 }, () => "x")), { limits: { objects: 100 } })).rejects.toMatchObject({ limit: "content" });
  });

  it("stop nesting", async () => {
    const deep = `${"[".repeat(5000)}${"]".repeat(5000)}`;
    await expect(PDF.open(pages(["x"], "", [deep]))).rejects.toThrow(LimitError);
    const loop = pdf(["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[2 0 R 2 0 R 3 0 R]/Count 3>>", "<</Type/Pages/Kids[2 0 R]>>"]);
    expect((await PDF.open(loop)).pageCount).toBe(0);
  });

  it("refuse a file that does not fit", async () => {
    await expect(PDF.open(new Uint8Array(8 << 20), { limits: { memory: 4 << 20 } })).rejects.toMatchObject({ limit: "memory" });
  });
});

describe("damaged files", () => {
  /** Opens a file, saves it and opens the result. */
  const again = async (doc: PDF): Promise<PDF> => PDF.open(doc.save());

  it("can be saved when the page tree leads nowhere, or to a page", async () => {
    const page = "<</Type/Page/MediaBox[0 0 99 99]/Contents 3 0 R/Resources<</Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>>>>>";
    for (const tree of ["9 0 R", "2 0 R", "1 0 R", "3 0 R"]) {
      const doc = await PDF.open(pdf([`<</Type/Catalog/Pages ${tree}>>`, page, stream("BT /F 9 Tf 9 9 Td (here) Tj ET")]));
      expect(doc.pageCount, tree).toBe(1);
      const back = await again(doc);
      expect(back.pageCount, tree).toBe(1);
      expect(back.text(), tree).toBe("here");
    }
  });

  it("leave with a sound page tree", async () => {
    const page = "<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]>>";
    for (const [node, first] of [
      ["<</Type/Pages/Kids[3 0 R 4 0 R]/Count 7>>", page], ["<</Type/Pages/Kids[3 0 R 9 0 R 3 0 R 4 0 R]/Count 2>>", page],
      ["<</Kids[3 0 R 4 0 R]/Count 2>>", page], ["<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2>>", "<</MediaBox[0 0 9 9]>>"],
    ] as const) {
      const doc = await PDF.open(pdf(["<</Type/Catalog/Pages 2 0 R>>", node, first, page]));
      expect(doc.pageCount, node).toBe(2);
      const text = new TextDecoder("latin1").decode(doc.save({ compact: false }));
      expect(text, node).toMatch(/\/Type \/Pages\/Kids \[\d 0 R \d 0 R\]\/Count 2/);
      expect(text.match(/\/Type \/Page\b/g), node).toHaveLength(2);
      expect(text.match(/\/Parent (\d) 0 R/g), node).toHaveLength(2);
    }
  });

  it("never give an old reference to a new object", async () => {
    // Object 5 does not exist. It is also the number of the next object that is added.
    const bytes = pdf([
      "<</Type/Catalog/Pages 2 0 R/OpenAction 5 0 R/AA 6 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 99 99]>>",
      "<</Type/Page/Parent 2 0 R/Contents[4 0 R 5 0 R]>>", stream(""),
    ]);
    const doc = await PDF.open(bytes);
    doc.setMetadata({ title: "new" });
    doc.attach("a.js", "app.alert(1)", { type: "text/javascript" });
    expect(new TextDecoder("latin1").decode(doc.save({ compact: false }))).toMatch(/\/OpenAction null/);
  });

  it("have a catalog, metadata and boxes that are something else", async () => {
    const page = "<</Type/Page/Parent 2 0 R/MediaBox[0 0 100000000000 100000000000]>>";
    const pagesNode = "<</Type/Pages/Kids[3 0 R]/Count 1>>";
    const doc = await PDF.open(pdf(["<</Type/Catalog/Pages 2 0 R/Metadata 4 0 R>>", pagesNode, page, "[1 2 3]"], "/Info 4 0 R"));
    expect(doc.xmp()).toBeNull();
    expect(doc.metadata()).toEqual({ custom: {} });
    expect(doc.page(0).width).toBe(612);
    doc.label("fits");
    doc.setMetadata({ title: "T" });
    expect((await again(doc)).metadata()).toEqual({ title: "T", custom: {} });
    const odd = await PDF.open(pdf(["4 0 R", pagesNode, "<</Type/Page/Parent 2 0 R>>", "<</Type/Font>>", "<</(x)(y)/ (nameless)>>"], "/Info 5 0 R"));
    odd.addBookmark("B", { page: 0 });
    odd.attach("a", "b");
    const back = await again(odd);
    expect([back.pageCount, back.bookmarks().length, back.attachments().length]).toEqual([1, 1, 1]);
    expect(odd.extract(0).pageCount).toBe(1);
  });
});

describe("lifetime", () => {
  it("ends with close", async () => {
    const doc = await PDF.open(form());
    const page = doc.page(0);
    const [field] = doc.fields();
    doc.close();
    doc.close();
    expect(doc.closed).toBe(true);
    expect(field?.name).toBe("name");
    for (const use of [
      () => doc.pageCount, () => doc.pages, () => doc.info(), () => doc.text(), () => doc.save(), () => page.text(), () => page.index,
      () => doc.encrypt({ userPassword: "a" }), () => doc.label("x"), () => doc.append(hello()),
    ]) expect(use).toThrow(ClosedError);
    const other = await PDF.open(hello());
    expect(() => other.append(doc)).toThrow(ClosedError);
    expect(other.pageCount).toBe(3);
  });

  it("works with using", async () => {
    let kept: PDF;
    {
      using doc = await PDF.open(hello());
      kept = doc;
      expect(doc.pageCount).toBe(3);
    }
    expect(kept.closed).toBe(true);
  });

  it("allows a callback to use the document", async () => {
    const doc = await PDF.open(hello());
    const seen: string[] = [];
    doc.text({ onProgress: (n) => seen.push(doc.page(n - 1).text(), String(doc.search("page").length)) });
    expect(seen).toEqual(["Hello world", "2", "Second page", "2", "Third page", "2"]);
  });

  it("keeps documents apart", async () => {
    const docs = await Promise.all(Array.from({ length: 30 }, (_, i) => PDF.open(pages([`Number ${i}`]))));
    docs.forEach((doc, i) => { if (i % 3 === 0) doc.close(); });
    docs.forEach((doc, i) => { if (i % 3 !== 0) expect(doc.text()).toBe(`Number ${i}`); });
  });
});
