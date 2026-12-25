# How pdfsheaf is tested

Every number here comes from a command that you can run yourself. The numbers are from 25 December 2026, with the WebAssembly file whose SHA-256 begins with
`54d7d0b781aa`.

These tests find mistakes. They do not prove that none are left.

## On every change

GitHub Actions runs these for each push: see [test.yml](../.github/workflows/test.yml).

| What | Command | Result |
|---|---|---|
| API, command line, demo page and documentation in Node.js 22 | `npm test -- --project node` | 217 tests pass |
| The same API tests in Chromium and in workerd, the runtime of Cloudflare Workers | `npm test -- --project browser --project workerd` | 154 tests pass in each |
| The same API tests in Firefox and WebKit | `BROWSERS=firefox,webkit npm test -- --project browser` | 154 tests pass in each |
| Memory: 10,000 documents opened, changed and dropped in one process | part of `npm test` | no growth |
| The packed npm package: Node.js with `import` and `require`, TypeScript, Vite, webpack, esbuild, a plain page, a Worker, the examples, Deno and Bun | `npm run test:package` | all work |
| The shape of the package and its types | `npm run lint:package` | no complaints |
| The published WebAssembly file is what the source gives, to the last byte | `node tools/build-wasm.mjs --check` | the same |

A test checks that the WebAssembly file imports nothing. Another one runs every example of the documentation.

## Do the tests notice mistakes?

`npm run test:break` breaks the code on purpose, in 69 places of the wrapper, the hardening and the engine. For example, it makes the random bytes always
the same, or lets removed pages stay in the file. The tests must fail each time. **All 69 are noticed.**

## Real PDFs

`node test/outside/get-corpus.mjs` downloads 2,605 PDFs: manuals, papers, slides, forms and the odd files that other PDF libraries keep as test cases. They come
from 38 documentation packages of Ubuntu 24.04 (main and universe, so with free licences) and from four repositories of PDF projects.
[corpus.json](../test/outside/corpus.json) names each source with its exact version. The files are not in this repository. A [weekly job](../.github/workflows/corpus.yml) repeats all of this.

### Text

`texts.mjs` reads every file, and `compare_text.py` compares the result with what PDFium, the engine of Chrome, reads on the same pages.

| | |
|---|---:|
| Files that pdfsheaf opens | 2,585 |
| Files that need a password | 16 |
| Files that are too damaged | 4 |
| Files with text in both, compared | 2,568 |
| Pages compared | 17,000 |
| Characters compared | 21,656,886 |
| Same characters | 99.81 % |
| Same words | 97.12 % |
| Files where 99 % of the characters or more are the same | 2,434 |
| Files where less than 90 % are the same | 86 |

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
| All eleven changes on 400 PDFs | 4,151 | 7,316 | 0 |
| Save, extract and remove on all PDFs | 6,078 | 10,363 | 0 |

Not in the last column are 11 files that `check.py` lists with a reason. Four PDFs have a stream that is damaged in the original. pdfsheaf carries it over as it is,
and qpdf complains about it (9 files). In one PDF, cleaning and flattening change the picture, and they should: the icons of attached files go together with the files
(2 files).

## Damaged and hostile files

**Fuzzing.** `node test/fuzz/fuzz.mjs 3600 SEED FOLDER` damages PDFs at random and runs the whole API on each. Only documented errors may come out. What is
saved must open again with the same pages, text, bookmarks and attachments. After `clean()`, `audit()` must find nothing. After a failed call, the
document must be the same to the last byte. In the last hour, on this build,
it tried 63,180 files. None gave a wrong result, all operations on one file took 0.5 seconds at most, and the process never used more than 150 MB. The hour before, on
the build before, found one mistake in 47,138 files. It is fixed and has a test.

**Built to be heavy.** `node test/fuzz/hostile.mjs` has 24 files that try to use endless time or memory: decompression bombs, circles of
references, deep nesting, a million keys. With the default limits, the slowest call took 20 seconds. That is where the default work limit ends it. None got past a limit.

**The limits for ordinary files.** `node test/outside/work.mjs FOLDER` tells how much work real documents need. Of the 2,585 files, none needed more than 1,000 units to open, to read all text or to save. 11 needed more than 300 for the text. The default is 20,000.

## Upstream's tests

The engine still passes the 846 tests of bpypdf, run through its own Python interface. Two more are skipped, because PDFium cannot open their files.

## Not tested

- The encryption code has no independent audit, and nobody measured its timing.
- Printing, and how files look in Acrobat and other commercial viewers.
- Safari on real Apple devices. WebKit on Linux is close to it, but not the same.
- 32-bit systems, and memory limits above 2 GiB.
