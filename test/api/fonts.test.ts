import { PDF } from "pdfsheaf";
import { describe, expect, it } from "vitest";
import { fonts } from "../fixtures.js";
import { pdf, stream } from "../samples.js";

/** A page that shows `text`, a PDF string, in a font that is given as PDF objects from number 5 on. */
async function read(text: string, ...font: string[]): Promise<PDF> {
  return PDF.open(pdf([
    "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 612 792]>>",
    "<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>", stream(`BT /F 20 Tf 50 700 Td ${text} Tj ET`), ...font,
  ]));
}
const type3 = (differences: string): string =>
  `<</Type/Font/Subtype/Type3/FontMatrix[.001 0 0 .001 0 0]/FontBBox[0 0 0 0]/CharProcs<<>>/FirstChar 0/LastChar 255/Encoding<</Type/Encoding/Differences[${differences}]>>/Widths[${"500 ".repeat(256)}]>>`;
/** A font with a character map that gives a text for each two-byte code. */
const mapped = (texts: readonly string[]): string[] => {
  const hex = (s: string): string => Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, "0")).join("");
  return [
    "<</Type/Font/Subtype/Type0/BaseFont/X/Encoding/Identity-H/ToUnicode 6 0 R/DescendantFonts[<</Type/Font/Subtype/CIDFontType2/BaseFont/X/DW 500/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>>>]>>",
    stream(`1 begincodespacerange <0000> <FFFF> endcodespacerange ${texts.length} beginbfchar\n${texts.map((t, i) => `<${(i + 1).toString(16).padStart(4, "0")}> <${hex(t)}>`).join("\n")}\nendbfchar`),
  ];
};
const codes = (n: number): string => `<${Array.from({ length: n }, (_, i) => (i + 1).toString(16).padStart(4, "0")).join("")}>`;
const show = async (texts: readonly string[]): Promise<string> => (await read(codes(texts.length), ...mapped(texts))).text();

describe("characters", () => {
  it("come from the encoding inside a CFF font", async () => {
    const doc = await read("<010203>", "<</Type/Font/Subtype/Type1/BaseFont/ABCDEF+Tiny/FirstChar 1/LastChar 3/Widths[500 500 500]/FontDescriptor 6 0 R>>",
      "<</Type/FontDescriptor/FontName/ABCDEF+Tiny/Flags 4/FontFile3 7 0 R>>", stream(atob(fonts.cff), "/Subtype/Type1C"));
    expect(doc.text()).toBe("Afiα");
  });

  it("may be a byte order mark, even the first one", async () => {
    expect(await show(["\ufeff", "a", "\ufeffb"])).toBe("\ufeffa\ufeffb");
  });

  it("come from the character table inside a TrueType font", async () => {
    const font = (map: string): string[] => [
      `<</Type/Font/Subtype/Type0/BaseFont/Tiny/Encoding/Identity-H/DescendantFonts[<</Type/Font/Subtype/CIDFontType2/BaseFont/Tiny/DW 500${map}/FontDescriptor 6 0 R/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>>>]>>`,
      "<</Type/FontDescriptor/FontName/Tiny/Flags 4/FontFile2 7 0 R>>", stream(atob(fonts.truetype)),
    ];
    expect((await read("<000100020003>", ...font("/CIDToGIDMap/Identity"))).text()).toBe("Hiس");
    expect((await read("<00000001>", ...font("/CIDToGIDMap 8 0 R"), stream("\x00\x02\x00\x01"))).text()).toBe("iH");
  });

  it("are not made up when an embedded font does not tell", async () => {
    const doc = await read("<00480069>", "<</Type/Font/Subtype/Type0/BaseFont/X/Encoding/Identity-H/DescendantFonts[<</Type/Font/Subtype/CIDFontType2/BaseFont/X/FontDescriptor 6 0 R>>]>>",
      "<</Type/FontDescriptor/FontName/X/Flags 4/FontFile2 7 0 R>>", stream("not a font"));
    expect(doc.text()).toBe("");
  });

  it("come from numbered glyph names, unless a font only counts its glyphs", async () => {
    expect((await read("(Hi)", type3("72/a72 105/a105"))).text()).toBe("Hi");
    expect((await read("(Hi)", type3("72/x48 105/x69 107/x6B"))).text()).toBe("Hi");
    expect((await read("<0102>", type3("1/G48/G69/G6B"))).text()).toBe("Hi");
    expect((await read("(Hi)", type3("72/a72 105/swash 106/a106"))).text()).toBe("");
    expect((await read("(Hi)", type3(`0${Array.from({ length: 200 }, (_, i) => `/a${i}`).join("")}`))).text()).toBe("");
    expect((await read("(-/)", type3("45/- 47/#2F"))).text()).toBe("-/");
  });

  it("are letters, not ligatures or letter forms", async () => {
    expect(await show(["o", "\ufb03", "ce"])).toBe("office");
    const doc = await read(codes(3), ...mapped(["o", "\ufb03", "ce"]));
    expect(doc.search("office")).toHaveLength(1);
    // From left to right on the page: meem, lam-alef, seen, in their Arabic letter forms.
    expect(await show(["\ufee1", "\ufefc", "\ufeb3"])).toBe("سلام");
  });
});

describe("right to left", () => {
  it("comes out in reading order, with numbers and brackets the right way round", async () => {
    // As it looks on the page: the last letter is the leftmost.
    expect(await show([..."2026 ماع"])).toBe("عام 2026");
    expect(await show([...".12.5 نمث"])).toBe("ثمن 12.5.");
    expect(await show([...")باتك("])).toBe(")كتاب(");
    expect(await show([..."םולש"])).toBe("שלום");
    expect(await show([..."PDF باتك file"])).toBe("PDF كتاب file");
  });

  it("is found by a search", async () => {
    const texts = [..."ةيبرعلا ةغللا"];
    const doc = await read(codes(texts.length), ...mapped(texts));
    expect(doc.text()).toBe("اللغة العربية");
    expect(doc.search("العربية")).toHaveLength(1);
  });
});
