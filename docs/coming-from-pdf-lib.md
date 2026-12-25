# Coming from pdf-lib

[pdf-lib](https://github.com/Hopding/pdf-lib) and pdfsheaf do different things well. This page helps you to see which one you need, and to move code
where that makes sense. It describes pdf-lib 1.17.1. The fork [@cantoo/pdf-lib](https://github.com/cantoo-scribe/pdf-lib) 2.11 has more.

## Stay with pdf-lib when you

- make documents from nothing: paragraphs, tables, vector drawings
- draw text in your own fonts, or in Arabic or Chinese
- embed PNG and JPEG images
- create form fields

pdfsheaf 0.1 has no functions for these. You can use both together: make a page with pdf-lib, and `stamp` or `append` it with pdfsheaf.

## Come to pdfsheaf when you want to

- read text, or find words with their places. pdf-lib does not read text
- open encrypted files with their password, or encrypt. pdf-lib 1.17.1 does neither
- list and remove scripts and other active content
- open files from strangers with a limit on memory and work
- merge and keep links, bookmarks, form fields and layers
- do it faster: see the [benchmark](../bench/RESULTS.md)

## Side by side

### Open and save

```js
// pdf-lib
const doc = await PDFDocument.load(bytes);
const out = await doc.save();
```

```js
// pdfsheaf
const doc = await PDF.open(bytes);
const out = doc.save(); // Not a promise
```

### Merge

```js
// pdf-lib
const out = await PDFDocument.create();
for (const bytes of files) {
  const doc = await PDFDocument.load(bytes);
  const pages = await out.copyPages(doc, doc.getPageIndices());
  for (const page of pages) out.addPage(page);
}
```

```js
// pdfsheaf
const out = await PDF.merge(files);
```

### Page numbers

```js
// pdf-lib
const font = await doc.embedFont(StandardFonts.Helvetica);
doc.getPages().forEach((page, i) => {
  page.drawText(`${i + 1}`, { x: page.getWidth() - 50, y: 36, size: 12, font });
});
```

```js
// pdfsheaf
doc.label((page, i) => `${i + 1}`, { position: "bottom-right" });
```

### Forms

```js
// pdf-lib
const form = doc.getForm();
form.getTextField("name").setText("Ada");
form.getCheckBox("agree").check();
form.flatten();
```

```js
// pdfsheaf
doc.fill({ name: "Ada", agree: true }, { flatten: true });
```

### The rest

| pdf-lib | pdfsheaf |
|---|---|
| `PDFDocument.create()` | `PDF.create()` |
| `doc.getPageCount()`, `doc.getPages()`, `doc.getPage(0)` | `doc.pageCount`, `doc.pages`, `doc.page(0)` |
| `doc.addPage([595, 842])` | `doc.addBlankPage({ width: 595, height: 842 })` |
| `doc.removePage(0)` | `doc.remove(0)` |
| `page.setRotation(degrees(90))` sets the turn | `page.rotate(90)` adds to the turn |
| `page.getSize()` ignores the turn | `page.width`, `page.height` as displayed; `page.box("media")` ignores the turn |
| `doc.embedPdf(bytes)` and `page.drawPage(...)` | `doc.stamp(bytes, { position, scale })` |
| `doc.setTitle("x")`, `doc.getTitle()` | `doc.setMetadata({ title: "x" })`, `doc.metadata().title` |
| `doc.attach(bytes, "a.csv", { mimeType })` | `doc.attach("a.csv", bytes, { type })` |
| `PDFDocument.load(bytes, { ignoreEncryption: true })` | `PDF.open(bytes, { password })` really decrypts |

Two more differences:

- pdf-lib places things in the coordinates of the page before it is turned. `stamp` and `label` use the page as it is displayed.
- pdf-lib works in the memory of JavaScript. A document of pdfsheaf has its own memory. The garbage collector frees it, and `doc.close()` frees it now.
