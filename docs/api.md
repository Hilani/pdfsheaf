# API

Everything comes from one import:

```js
import { PDF, init, pageRange, safeName } from "pdfsheaf";
```

Four rules hold everywhere:

- **Only opening is asynchronous.** `PDF.open`, `PDF.create` and `PDF.merge` return promises. Everything else runs at once.
- **Page numbers count from 0**, as in an array. Only the command line and `pageRange` count from 1.
- **Boxes are in points** (1/72 inch), from the lower left corner of the page before it is turned: `{ x0, y0, x1, y1 }`.
- **A call that fails changes nothing.** The document is as it was before the call. This includes what a progress function changed, and a change that
  fails inside a progress function makes the call around it fail. Only the limits for memory and work, and a bug in the engine, end the
  document itself: see [limits.md](limits.md#errors).

Every example here runs in the tests. `bytes` is the content of a PDF file, and `doc` is an open document.

- [Open and close](#open-and-close)
- [Read](#read)
- [Pages](#pages)
- [Stamps, labels and highlights](#stamps-labels-and-highlights)
- [Forms](#forms)
- [Metadata, bookmarks and attachments](#metadata-bookmarks-and-attachments)
- [Active content](#active-content)
- [Encryption](#encryption)
- [Save](#save)
- [Helpers](#helpers)

## Open and close

```js
const one = await PDF.open(bytes); // Uint8Array, ArrayBuffer, File, Blob, Response, or a stream
const two = await PDF.open(bytes, { password: "secret", limits: { memory: 64 * 1024 * 1024 } });
const empty = await PDF.create();
const all = await PDF.merge([bytes, two, { file: bytes, pages: [0], title: "First page again" }]);
```

`PDF.open(input, options)`

| Option | |
|---|---|
| `password` | A string or bytes. The user password and the owner password both open a file. A file that is encrypted without a user password opens without one. |
| `limits` | How much memory and work the document may use: see [limits.md](limits.md). |

The input is not changed. Damaged files are repaired when that is possible, and `doc.info().warnings` says what was wrong.

`PDF.merge(files, options)` takes bytes, open documents, or `{ file, pages, title, bookmarks, password }`. Its options are `limits` and
`onProgress(done, total)`.

### Closing

The garbage collector frees a document that nothing refers to any more. Call `close()` when you want the memory back now, for example after each
file of a long list. With `using`, that happens by itself:

```js
{
  using contract = await PDF.open(bytes);
  console.log(contract.pageCount);
} // Closed here
```

`using` needs Node.js 24, or a compiler such as TypeScript or esbuild. After `close()`, every call throws a `ClosedError`.

## Read

```js
doc.pageCount; // 3
doc.info(); // { version: "1.7", pageCount: 3, encrypted: false, permissions: {...}, warnings: [], ... }

doc.text(); // All pages, with an empty line between them
doc.text({ pages: [0, 2], layout: true }); // Columns stay where they are on the page

const page = doc.page(0);
page.text();
page.words(); // [{ text: "Hello", rect: { x0, y0, x1, y1 }, size: 24, font: "Helvetica", line: 0, angle: 0 }, ...]
```

`text` takes `pages`, `layout`, `separator` and `onProgress`. The text comes in the order in which the page draws it, which is the reading order in
nearly all files. With `layout`, it comes from top to bottom.

### Search

```js
for (const hit of doc.search("hello world")) {
  console.log(hit.page, hit.text, hit.rects); // One box for each line that the hit covers
  doc.page(hit.page).highlight(hit.rects);
}
```

Upper and lower case count as the same unless you set `matchCase`. A space in the query matches any white space, line ends included. Other options:
`pages`, `limit` (1000 unless you say otherwise) and `onProgress`.

### More about a page

```js
page.index; // Its place in the document, or -1 after it was removed
page.label; // What a viewer shows as its number, such as "iv" or "A-3"
page.rotation; // 0, 90, 180 or 270
[page.width, page.height]; // As it is displayed
page.box("crop"); // Or "media", "trim", "bleed", "art"
page.toView(page.words()[0].rect, 1.5); // { left, top, width, height } on the page as it is displayed, 1.5 times as large
```

Use `toView` to put an HTML element over a page that another library has drawn.

### Images

```js
for (const image of page.images()) {
  const { data, extension, type } = image.file(); // JPEG as it is in the file, plain pixels as PNG
  console.log(image.width, image.height, image.filter, extension, type, data.length);
}
```

## Pages

```js
doc.append(bytes, { pages: [0, 1], at: 0, title: "Added in front" });
doc.addBlankPage({ width: 595, height: 842 }); // A4
doc.movePage(0, 2);
doc.reorder([...doc.pages.keys()].reverse());
doc.remove(0);
doc.rotate(90, [0, 1]); // Clockwise, on top of the turn they have
doc.page(0).crop({ x0: 0, y0: 0, x1: 300, y1: 400 });
```

`append` takes another `PDF` or the bytes of a file, and returns the new pages.

- **What comes along:** links, form fields, bookmarks, page labels and layers. Fields with a name that is taken get a new one, such as `name_2`.
  `bookmarks: false` leaves the bookmarks out, and `password` opens an encrypted source.
- **What does not:** attached files, scripts of the document, tags for screen readers, the language and the viewer settings. They belong to the document
  and not to its pages. This also holds for `merge`, `extract` and `split`.

A removed page is gone from the saved file, even when a link still leads to it. Its annotations, its form fields and what the tags say about it go with
it, and so do pictures and patterns that only this page showed. What pages share stays: fonts, for example, or a list of pictures that a drawing on another
page refers to. A page keeps its label when it moves.

```js
const chapter = doc.extract([2, 0]); // A new document with these pages, in this order

for (const part of doc.split(2)) {
  store(part.save()); // Two pages each
  part.close();
}
doc.split([1, 2]); // Or: new parts start at the pages 1 and 2
```

## Stamps, labels and highlights

```js
const letterhead = await PDF.open(bytes);
doc.stamp(letterhead, { under: true });
doc.stamp(letterhead, { pages: 0, scale: 0.2, position: "top-right", margin: 24, opacity: 0.5 });
doc.stamp(letterhead, { scale: "fit" });

doc.label((page, index) => `Page ${index + 1} of ${doc.pageCount}`, { position: "bottom", size: 10 });
doc.label("DRAFT", { position: "center", rotate: 45, size: 96, color: "#c00", opacity: 0.15, font: "Helvetica-Bold" });
```

`stamp` draws a page of a PDF on pages of this document. `label` writes one line of text. Both place things on the page **as it is displayed**, so
turned pages need no extra care.

| Option | |
|---|---|
| `pages` | Which pages. Default: all |
| `position` | `center`, `top`, `bottom`, `left`, `right`, a corner such as `top-left`, or `{ x, y }` for the lower left corner. Default: `center` for stamps, `bottom` for labels |
| `margin` | Distance from the edge in points. Default: 0 for stamps, 36 for labels |
| `rotate` | Degrees counter-clockwise |
| `opacity` | From 0 to 1 |
| `under` | Draws below the content of the page |
| `sourcePage`, `scale`, `password` | Only for `stamp`. `scale: "fit"` fills the page |
| `font`, `size`, `color` | Only for `label` |

**Labels only have Western European characters**, because they use the fonts that are part of every viewer. Arabic, Chinese or emoji give an
`ArgumentError`. For those, make a page with the text in another program and `stamp` it.

`page.highlight(rects, { color, note })` marks places on a page. `page.strip({ text: true, images: true })` deletes all text or all images of a
page for good.

## Forms

```js
const form = await PDF.open(formBytes);
form.fields(); // [{ name: "name", type: "text", value: null, required: false, options: [], ... }, ...]
form.fill({ name: "Ada Lovelace", agree: true, country: "se", langs: ["ar", "sv"] });
form.fill({ name: "Ada" }, { flatten: true }); // Now part of the page, and nobody can change it
```

The names are those of `fields()`. The last part of a name is enough when it is unique. Check boxes take `true` and `false`, radio buttons one of
their `states`, lists one of their `options`.

Some forms have a second copy of their values in XML (XFA). `fill` removes that copy, because it would now say something else.

`flatten({ annotations: true })` also flattens notes, stamps and highlights. A list box shows its options from the first chosen one on, or only the chosen
ones when there is no room for all of them.

Text that the font of a field cannot show, such as Arabic, is stored, and the viewer has to draw it. With `flatten`, such text is an error, because nobody
could draw it later. Signature fields can be read, but not signed.

## Metadata, bookmarks and attachments

```js
doc.metadata(); // { title: "Report", author: "Ada", created: Date, custom: { Department: "R&D" } }
doc.setMetadata({ title: "Report 2026", author: null, custom: { Department: "Sales" } }); // null removes an entry
doc.xmp(); // The XML form of the metadata, or null

doc.bookmarks(); // A tree: [{ title: "Intro", page: 0, url: null, children: [...] }, ...]
const chapterOne = doc.addBookmark("Chapter 1", { page: 0, bold: true });
doc.addBookmark("Section 1.1", { page: 1, parent: chapterOne });
doc.addBookmark("Website", { url: "https://example.com/" });
doc.removeBookmarks();

doc.attach("data.csv", "a,b\n1,2\n", { type: "text/csv", description: "The numbers" });
for (const file of doc.attachments()) store(file.data(), safeName(file.name));
```

`setMetadata` removes the XMP metadata, because they would now say something else. `{ keepXmp: true }` as second argument keeps them. Every
attachment needs a name of its own.

## Active content

```js
doc.audit(); // [{ severity: "high", kind: "javascript", object: 12, detail: "app.launchURL(...)" }, ...]
doc.clean(); // [{ kind: "javascript", count: 1 }]
doc.clean({ links: true, metadata: true });
```

`clean` removes scripts, actions that start programs or send data, attached files and multimedia. [limits.md](limits.md#cleaning) says what it cannot
do.

## Encryption

```js
doc.encrypt({
  userPassword: "open me",
  ownerPassword: "change me",
  permissions: { print: false, copy: false },
});
const locked = doc.save(); // AES-256 (revision 6 of PDF 2.0)
doc.decrypt(); // The next save is without encryption again
```

- **Nobody independent has audited the encryption code**, and its timing depends on the data. Do not use it where an attacker can measure how long it
  takes.
- Passwords are prepared as PDF 2.0 asks: letters that can be written in several ways become one, and invisible characters do not count.
  A few programs skip this step. With letters outside ASCII, they may not accept the password.
- With only an `ownerPassword`, everyone can open the file. The permissions are then a request that viewers may respect or not.
- **A file that was encrypted when you opened it is saved without encryption**, unless you call `encrypt`.
- The random bytes come from `crypto.getRandomValues`. Without it, encryption fails. There is no weaker replacement.

`doc.info()` tells how a file was encrypted, which password opened it, and what its permissions say. pdfsheaf reports permissions and does not
enforce them.

## Save

```js
const file = doc.save();
const readable = doc.save({ compact: false }); // Without compressed objects, for old programs and curious people
const smaller = doc.save({ dedupe: true }); // Identical fonts and images are stored once. Good after merging similar files
```

`save` gives a new `Uint8Array` each time and leaves the document open. Objects that nothing uses are left out. The file is written anew, so
**signatures in it are no longer valid**.

## Helpers

```js
pageRange("1-3, 7, last", 12); // [0, 1, 2, 6, 11]
safeName("../../etc/passwd"); // "passwd"
await init(); // Loads the WebAssembly file now and not at the first document
```

`init({ wasm })` takes a `WebAssembly.Module`, bytes, a `Response` or an address, for setups that do not find the file by themselves.

### Errors

Every error is a `PdfError` with a `code`, and most have a class of their own: [the list is in limits.md](limits.md#errors). The only others are those
that your own stream or callback throws. They come through as they are.

### Content security policy

A web page with a content security policy needs `'wasm-unsafe-eval'` in `script-src`, as for every WebAssembly file. This does not allow `eval`.
