<img src="docs/images/banner.png" alt="pdfsheaf: read and edit PDFs in Node.js, browsers and Cloudflare Workers. Engine written in Blood" width="1280">

# pdfsheaf

**Read, search, merge, split, stamp, fill, encrypt and clean PDFs in Node.js, browsers and Cloudflare Workers.**
The PDF engine is written in **[Blood](https://github.com/anomalyco/blood)** and compiled to WebAssembly.
One small package: <!-- size -->510 KB<!-- /size --> with gzip, no server, no native add-on, no dependencies.

Most of the engine is [bpypdf](https://github.com/qnoox/bpypdf) 0.1 by qnoox (BSD-3-Clause). pdfsheaf is an independent project on top of it. It adds
[2,400 lines of Blood](engine/CHANGES.md), hard limits for files you do not trust, and the JavaScript API.

```sh
npm install pdfsheaf
```

```js
import { readFile, writeFile } from "node:fs/promises";
import { PDF } from "pdfsheaf";

const doc = await PDF.open(await readFile("contract.pdf"));

console.log(doc.pageCount, doc.metadata().title);
console.log(doc.search("payment terms")); // [{ page: 3, text: "Payment terms", rects: [...] }]

doc.append(await readFile("annex.pdf"), { pages: [0, 1] });
doc.label((page, i) => `${i + 1} / ${doc.pageCount}`, { position: "bottom-right" });
await writeFile("out.pdf", doc.save());
```

The same in a Cloudflare Worker, with nothing to configure:

```js
import { PDF } from "pdfsheaf";

export default {
  async fetch(request) {
    const doc = await PDF.open(request.body);
    return Response.json({ pages: doc.pageCount, text: doc.text() });
  },
};
```

Or from the command line, without writing code:

```sh
npx pdfsheaf merge a.pdf "b.pdf[1-3,last]" -o all.pdf
npx pdfsheaf text report.pdf --layout
npx pdfsheaf audit unknown.pdf
```

## See it work

The [demo page](https://pdfsheaf-demo.alawaqtiha.workers.dev) searches, merges, labels, fills, cleans and encrypts PDFs in the browser. It has no server to send a file to. Start it with
`npm ci && npm run build && node tools/build-demo.mjs --serve`.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/demo-search-dark.png">
  <img src="docs/images/demo-search-light.png" alt="The demo page: a contract with every place of the word rent marked in yellow, and the list of hits next to it" width="100%">
</picture>

It also shows what a file can do besides showing pages, here a hidden program and a link to a stranger's server:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/demo-clean-dark.png">
  <img src="docs/images/demo-clean-light.png" alt="The Clean tab of the demo page: it lists an embedded file called setup.exe and an unsafe link, with a button to remove them" width="100%">
</picture>

## Written in Blood

Blood does the work: <!-- blood -->10,700<!-- /blood --> lines in [engine/](engine), tests included, that parse, repair, search, change, encrypt and write PDFs.
8,300 of them come from bpypdf as they are. `blood build` turns all of it into one WebAssembly file.

Around it are <!-- typescript -->2,900<!-- /typescript --> lines of TypeScript in [src/](src). They check the arguments and hand data in and out, so that you can call the
engine from JavaScript.

GitHub's language bar does not know Blood yet. It leaves these files out and only counts the TypeScript, the tests and the tools.

## What it does

| | |
|---|---|
| **Read** | text, words with their boxes, search with positions, metadata, bookmarks, page labels, form fields, attachments, images |
| **Pages** | merge, split, extract, reorder, rotate, crop, add empty pages |
| **Draw** | stamps from another PDF, page numbers and watermarks, highlights |
| **Forms** | read, fill and flatten |
| **Protect** | encrypt with AES-256, open RC4 and AES files, list and remove scripts and other active content |

It repairs damaged files, reads text from right to left in reading order, and keeps links, forms, bookmarks and hidden layers when you
merge.

**What it does not do:** draw pages as pictures, sign, or recognise text in scans (OCR). It is no tool for making documents from nothing
either: for that, [pdf-lib](https://github.com/Hopding/pdf-lib) and its [fork](https://github.com/cantoo-scribe/pdf-lib) are a better choice.

- [API](docs/api.md)
- [Limits, and files you do not trust](docs/limits.md)
- [Coming from pdf-lib](docs/coming-from-pdf-lib.md)
- [Examples](examples)
- [How it works inside](docs/design.md)

## Status

This is version 0.1 and new. What stands behind it so far:

- The API tests run in Node.js, Chromium, Firefox, WebKit and Cloudflare's own runtime.
- Text is compared with PDFium on 2,600 real PDFs. Changed files are checked with qpdf, pypdf and PDFium, page by page.
- A fuzzer damages PDFs and runs everything on them. [docs/testing.md](docs/testing.md) has the numbers, and the commands to repeat them.

And what you should know before you depend on it:

- **Blood is young.** The language is a pre-alpha, and its ownership checker still accepts some unsafe programs. You need no Blood to use
  pdfsheaf: the WebAssembly file is part of the package. CI builds it again from the source and compares every byte.
- **It lowers risk, but it is not a sandbox.** The WebAssembly file imports nothing, so it cannot reach files or the network, and memory and
  work have hard limits. That is no promise that no bug is left.
- **Nobody independent has audited the encryption code.**

## Safe with unknown files

PDFs from users are hostile until proven otherwise. Each document has a WebAssembly instance of its own, and nothing in the file can lift
its limits:

```js
import { LimitError, PDF } from "pdfsheaf";

try {
  const doc = await PDF.open(upload, { limits: { memory: 64 * 1024 * 1024, work: 2000 } });
  const risky = doc.audit().filter((f) => f.severity !== "info"); // Scripts, programs to start, attached files
  doc.clean();
  store(doc.save());
} catch (error) {
  if (error instanceof LimitError) reject("This file is too heavy.");
  else throw error;
}
```

`limits.work` counts instructions, not seconds. The same file gives the same answer on a slow phone and on a fast server, and no input can
make a call run forever. [More about limits](docs/limits.md).

## Compared with others

<!-- bench -->
|  | pdfsheaf 0.1.0 | pdf-lib 1.17.1 | @cantoo/pdf-lib 2.11.1 | unpdf 3.1.0 | mupdf 1.28.6 | @embedpdf/pdfium 2.15.1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Download, gzip | 507 KB | 181 KB | 255 KB | 727 KB | 4,780 KB | 2,187 KB |
| Read the text of 113 pages | 61 ms | – | 191 ms | 619 ms | 177 ms | 209 ms |
| Read the text of 2,437 pages | 885 ms | – | 4.4 s | 9.4 s | 2.6 s | 3.5 s |
| Merge 7 files with 687 pages | 110 ms | 537 ms | 750 ms | – | 79 ms | 135 ms |
| Turn 2,437 pages and save | 456 ms | 3.1 s | 16.8 s | – | 1.7 s | 3.0 s |
| Number 2,437 pages and save | 1.0 s | 4.2 s | 19.1 s | – | – | – |

Median of 7 runs with Node.js 24.24.0 on Intel(R) Xeon(R) Processor @ 2.10GHz, 2026-12-25. "–" was not measured: the library has no function for it, or only building blocks.
<!-- /bench -->

Repeat it with [bench/bench.mjs](bench/bench.mjs). Speed is not everything, so here is what each one is good at:

| | Best for | Licence |
|---|---|---|
| **pdfsheaf** | reading and editing together in one small file, also on Workers, and files you do not trust | BSD-3-Clause |
| [pdf-lib](https://github.com/Hopding/pdf-lib) | making PDFs from nothing: text, images, vector paths, custom fonts, new form fields. Last release in November 2021 | MIT |
| [@cantoo/pdf-lib](https://github.com/cantoo-scribe/pdf-lib) | the same, maintained. Also AES encryption, SVG, PDF/A and Factur-X, incremental saves, text and images of a page | MIT |
| [unpdf](https://github.com/unjs/unpdf) | reading only, with PDF.js: text, links, forms, images, and pages as pictures where a canvas exists. Runs on Workers | MIT |
| [mupdf](https://www.npmjs.com/package/mupdf) | nearly everything, drawing pages and redaction included | AGPL-3.0, or a commercial licence |
| [@embedpdf/pdfium](https://github.com/embedpdf/embed-pdf-viewer) | the engine of Chrome with its C functions: drawing pages, text, search, forms, editing | MIT |

If one of them fits you better, use it. If a line here is wrong or out of date, please open an issue.

## Runs on

| | |
|---|---|
| Node.js | 20 and later, with `import` and `require` |
| Browsers | with Vite, webpack, esbuild and others, or straight from a CDN |
| Cloudflare Workers | no flags and no setup |
| Deno, Bun | yes |

TypeScript types are part of the package.

## Licence

[BSD-3-Clause](LICENSE), like the engine. [THIRD_PARTY.md](THIRD_PARTY.md) lists what else is inside. Report security problems as
[SECURITY.md](SECURITY.md) says, and see [CONTRIBUTING.md](CONTRIBUTING.md) if you want to help.
