# How pdfsheaf is tested

Every number here comes from a command that you can run yourself. The numbers are from @@DATE@@, with the WebAssembly file whose SHA-256 begins with
`@@SHA@@`.

These tests find mistakes. They do not prove that none are left.

## On every change

GitHub Actions runs these for each push: see [test.yml](../.github/workflows/test.yml).

| What | Command | Result |
|---|---|---|
| API, command line, demo page and documentation in Node.js 22 | `npm test -- --project node` | @@NODE@@ |
| The same API tests in Chromium and in workerd, the runtime of Cloudflare Workers | `npm test -- --project browser --project workerd` | @@CHROMIUM@@ |
| The same API tests in Firefox and WebKit | `BROWSERS=firefox,webkit npm test -- --project browser` | @@OTHERS@@ |
| Memory: 10,000 documents opened, changed and dropped in one process | part of `npm test` | no growth |
| The packed npm package: Node.js with `import` and `require`, TypeScript, Vite, webpack, esbuild, a plain page, a Worker, the examples, Deno and Bun | `npm run test:package` | all work |
| The shape of the package and its types | `npm run lint:package` | no complaints |
| The published WebAssembly file is what the source gives, to the last byte | `node tools/build-wasm.mjs --check` | the same |

A test checks that the WebAssembly file imports nothing. Another one runs every example of the documentation.

## Do the tests notice mistakes?

`npm run test:break` breaks the code on purpose, in @@BREAKS@@ places of the wrapper, the hardening and the engine. For example, it makes the random bytes always
the same, or lets removed pages stay in the file. The tests must fail each time. **All @@BREAKS@@ are noticed.**

## Real PDFs

`node test/outside/get-corpus.mjs` downloads @@CORPUS@@ PDFs from @@SOURCES@@ open source projects: papers, manuals, forms, and the odd files that other PDF
libraries keep as test cases. [corpus.json](../test/outside/corpus.json) says where each one comes from and under which licence. They are not in this
repository. A [weekly job](../.github/workflows/corpus.yml) repeats the checks on a part of them.

### Text

`texts.mjs` reads every file, and `compare_text.py` compares the result with what PDFium, the engine of Chrome, reads on the same pages.

| | |
|---|---:|
| Files that open | @@OPENED@@ |
| Files that do not | @@NOT_OPENED@@ |
| Pages compared | @@PAGES@@ |
| Characters compared | @@CHARS@@ |
| Same characters, as a mean over the files | @@SAMECHARS@@ |
| Same words, as a mean over the files | @@SAMEWORDS@@ |
| Files with 99 % of the characters or more | @@FILES99@@ |
| Files below 90 % | @@FILES90@@ |

Most files below 90 % have a font that does not say what its glyphs mean. PDFium then gives other characters, and pdfsheaf gives none. Two readers
never agree completely. The order of the text and the breaks between words differ more often than the characters.

### Files that pdfsheaf writes

`make.mjs` changes real PDFs: it saves them in three ways, extracts and removes pages, encrypts, cleans, rotates, merges, stamps and flattens. `check.py`
then uses three other tools:

- qpdf checks the whole structure,
- pypdf opens the file and counts the pages,
- PDFium draws the first three pages, and they must look like those of the original.

| | Files written | Pages drawn | Differences |
|---|---:|---:|---:|
| All eleven changes on @@MADE_SOURCES@@ PDFs | @@MADE@@ | @@MADE_PAGES@@ | @@MADE_BAD@@ |
| Save, extract and remove on all PDFs | @@ALL@@ | @@ALL_PAGES@@ | @@ALL_BAD@@ |

@@KNOWN@@

## Damaged and hostile files

**Fuzzing.** `node test/fuzz/fuzz.mjs 3600 SEED FOLDER` damages PDFs at random and runs the whole API on each. Only documented errors may come out. What is
saved must open again with the same pages, text, bookmarks and attachments. After `clean()`, `audit()` must find nothing. After a failed call, the
document must be the same to the last byte. @@FUZZ@@

**Built to be heavy.** `node test/fuzz/hostile.mjs` has @@HOSTILE@@ files that try to use endless time or memory: decompression bombs, circles of
references, deep nesting, a million keys. With the default limits, each one ended @@HOSTILE_SLOW@@, and none broke a limit.

**The limits for ordinary files.** `node test/outside/work.mjs FOLDER` tells how much work real documents need. @@WORK@@

## Upstream's tests

The engine still passes the @@UPSTREAM@@ tests of bpypdf, run through its own Python interface.

## Not tested

- The encryption code has no independent audit, and nobody measured its timing.
- Printing, and how files look in Acrobat and other commercial viewers.
- Safari on real Apple devices. WebKit on Linux is close to it, but not the same.
- 32-bit systems, and memory limits above 2 GiB.
