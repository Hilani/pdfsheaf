import { ArgumentError, PDF, PasswordError, type Rect } from "pdfsheaf";
import { describe, expect, it } from "vitest";
import { form, hello, hostile, images, includes, marked, opened, pages, words } from "../samples.js";

/** Saves both ways and opens the result again, so a test sees what others would. */
async function saved(doc: PDF): Promise<PDF> {
  const plain = await PDF.open(doc.save({ compact: false }));
  const compact = await PDF.open(doc.save());
  expect(compact.info().warnings).toEqual([]);
  expect(plain.info().warnings).toEqual([]);
  expect(compact.text()).toBe(plain.text());
  return compact;
}

const inside = (r: Rect, area: Rect): boolean => r.x0 >= area.x0 - 1 && r.y0 >= area.y0 - 1 && r.x1 <= area.x1 + 1 && r.y1 <= area.y1 + 1;

describe("pages", () => {
  it("move, go and turn", async () => {
    const doc = await PDF.open(hello());
    const [one, two, three] = doc.pages;
    doc.reorder([2, 0, 1]);
    expect([one?.index, two?.index, three?.index]).toEqual([1, 2, 0]);
    expect((await saved(doc)).text()).toBe("Third page\n\nHello world\n\nSecond page");
    doc.movePage(0, 2);
    expect((await saved(doc)).text()).toBe("Hello world\n\nSecond page\n\nThird page");
    doc.remove(1);
    expect(two?.index).toBe(-1);
    expect(() => two?.text()).toThrow(ArgumentError);
    doc.rotate(90);
    one?.rotate(-180);
    expect((await saved(doc)).pages.map((p) => [p.text(), p.rotation])).toEqual([["Hello world", 270], ["Third page", 90]]);
    expect(() => doc.rotate(45)).toThrow(ArgumentError);
    expect(() => doc.reorder([0])).toThrow(ArgumentError);
    expect(() => doc.reorder([0, 0])).toThrow(ArgumentError);
    doc.remove([0, 1]);
    expect(doc.pageCount).toBe(0);
    expect((await PDF.open(doc.save())).pageCount).toBe(0);
  });

  it("can be cropped and added", async () => {
    const doc = await PDF.open(hello());
    doc.page(0).crop({ x0: 50, y0: 650, x1: 250.5, y1: 750 });
    const blank = doc.addBlankPage({ width: 200, height: 100 }, 1);
    expect(blank.index).toBe(1);
    const out = await saved(doc);
    expect(out.page(0)).toMatchObject({ width: 200.5, height: 100 });
    expect(out.page(1)).toMatchObject({ width: 200, height: 100 });
    expect(out.pageCount).toBe(4);
    expect(() => doc.page(0).crop({ x0: 5, y0: 0, x1: 5, y1: 9 })).toThrow(ArgumentError);
    expect(() => doc.addBlankPage({ width: 0, height: 1 })).toThrow(ArgumentError);
    expect(() => doc.addBlankPage({ width: 1, height: 1 }, 9)).toThrow(ArgumentError);
  });
});

describe("removed pages", () => {
  it("are gone from the file, even when a bookmark or link still leads to them", async () => {
    const doc = await PDF.open(marked());
    expect(includes(doc.save({ compact: false }), "(One)")).toBe(true);
    doc.remove(0);
    const bytes = await opened(doc);
    expect(includes(bytes, "(One)")).toBe(false);
    expect(includes(bytes, "(Two)")).toBe(true);
    const back = await saved(doc);
    expect(back.bookmarks().map((b) => [b.title, b.page])).toEqual([["First", null], ["Web", null]]);
  });
});

describe("append and merge", () => {
  it("copies chosen pages to a place", async () => {
    const doc = await PDF.open(hello());
    const other = await PDF.open(pages(["A", "B", "C"]));
    const made = doc.append(other, { pages: [2, 0], at: 1 });
    expect(made.map((p) => p.index)).toEqual([1, 2]);
    expect((await saved(doc)).text({ separator: "|" })).toBe("Hello world|C|A|Second page|Third page");
    expect(other.text({ separator: "|" })).toBe("A|B|C");
    expect(() => doc.append(other, { at: 99 })).toThrow(ArgumentError);
    expect(() => doc.append(other, { pages: 7 })).toThrow(ArgumentError);
    expect(doc.append(other, { pages: [] })).toEqual([]);
    expect(doc.pageCount).toBe(5);
  });

  it("takes bytes, itself, and a source that changed in between", async () => {
    const doc = await PDF.open(pages(["A"]));
    doc.append(pages(["B"]));
    const other = await PDF.open(pages(["C", "D"]));
    doc.append(other);
    other.remove(0);
    doc.append(other);
    doc.append(doc);
    expect((await saved(doc)).text({ separator: "" })).toBe("ABCDDABCDD");
  });

  it("keeps bookmarks, links and web addresses", async () => {
    const doc = await PDF.open(pages(["Cover"]));
    doc.append(marked(), { title: "Part 2" });
    const out = await saved(doc);
    const [part] = out.bookmarks();
    expect(part).toMatchObject({ title: "Part 2", page: 1 });
    expect(part?.children.map((c) => [c.title, c.page, c.url])).toEqual([["First", 1, null], ["Web", null, "https://example.com/"]]);
    expect(part?.children[0]?.children[0]?.page).toBe(2);
    const bare = await PDF.open(pages(["Cover"]));
    bare.append(marked(), { bookmarks: false });
    expect(bare.bookmarks()).toEqual([]);
  });

  it("keeps form fields apart when names clash", async () => {
    const doc = await PDF.merge([form(), form(), form(), form()]);
    const names = (await saved(doc)).fields().map((f) => f.name);
    expect(names).toHaveLength(28);
    expect(new Set(names).size).toBe(28);
    expect(names).toContain("name_4");
  });

  it("merges files, documents and parts", async () => {
    const steps: number[] = [];
    const locked = await PDF.open(pages(["Locked"]));
    locked.encrypt({ userPassword: "x" });
    const doc = await PDF.merge(
      [hello(), await PDF.open(pages(["Doc"])), { file: marked(), pages: [2], title: "Three" }, { file: new Blob([locked.save()]), password: "x" }],
      { onProgress: (done) => steps.push(done) },
    );
    expect(steps).toEqual([1, 2, 3, 4]);
    expect((await saved(doc)).text({ separator: "|" })).toBe("Hello world|Second page|Third page|Doc|Three|Locked");
    await expect(PDF.merge([hello(), new Uint8Array(9)])).rejects.toMatchObject({ code: "invalid" });
    await expect(PDF.merge([{ file: locked.save(), password: "y" }])).rejects.toThrow(PasswordError);
    expect((await PDF.merge([])).pageCount).toBe(0);
  });

  it("keeps hidden layers hidden", async () => {
    const layered = pages(["Layers"], "/OCProperties<</OCGs[6 0 R 7 0 R]/D<</Order[6 0 R 7 0 R]/OFF[7 0 R]/AS[<</Event/Print/Category[/Print]/OCGs[7 0 R]>>]>>>>", [
      "<</Type/OCG/Name(Shown)>>", "<</Type/OCG/Name(Secret)>>",
    ], "/PieceInfo<</X[6 0 R 7 0 R]>>");
    const doc = await PDF.open(hello());
    doc.append(layered);
    doc.append(layered);
    doc.append(pages(["No layers"]));
    const text = new TextDecoder("latin1").decode(doc.save({ compact: false }));
    const numbers = [...text.matchAll(/(\d+) 0 obj\n<<[^\n]*\/Name \(Secret\)/g)].map((m) => m[1]);
    expect(numbers).toHaveLength(2);
    expect(/\/OFF \[([^\]]*)\]/.exec(text)?.[1]).toBe(numbers.map((n) => `${n} 0 R`).join(" "));
    expect(/\/OCGs \[([^\]]*)\]/.exec(text)?.[1]?.split(" R").length).toBeGreaterThan(1);
    expect(text).toContain("/Event /Print");
  });

  it("extracts and splits", async () => {
    const doc = await PDF.open(pages(["1", "2", "3", "4", "5"]));
    doc.setMetadata({ title: "Numbers" });
    const part = doc.extract([4, 0]);
    expect(part.text({ separator: "" })).toBe("51");
    expect(part.metadata().title).toBe("Numbers");
    expect([...doc.split(2)].map((p) => p.text({ separator: "" }))).toEqual(["12", "34", "5"]);
    expect([...doc.split([3, 1])].map((p) => p.text({ separator: "" }))).toEqual(["1", "23", "45"]);
    expect([...doc.split()]).toHaveLength(5);
    expect(() => [...doc.split(0)]).toThrow(ArgumentError);
    // A page that was left out must not hide in the file.
    expect(includes(await opened(part), "(2)")).toBe(false);
  });
});

describe("stamp and label", () => {
  it("place things on the page as it is displayed", async () => {
    for (const turn of [0, 90, 180, 270]) {
      const doc = await PDF.open(pages(["x"], "", [], `/Rotate ${turn}/CropBox[100 100 500 700]`));
      const page = doc.page(0);
      const { width, height } = page;
      const spots = { "top-left": [0, 0], "top-right": [1, 0], "bottom-left": [0, 1], "bottom-right": [1, 1], center: [0.5, 0.5] } as const;
      for (const [position, [x, y]] of Object.entries(spots) as [keyof typeof spots, readonly [number, number]][]) {
        doc.label(position.replace("-", ""), { position, margin: 10, size: 8 });
        const view = page.toView(page.words().at(-1)?.rect as Rect);
        const spare = { x: width - view.width, y: height - view.height };
        expect(Math.abs(view.left - x * spare.x)).toBeLessThan(13);
        expect(Math.abs(view.top - y * spare.y)).toBeLessThan(13);
        // Upright on the screen, whatever way the page is turned.
        expect(view.width).toBeGreaterThan(view.height);
      }
    }
  });

  it("stamps a page of another document", async () => {
    const doc = await PDF.open(hello());
    const logo = await PDF.open(pages(["Logo", "Other"], "", [], "/CropBox[60 690 260 740]"));
    const steps: number[] = [];
    doc.stamp(logo, { position: "top-right", margin: 20, onProgress: (n) => steps.push(n) });
    doc.stamp(logo, { pages: 0, sourcePage: 1, position: { x: 30, y: 40 }, scale: 0.5, opacity: 0.4, under: true });
    expect(steps).toEqual([1, 2, 3]);
    expect(includes(doc.save({ compact: false }), "/ca 0.4")).toBe(true);
    const out = await saved(doc);
    expect(out.pages.map(words)).toEqual(["Other Hello world Logo", "Second page Logo", "Third page Logo"]);
    const [other, , , top] = out.page(0).words();
    expect(inside(other?.rect as Rect, { x0: 30, y0: 40, x1: 130, y1: 65 })).toBe(true);
    expect(other?.size).toBe(12);
    expect(inside(top?.rect as Rect, { x0: 612 - 220, y0: 792 - 70, x1: 592, y1: 772 })).toBe(true);
  });

  it("draws a source upright, fits it, and stamps a page of the same document", async () => {
    const source = await PDF.open(pages(["Turned"], "", [], "/Rotate 90"));
    const doc = await PDF.open(pages(["A", "B"]));
    doc.stamp(source, { scale: "fit" });
    const view = doc.page(0).toView(doc.page(0).words()[1]?.rect as Rect);
    expect(view.height).toBeGreaterThan(view.width); // Text of a page turned by 90 degrees runs down the page.
    const turned = await PDF.open(pages(["B"], "", [], "/Rotate 270"));
    turned.stamp(pages(["Logo"], "", [], "/CropBox[60 690 260 740]"), { position: "top-left", margin: 20 });
    const logo = turned.page(0).toView(turned.page(0).words()[1]?.rect as Rect);
    expect(logo.width).toBeGreaterThan(logo.height);
    expect(logo.left).toBeCloseTo(20 + 12, 0);
    expect(logo.top + logo.height).toBeLessThan(75);
    doc.stamp(doc, { sourcePage: 0, pages: 1, scale: 0.5 });
    expect(words(doc.page(1))).toBe("B Turned A Turned");
    doc.stamp(pages(["Bytes"]));
    expect(words((await saved(doc)).page(0))).toBe("A Turned Bytes");
    expect(() => doc.stamp(source, { sourcePage: 1 })).toThrow(ArgumentError);
    expect(() => doc.stamp(source, { scale: 0 })).toThrow(ArgumentError);
    expect(() => doc.stamp(source, { opacity: 2 })).toThrow(ArgumentError);
    expect(() => doc.stamp(source, { position: "middle" as never })).toThrow(ArgumentError);
  });

  it("stores a stamp once, however many pages it is on", async () => {
    const doc = await PDF.open(pages(Array.from({ length: 50 }, (_, i) => `p${i}`)));
    const big = await PDF.open(pages(["z".repeat(20_000)]));
    const before = doc.save({ compact: false }).length;
    for (const page of doc.pages) doc.stamp(big, { pages: page.index });
    const grown = doc.save({ compact: false }).length - before;
    expect(grown).toBeLessThan(60_000);
  });

  it("writes labels", async () => {
    const doc = await PDF.open(hello());
    doc.label((page, i) => `${i + 1}/${page.document.pageCount} – é€`, { font: "Times-Italic", size: 9, color: "#c00", position: "bottom-right" });
    doc.label("DRAFT", { size: 80, rotate: 45, opacity: 0.2, position: "center", under: true, pages: [0, 1] });
    const out = await saved(doc);
    expect(out.page(2).text()).toBe("Third page\n3/3 – é€");
    expect(out.page(0).text()).toContain("DRAFT");
    expect(out.page(2).words().at(-1)?.font).toBe("Times-Italic");
    expect(() => doc.label("سلام")).toThrow(/no character/);
    expect(() => doc.label("a\nb")).toThrow(ArgumentError);
    expect(() => doc.label("a", { font: "Comic" as never })).toThrow(ArgumentError);
    expect(() => doc.label("a", { color: "red" })).toThrow(ArgumentError);
    expect(() => doc.label("a", { color: [0, 0, 2] })).toThrow(ArgumentError);
    expect(() => doc.label("a", { size: 0 })).toThrow(ArgumentError);
    // A label that fails for the last page must not be on the first.
    const before = doc.text();
    expect(() => doc.label((_, i) => (i === 2 ? "世" : "ok"))).toThrow(ArgumentError);
    expect(doc.text()).toBe(before);
  });

  it("highlights search hits", async () => {
    const doc = await PDF.open(hello());
    for (const hit of doc.search("world")) doc.page(hit.page).highlight(hit.rects, { color: [1, 1, 0], note: "seen" });
    const bytes = doc.save({ compact: false });
    expect(includes(bytes, "/Subtype /Highlight")).toBe(true);
    expect(includes(bytes, "(seen)")).toBe(true);
    expect(() => doc.page(0).highlight([])).toThrow(ArgumentError);
    expect(() => doc.page(0).highlight({ x0: Number.NaN, y0: 0, x1: 1, y1: 1 })).toThrow(ArgumentError);
    doc.flatten({ annotations: true });
    expect(includes(await opened(doc), "/Subtype /Highlight")).toBe(false);
  });

  it("strips text or images", async () => {
    const doc = await PDF.open(hello());
    expect(includes(await opened(doc), "Hello")).toBe(true);
    doc.page(0).strip({ text: true });
    expect((await saved(doc)).page(0).text()).toBe("");
    expect(includes(await opened(doc), "Hello")).toBe(false);
    const pics = await PDF.open(images());
    pics.page(0).strip({ images: true });
    expect((await saved(pics)).page(0).images()).toEqual([]);
    expect(pics.page(0).text()).toBe("Pictures");
    pics.page(0).strip({});
  });
});

describe("document", () => {
  it("changes metadata", async () => {
    const doc = await PDF.open(hello());
    const created = new Date("2026-02-03T04:05:06Z");
    doc.setMetadata({ title: "Größe (1)", author: "A", keywords: "ملف", created, custom: { "My Key/2": "v", __proto__x: "y" } });
    let meta = (await saved(doc)).metadata();
    expect(meta).toEqual({ title: "Größe (1)", author: "A", keywords: "ملف", created, custom: { "My Key/2": "v", __proto__x: "y" } });
    doc.setMetadata({ author: null, subject: null, custom: { "My Key/2": null } });
    meta = (await saved(doc)).metadata();
    expect(meta.author).toBeUndefined();
    expect(meta.title).toBe("Größe (1)");
    expect(Object.keys(meta.custom)).toEqual(["__proto__x"]);
    expect(() => doc.setMetadata({ created: new Date(Number.NaN) })).toThrow(ArgumentError);
    expect(() => doc.setMetadata({ title: 5 as never })).toThrow(ArgumentError);
    expect(() => doc.setMetadata({ custom: { "": "x" } })).toThrow(ArgumentError);
  });

  it("removes XMP that would contradict new metadata", async () => {
    const make = (): Uint8Array => pages(["x"], "/Metadata 6 0 R", ["<</Type/Metadata/Subtype/XML/Length 5>>\nstream\n<old>\nendstream"]);
    const doc = await PDF.open(make());
    expect(doc.xmp()).toBe("<old>");
    doc.setMetadata({ title: "new" }, { keepXmp: true });
    expect(doc.xmp()).toBe("<old>");
    doc.setMetadata({ title: "newer" });
    expect((await saved(doc)).xmp()).toBeNull();
  });

  it("adds and removes bookmarks", async () => {
    const doc = await PDF.open(hello());
    const top = doc.addBookmark("Kapitel ä", { page: 1, bold: true });
    doc.addBookmark("Sub", { page: 2, parent: top, italic: true });
    doc.addBookmark("Web", { url: "https://example.com/?a=(1)" });
    const marks = (await saved(doc)).bookmarks();
    expect(marks.map((m) => [m.title, m.page, m.bold, m.url])).toEqual([["Kapitel ä", 1, true, null], ["Web", null, false, "https://example.com/?a=(1)"]]);
    expect(marks[0]?.children[0]).toMatchObject({ title: "Sub", page: 2, italic: true });
    expect(() => doc.addBookmark("x", { page: 9 })).toThrow(ArgumentError);
    expect(() => doc.addBookmark("x", { page: 0, url: "y" })).toThrow(ArgumentError);
    expect(() => doc.addBookmark("x", { parent: 99_999 })).toThrow(ArgumentError);
    doc.removeBookmarks();
    doc.removeBookmarks();
    expect((await saved(doc)).bookmarks()).toEqual([]);
  });

  it("attaches files", async () => {
    const doc = await PDF.open(hello());
    const data = Uint8Array.from({ length: 3000 }, (_, i) => i % 251);
    doc.attach("dåta.bin", data, { type: "application/octet-stream", description: "Some bytes" });
    doc.attach("a.txt", "text ä");
    const files = (await saved(doc)).attachments();
    expect(files.map((f) => [f.name, f.size, f.description])).toEqual([["a.txt", 7, ""], ["dåta.bin", 3000, "Some bytes"]]);
    expect(files[1]?.data()).toEqual(data);
    expect(new TextDecoder().decode(files[0]?.data())).toBe("text ä");
    expect(() => doc.attach("", data)).toThrow(ArgumentError);
    expect(() => doc.attach("x", 5 as never)).toThrow(ArgumentError);
  });

  it("carries large files in and out whole", async () => {
    // More than the pieces of 1 MiB in which data goes to the engine and back, and nothing that compresses.
    let x = 1;
    const data = Uint8Array.from({ length: 2_700_001 }, () => (x = (x * 48_271) % 2_147_483_647) & 255);
    const doc = await PDF.open(hello());
    doc.attach("big.bin", data);
    const bytes = doc.save();
    expect(bytes.length).toBeGreaterThan(data.length);
    const whole = (await PDF.open(bytes)).attachments()[0]?.data();
    const parts = (await PDF.open(new Blob([bytes]).stream())).attachments()[0]?.data();
    for (const back of [whole, parts]) {
      expect(back?.length).toBe(data.length);
      expect(back?.every((b, i) => b === data[i])).toBe(true);
    }
  });

  it("fills in forms", async () => {
    const doc = await PDF.open(form());
    doc.fill({ name: "Ada Löwe", agree: true, size: "L", country: "Syria", langs: ["ar", "en"], city: "Aleppo" });
    const get = (d: PDF): Record<string, unknown> => Object.fromEntries(d.fields().map((f) => [f.name, f.values.length > 1 ? f.values : f.value]));
    expect(get(await saved(doc))).toMatchObject({ name: "Ada Löwe", agree: "Yes", size: "L", country: "sy", langs: ["ar", "en"], "address.city": "Aleppo" });
    doc.fill({ agree: false }, { flatten: true });
    const flat = await saved(doc);
    expect(flat.fields()).toEqual([]);
    expect(flat.text()).toContain("Ada Löwe");
    expect(flat.text()).toContain("Syria");
  });

  it("draws fields that have no appearance before it flattens them", async () => {
    const doc = await PDF.open(form());
    expect(doc.text()).not.toContain("Uppsala");
    doc.flatten();
    const flat = await saved(doc);
    expect(flat.text()).toContain("Uppsala");
    expect(flat.text()).toContain("Sweden");
  });

  it("checks every field before it changes one", async () => {
    const doc = await PDF.open(form());
    const wrong: [string, unknown, RegExp][] = [
      ["nope", "x", /no form field "nope"; the document has: name/], ["agree", "Maybe", /not a state/], ["size", true, /needs one of its states/],
      ["send", "x", /push button/], ["country", ["a", "b"], /one value/], ["name", true, /not a check box/],
    ];
    for (const [name, value, message] of wrong) {
      expect(() => doc.fill({ city: "X", [name]: value as string })).toThrow(message);
      expect(doc.fields().find((f) => f.name === "address.city")?.value).toBe("Uppsala");
    }
    expect(() => doc.fill({ country: "Norway" })).toThrow(ArgumentError);
  });

  it("cleans out active content", async () => {
    const doc = await PDF.open(hostile());
    const removed = doc.clean();
    expect(removed.map((r) => r.kind)).toEqual(expect.arrayContaining(["javascript", "launch", "embedded-file", "open-action", "trigger", "unsafe-link"]));
    const out = await saved(doc);
    expect(out.audit().map((f) => f.kind)).toEqual(["link"]);
    const bytes = await opened(doc);
    for (const text of ["JavaScript", "cmd.exe", "MZ-not", "app.alert"]) expect(includes(bytes, text)).toBe(false);
    doc.clean({ links: true, metadata: true });
    expect((await saved(doc)).audit()).toEqual([]);
    const only = await PDF.open(hostile());
    only.clean({ scripts: true, actions: false, files: false, media: false });
    expect(only.audit().map((f) => f.kind)).toContain("launch");
  });

  it("merges identical objects on request", async () => {
    const doc = await PDF.merge(Array.from({ length: 20 }, () => images()));
    const plain = doc.save().length;
    expect(doc.save({ dedupe: true }).length).toBeLessThan(plain * 0.8);
    expect(doc.page(19).images()).toHaveLength(2);
  });

  it("starts empty", async () => {
    const doc = await PDF.create();
    expect(doc.pageCount).toBe(0);
    doc.addBlankPage({ width: 595, height: 842 }).document.label("Hi");
    expect((await saved(doc)).text()).toBe("Hi");
  });
});
