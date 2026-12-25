import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDF } from "pdfsheaf";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { form, hello, hostile, images, marked, pages, pdf, stream } from "../samples.js";

const cli = join(import.meta.dirname, "..", "..", "dist", "cli.js");
const dir = mkdtempSync(join(tmpdir(), "pdfsheaf-cli-"));
afterAll(() => rmSync(dir, { recursive: true }));

function run(args: string[], input?: Uint8Array): { code: number | null; out: string; err: string; bytes: Buffer } {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd: dir, ...(input ? { input } : {}) });
  const slashes = (text: string): string => (process.platform === "win32" ? text.replaceAll("\\", "/") : text);
  return { code: r.status, out: args.includes("--json") ? r.stdout.toString() : slashes(r.stdout.toString()), err: r.stderr.toString(), bytes: r.stdout };
}
const open = (name: string, password?: string): Promise<PDF> => PDF.open(readFileSync(join(dir, name)), password ? { password } : {});

beforeAll(() => {
  const files = { "hello.pdf": hello(), "form.pdf": form(), "hostile.pdf": hostile(), "images.pdf": images(), "marked.pdf": marked(), "logo.pdf": pages(["Logo"]) };
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(dir, name), bytes);
});

describe("command line", () => {
  it("explains itself", () => {
    expect(run(["--help"])).toMatchObject({ code: 0 });
    expect(run(["--version"]).out).toMatch(/^\d+\.\d+\.\d+\n$/);
    expect(run([])).toMatchObject({ code: 2 });
    for (const args of [["fly"], ["info"], ["info", "a", "b"], ["info", "hello.pdf", "--layout"], ["info", "hello.pdf", "--nope"], ["split", "hello.pdf"], ["text", "gone.pdf"], ["toString", "x"]]) {
      const { code, err } = run(args);
      expect(code, args.join(" ")).toBe(2);
      expect(err).toMatch(/^pdfsheaf: /);
      expect(err).not.toContain("    at ");
    }
  });

  it("reads", () => {
    expect(run(["info", "hello.pdf"]).out).toContain("Pages        3");
    expect(JSON.parse(run(["info", "hello.pdf", "--json"]).out)).toMatchObject({ pageCount: 3 });
    expect(run(["text", "hello.pdf", "--pages", "last,1"]).out).toBe("Third page\n\nHello world\n");
    expect(run(["text", "-"], hello()).out).toContain("Second page");
    expect(run(["search", "hello.pdf", "page"]).out.trim().split("\n")).toHaveLength(2);
    expect(run(["search", "hello.pdf", "zebra"])).toMatchObject({ code: 1, out: "" });
    expect(run(["fields", "form.pdf"]).out).toContain('country  choice  "se"  one of: se, sy');
  });

  it("changes pages", async () => {
    expect(run(["merge", "hello.pdf[3,1]", "logo.pdf", "-o", "m.pdf", "--bookmarks"]).code).toBe(0);
    const merged = await open("m.pdf");
    expect(merged.text({ separator: "|" })).toBe("Third page|Hello world|Logo");
    expect(merged.bookmarks().map((b) => b.title)).toEqual(["hello", "logo"]);
    expect(run(["pages", "hello.pdf", "--pages", "2", "-o", "p.pdf"]).code).toBe(0);
    expect((await open("p.pdf")).text()).toBe("Second page");
    expect(run(["rotate", "hello.pdf", "90", "--pages", "1", "-o", "r.pdf"]).code).toBe(0);
    expect((await open("r.pdf")).pages.map((p) => p.rotation)).toEqual([90, 0, 0]);
    expect(run(["stamp", "hello.pdf", "logo.pdf", "--scale", "0.5", "--position", "top-right", "--pages", "2-", "-o", "s.pdf"]).code).toBe(0);
    expect((await open("s.pdf")).text({ separator: "|" }).split("|").map((t) => t.includes("Logo"))).toEqual([false, true, true]);
    expect(run(["label", "hello.pdf", "{page} of {pages}", "--color", "#c00", "-o", "l.pdf"]).code).toBe(0);
    expect((await open("l.pdf")).page(1).text()).toBe("Second page\n2 of 3");
    const split = run(["split", "hello.pdf", "-o", "parts", "--every", "2"]);
    expect(split.out).toBe("parts/hello-1-2.pdf\nparts/hello-3-3.pdf\n");
    expect(existsSync(join(dir, "parts", "hello-3-3.pdf"))).toBe(true);
  });

  it("writes to standard output, and a file only when it is complete", async () => {
    const { bytes } = run(["pages", "-", "--pages", "1", "-o", "-"], hello());
    expect((await PDF.open(bytes)).pageCount).toBe(1);
    writeFileSync(join(dir, "same.pdf"), hello());
    expect(run(["rotate", "same.pdf", "45", "-o", "same.pdf"]).code).toBe(2);
    expect((await open("same.pdf")).pageCount).toBe(3);
    expect(run(["rotate", "same.pdf", "90", "-o", "same.pdf"]).code).toBe(0);
    expect((await open("same.pdf")).page(0).rotation).toBe(90);
    expect(readdirSync(dir).filter((f) => f.startsWith("."))).toEqual([]);
  });

  it.skipIf(process.platform === "win32")("leaves a file what it is: its permissions, a link, a device", async () => {
    writeFileSync(join(dir, "mine.pdf"), hello());
    chmodSync(join(dir, "mine.pdf"), 0o600);
    symlinkSync("mine.pdf", join(dir, "link.pdf"));
    expect(run(["rotate", "hello.pdf", "90", "-o", "link.pdf"]).code).toBe(0);
    expect(lstatSync(join(dir, "link.pdf")).isSymbolicLink()).toBe(true);
    expect(statSync(join(dir, "mine.pdf")).mode & 0o777).toBe(0o600);
    expect((await open("mine.pdf")).page(0).rotation).toBe(90);
    symlinkSync("not-there-yet.pdf", join(dir, "ahead.pdf"));
    expect(run(["rotate", "hello.pdf", "90", "-o", "ahead.pdf"]).code).toBe(0);
    expect((await open("not-there-yet.pdf")).pageCount).toBe(3);
    expect(run(["rotate", "hello.pdf", "90", "-o", "/dev/null"]).code).toBe(0);
    expect(statSync("/dev/null").isCharacterDevice()).toBe(true);
  });

  it.skipIf(process.platform !== "linux" || spawnSync("script", ["--version"]).status !== 0)("asks for passwords without showing them", async () => {
    const command = `${process.execPath} ${cli} encrypt hello.pdf -o asked.pdf --user-password - --owner-password -`;
    const { stdout, status } = spawnSync("script", ["-qec", command, "/dev/null"], { cwd: dir, input: "abX\u007fc\ndef\n" });
    expect(status).toBe(0);
    // What the terminal itself echoes comes before the program starts, so only what follows the question counts.
    expect(stdout.toString()).toMatch(/New user password: \s+New owner password: \s+$/);
    expect((await open("asked.pdf", "abc")).info().access).toBe("user");
    expect((await open("asked.pdf", "def")).info().access).toBe("owner");
  });

  it("fills, encrypts and decrypts", async () => {
    expect(run(["fill", "form.pdf", "name=Ada = B", "agree=yes", "city=Umeå", "-o", "f.pdf", "--flatten"]).code).toBe(0);
    expect((await open("f.pdf")).text()).toContain("Ada = B");
    expect(run(["encrypt", "hello.pdf", "-o", "e.pdf", "--user-password", "u", "--owner-password", "o", "--deny", "print, copy"]).code).toBe(0);
    expect((await open("e.pdf", "u")).info().permissions).toMatchObject({ print: false, copy: false, modify: true });
    expect(run(["text", "e.pdf"])).toMatchObject({ code: 2, err: "pdfsheaf: the document needs a password\n" });
    expect(run(["text", "e.pdf", "--password", "u"]).out).toContain("Hello");
    expect(run(["text", "e.pdf", "--password", "-"]).err).toContain("no terminal");
    expect(run(["decrypt", "e.pdf", "--password", "o", "-o", "d.pdf"]).code).toBe(0);
    expect((await open("d.pdf")).info().encrypted).toBe(false);
    expect(run(["encrypt", "hello.pdf", "-o", "x.pdf", "--user-password", "u", "--deny", "fly"]).err).toContain("fly");
  });

  it("audits and cleans", () => {
    expect(run(["audit", "hostile.pdf"])).toMatchObject({ code: 1 });
    expect(run(["audit", "hello.pdf"])).toMatchObject({ code: 0, out: "" });
    expect(run(["clean", "hostile.pdf", "-o", "c.pdf"]).err).toContain("javascript");
    expect(run(["audit", "c.pdf"])).toMatchObject({ code: 0 });
  });

  it("does not let a PDF pick a path or drive the terminal", () => {
    const evil = "\\033]0;owned\\007\\033[2J../../../evil.sh";
    writeFileSync(join(dir, "evil.pdf"), pages(["x"], "/Names<</EmbeddedFiles<</Names[(a)6 0 R(b)8 0 R]>>>>", [
      `<</Type/Filespec/F(${evil})/Desc(${evil})/EF<</F 7 0 R>>>>`, stream("one", "/Type/EmbeddedFile"),
      `<</Type/Filespec/F(${evil})/EF<</F 9 0 R>>>>`, stream("two", "/Type/EmbeddedFile"),
    ]));
    // eslint-disable-next-line no-control-regex
    expect(run(["attachments", "evil.pdf"]).out).not.toMatch(/[\u0000-\u0008\u000b-\u001f]/);
    const { out } = run(["attachments", "evil.pdf", "-o", "att"]);
    expect(out).toBe("att/evil.sh\natt/evil-2.sh\n");
    expect(readFileSync(join(dir, "att", "evil-2.sh"), "utf8")).toBe("two");
    expect(run(["images", "images.pdf", "-o", "pics"]).out).toBe("pics/1-Im0.png\npics/1-Im1.jpg\n");
    writeFileSync(join(dir, "title.pdf"), pdf(["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[]/Count 0>>", "<</Title<FEFF0061001B005B00330031006D0062>>>"], "/Info 3 0 R"));
    expect(run(["info", "title.pdf"]).out).toContain("a\ufffd[31mb");
    writeFileSync(join(dir, "title.pdf"), pdf(["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[]/Count 0>>", "<</Title<FEFF009B202E0061>>>"], "/Info 3 0 R"));
    const { out: text } = run(["info", "title.pdf", "--json"]);
    expect(text).toContain("\\u009b\\u202ea");
    expect((JSON.parse(text) as { metadata: { title: string } }).metadata.title).toBe("\u009b\u202ea");
  });

  it("obeys the limits", () => {
    expect(run(["info", "hello.pdf", "--memory", "1", "--work", "0.0001"]).code).toBe(0);
    expect(run(["info", "hello.pdf", "--memory", "x"])).toMatchObject({ code: 2 });
    expect(run(["info", "hello.pdf", "--memory=-1"])).toMatchObject({ code: 2 });
  });
});
