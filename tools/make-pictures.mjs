/**
 * Makes the pictures of the README: the banner, the picture for links on other sites, and the screenshots of the demo page. The screenshots are
 * of the real page, which this script opens and uses.
 *
 *     npm run build && node tools/make-pictures.mjs        needs the fonts DM Sans and Fira Sans for the banner
 */
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { PDF } from "../dist/node.js";
import { serve } from "./build-demo.mjs";

const OUT = join(resolve(import.meta.dirname, ".."), "docs", "images");
mkdirSync(OUT, { recursive: true });

/** Numbers that look random and are the same each time. */
const dice = (seed) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;

/** A sheet of paper with lines of writing, some of it marked. */
function sheet(x, y, w, h, angle, seed, front) {
  const next = dice(seed);
  const pad = w * 0.12;
  const row = h / 21;
  let out = "";
  for (let line = 0; line < 15; line++) {
    const top = pad + row * (line + (line > 0 ? 1.1 : 0));
    if (line % 6 === 5) continue;
    const thick = row * (line === 0 ? 0.62 : 0.34);
    const end = w - pad - (line % 6 === 4 ? w * 0.3 * next() : 0) - (line === 0 ? w * 0.32 : 0);
    for (let at = pad; at < end - 6;) {
      const word = Math.min(w * (0.05 + 0.11 * next()), end - at);
      const marked = front && line > 0 && next() < 0.13;
      if (marked) out += `<rect x="${at - 3}" y="${top - thick * 1.1}" width="${word + 6}" height="${thick * 3.2}" fill="#ffe14a"/>`;
      out += `<rect x="${at}" y="${top}" width="${word}" height="${thick}" rx="${thick / 2.4}" fill="${marked || (front && line === 0) ? "#14231c" : "#9db0a5"}"/>`;
      at += word + w * 0.022;
    }
  }
  return `<g transform="translate(${x} ${y}) rotate(${angle})"><g transform="translate(${-w / 2} ${-h / 2})">`
    + `<rect width="${w}" height="${h}" fill="${front ? "#fff" : "#f1f5f2"}" stroke="#14231c" stroke-width="${w / 110}"/>${out}</g></g>`;
}

/** A sheaf: sheets that fan out from the band that holds them. */
function sheaf(x, y, w, band) {
  const h = w * 1.36;
  const fan = [[34, 0.36], [26, 0.27], [18, 0.18], [10, 0.09], [-15, -0.15], [-8, -0.07], [-1, 0]];
  const sheets = fan.map(([angle, off], i) => sheet(x + off * w, y - Math.abs(off) * w * 0.06, w, h, angle, 77 + i * 1009, i === 6)).join("");
  return `${sheets}<rect x="${band.x}" y="${y - band.h / 2}" width="${band.w}" height="${band.h}" fill="#ffe14a"/>`
    + `<path d="M${band.x} ${y - band.h / 2}h${band.w}M${band.x} ${y + band.h / 2}h${band.w}" stroke="#14231c" stroke-width="${w / 110}"/>`;
}

const page = (w, h, body) => `<!doctype html><meta charset="utf-8"><style>
*{margin:0;box-sizing:border-box}body{width:${w}px;height:${h}px;background:#dfe7e2;color:#14231c;position:relative;overflow:hidden;font-family:"Fira Sans",sans-serif}
svg{position:absolute;inset:0}.name{position:absolute;font:800 100px/1 "DM Sans";letter-spacing:-.045em}.line{position:absolute;font-weight:500;letter-spacing:-.005em}
.small{position:absolute;color:#3c5146}</style>${body}`;

const banner = page(1280, 360, `
  <svg viewBox="0 0 1280 360">${sheaf(985, 180, 262, { x: 0, w: 1280, h: 118 })}</svg>
  <div class="name" style="left:66px;top:120px;font-size:108px">pdfsheaf</div>
  <div class="line" style="left:70px;top:34px;font-size:31px;line-height:1.25;width:640px">Read and edit PDFs in Node.js,<br>browsers and Cloudflare Workers</div>
  <div class="small" style="left:70px;top:262px;font-size:24px;line-height:1.35;width:640px">One small WebAssembly file. No server, no dependencies,<br>and hard limits for files you do not trust.</div>`);

const social = page(1280, 640, `
  <svg viewBox="0 0 1280 640">${sheaf(965, 330, 400, { x: 0, w: 1280, h: 176 })}</svg>
  <div class="name" style="left:74px;top:243px;font-size:162px">pdfsheaf</div>
  <div class="line" style="left:80px;top:56px;font-size:46px;line-height:1.2;width:600px">Read and edit PDFs in<br>Node.js, browsers and<br>Cloudflare Workers</div>
  <div class="small" style="left:80px;top:470px;font-size:34px;line-height:1.35;width:560px">One small WebAssembly file, no dependencies, BSD licence</div>`);

const browser = await chromium.launch();
const { server, port } = await serve();
try {
  for (const [name, html, width, height] of [["banner", banner, 1280, 360], ["social", social, 1280, 640]]) {
    // Sites that show the picture of a link want it at 1280 by 640, so that one is not enlarged.
    const view = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: name === "social" ? 1 : 2 });
    await view.setContent(html);
    await view.evaluate(() => document.fonts.ready);
    await view.screenshot({ path: join(OUT, `${name}.png`) });
    await view.close();
  }

  const lines = ["Agreement for the rent of a workshop", "between the Harbour Trust and the tenant named below.", "The rent is due on the first day of each month.", "Late payment of the rent costs 2 percent a week.",
    "The tenant may end the agreement with a notice of three months.", "The Trust repairs the roof, the windows and the heating.", "The tenant repairs what the tenant breaks.", "Both keep one copy of this agreement."];
  const contract = await PDF.create();
  for (let i = 0; i < 4; i++) {
    contract.addBlankPage({ width: 420, height: 560 });
    contract.label(["Agreement", "Payment", "Repairs", "Signatures"][i], { pages: i, font: "Times-Bold", size: 26, position: { x: 44, y: 480 } });
    lines.forEach((text, k) => contract.label(lines[(k + i * 2) % lines.length], { pages: i, font: "Times-Roman", size: 12.5, position: { x: 44, y: 440 - k * 26 } }));
  }
  contract.attach("setup.exe", "not really");
  contract.addBookmark("Our website", { url: "file://server/share" });
  contract.setMetadata({ title: "Workshop agreement" });
  const file = { name: "agreement.pdf", mimeType: "application/pdf", buffer: Buffer.from(contract.save()) };

  for (const scheme of ["light", "dark"]) {
    const view = await browser.newPage({ viewport: { width: 1200, height: 700 }, deviceScaleFactor: 2, colorScheme: scheme });
    await view.goto(`http://127.0.0.1:${port}/`);
    await view.waitForSelector("body[data-ready]");
    await view.setInputFiles("#file", file);
    await view.waitForSelector("#sheet text");
    await view.fill("#panel input[type=search]", "rent");
    await view.click("#panel button.main");
    await view.waitForSelector(".hit");
    await view.mouse.move(0, 0);
    await view.waitForTimeout(300);
    await view.screenshot({ path: join(OUT, `demo-search-${scheme}.png`) });
    await view.click("#tab-clean");
    await view.waitForSelector(".finding");
    await view.mouse.move(0, 0);
    await view.waitForTimeout(300);
    await view.screenshot({ path: join(OUT, `demo-clean-${scheme}.png`) });
    await view.close();
  }
} finally {
  await browser.close();
  server.close();
}
