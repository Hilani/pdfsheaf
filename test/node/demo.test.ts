import type { AddressInfo, Server } from "node:net";
import { readFileSync } from "node:fs";
import { PDF } from "pdfsheaf";
import { type Browser, type Page, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { form, hello, hostile, images, pages } from "../samples.js";

let browser: Browser;
let server: Server;
let page: Page;
const problems: string[] = [];
const requests: string[] = [];

const file = (name: string, bytes: Uint8Array) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(bytes) });
const status = (): Promise<string | null> => page.textContent("#status");
const done = (text: string | RegExp) => expect.poll(status, { timeout: 15_000 }).toMatch(text);
const tab = async (id: string): Promise<void> => {
  await page.click(`#tab-${id}`);
  await page.waitForSelector(`#panel[aria-labelledby=tab-${id}] h2`);
};
/** Saves with the page's own button and opens what comes out. */
async function save(password = ""): Promise<PDF> {
  await page.click("#save");
  await page.fill("#save-password", password);
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#save-dialog button[value=save]")]);
  return PDF.open(readFileSync(await download.path()), password ? { password } : {});
}

beforeAll(async () => {
  const demo = await import("../../tools/build-demo.mjs");
  ({ server } = await demo.serve());
  browser = await chromium.launch();
  page = await browser.newPage();
  page.on("console", (m) => m.type() !== "log" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
  page.on("request", (r) => requests.push(r.url()));
  await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  await page.waitForSelector("body[data-ready]");
}, 60_000);
afterAll(async () => {
  await browser?.close();
  server?.close();
});

describe("the demo page", () => {
  it("makes a sample, searches it and highlights", async () => {
    await page.click("#sample");
    await done(/Made a sample/);
    await tab("search");
    await page.fill("#panel input[type=search]", "sheaf");
    await page.click("#panel button.main");
    await done(/3 hits/);
    expect(await page.locator("#sheet .hit").count()).toBe(2);
    await page.click("text=Highlight 3 hits");
    await done(/Highlighted/);
    expect((await save()).pageCount).toBe(3);
  });

  it("opens files, merges, turns, removes, labels and saves", async () => {
    await page.setInputFiles("#file", [file("a.pdf", hello()), file("b.pdf", pages(["From b"]))]);
    await done(/Opened 4 pages/);
    await tab("pages");
    await page.click("#panel >> text=Turn");
    await done(/Turned/);
    await page.click("#stack li:nth-child(2) button");
    await page.click("#panel >> text=Remove");
    await done(/Removed/);
    await tab("mark");
    await page.click("text=Add to every page");
    await done(/Added/);
    const doc = await save();
    expect(doc.pages.map((p) => [p.text(), p.rotation])).toEqual([["Hello world\n1 / 3", 90], ["Third page\n2 / 3", 0], ["From b\n3 / 3", 0]]);
  });

  it("asks for a password, and sets one", async () => {
    const locked = await PDF.open(hello());
    locked.encrypt({ userPassword: "sesame" });
    await page.setInputFiles("#file", file("locked.pdf", locked.save()));
    await page.waitForSelector("#password[open]");
    await page.fill("#password-input", "wrong");
    await page.click("#password button[value=open]");
    await expect.poll(() => page.textContent("#password-text")).toMatch(/does not open/);
    await page.fill("#password-input", "sesame");
    await page.click("#password button[value=open]");
    await done(/Opened 3 pages/);
    const doc = await save("new word");
    expect(doc.info()).toMatchObject({ encryption: "AES-256", access: "user" });
  });

  it("fills in a form", async () => {
    await page.setInputFiles("#file", file("form.pdf", form()));
    await done(/Opened 1 page\./);
    await tab("form");
    await page.fill("#panel input:not([type])", "Ada");
    await page.click("#panel >> text=Fill in");
    await done(/Filled in/);
    expect((await save()).fields().find((f) => f.name === "name")?.value).toBe("Ada");
  });

  it("cleans, lists files and saves pictures", async () => {
    await page.setInputFiles("#file", file("hostile.pdf", hostile()));
    await done(/Opened 1 page\./);
    await tab("clean");
    expect(await page.locator(".finding.high").count()).toBeGreaterThan(1);
    await page.click("text=Remove active content");
    await done(/Removed \d+ things/);
    expect((await save()).audit().every((f) => f.kind === "link")).toBe(true);
    await page.setInputFiles("#file", file("images.pdf", images()));
    await done(/Opened 1 page\./);
    await tab("files");
    const [download] = await Promise.all([page.waitForEvent("download"), page.click("#panel .list button")]);
    expect(download.suggestedFilename()).toBe("images-1-1.png");
  });

  it("shows text from a PDF as text", async () => {
    const evil = "<img src=x onerror=alert(1)>";
    const doc = await PDF.open(pages([evil, "x"]));
    doc.setMetadata({ title: evil, author: evil });
    doc.addBookmark(evil, { page: 0 });
    doc.attach("<b>evil</b>.html", "<script>alert(1)</script>", { description: evil, type: "text/html" });
    await page.setInputFiles("#file", file(`${evil.replace("/", "")}.pdf`, doc.save()));
    await done(/Opened 2 pages/);
    for (const id of ["search", "text", "pages", "mark", "form", "clean", "files", "info"]) await tab(id);
    expect(await page.inputValue("#panel input >> nth=0")).toBe(evil);
    expect(await page.locator("#desk img, #desk b, #name img, #status img, #desk script").count()).toBe(0);
  });

  it("reports what is not a PDF", async () => {
    await page.setInputFiles("#file", { name: "x.pdf", mimeType: "application/pdf", buffer: Buffer.from("hello") });
    await done(/invalid PDF header/);
    expect(await page.getAttribute("#status", "class")).toBe("bad");
  });

  it("talked to nobody but its own five files, and broke no rule of its policy", () => {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    const names = new Set(requests.filter((u) => !u.startsWith("blob:")).map((u) => u.replace(origin, "")));
    expect(names).toEqual(new Set(["", "app.js", "worker.js", "style.css", "icon.svg", "pdfsheaf.wasm"]));
    expect(problems).toEqual([]);
  });
});
