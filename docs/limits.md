# Limits, and files you do not trust

A PDF is a small program for a complicated machine. A file of 60 KB can ask for terabytes of memory or for hours of work. pdfsheaf decides
in advance what one document may use, and stops there.

## The limits

Give them to `PDF.open`, `PDF.create` or `PDF.merge` as `{ limits: { ... } }`.

| Limit | Default | On Cloudflare Workers | What happens at the limit |
|---|---:|---:|---|
| `memory`: bytes of WebAssembly memory for this document | 1 GiB | 80 MiB | `LimitError` with `limit: "memory"`. The document is lost. |
| `work`: steps for one call, in units of about a millisecond | 20,000 | 20,000 | `LimitError` with `limit: "work"`. The document is lost. |
| `stream`: bytes of one stream after decompression | 256 MiB | 48 MiB | `LimitError` with `limit: "content"`. The document stays usable. |
| `objects`: objects in the document | 2,000,000 | 250,000 | the same |
| `input`: bytes of the file | none | none | the same |

Some limits are fixed. Nesting stops at a depth of 100 levels or less, and one page may use a bounded number of drawing instructions,
characters and fonts. They end in a `content` error too.

### memory

One document has one WebAssembly instance, and its memory cannot grow past this number. A document needs about 1.4 MB for itself, the size
of the file, and room for the parsed objects. As a rule of thumb, allow ten times the size of the file.

What you get back, such as a string or the bytes of a saved file, is normal JavaScript memory. One call gives you at most a quarter of this limit as
text, and never more than 256 MiB. Above that, it is a `LimitError` with `limit: "content"`.

A Cloudflare Worker has 128 MB for everything, and may handle several requests at the same time. The default of 80 MiB fits one document. If
your Worker often gets large files at the same moment, set a lower limit.

### work

The engine counts the steps that it takes. One unit is 4 million steps, which took 0.8 ms on the machine where we measured it. The counter
does not look at a clock. So the same file gives the same result on every machine, and a test that passes today passes on a busy server too.

Each call has a full counter. `doc.text()` for a thousand pages is one call. If you want to be stricter, read page by page.

The default is about 15 seconds of work, so that large documents get through. **For files from strangers, choose a lower number.** Nearly
every ordinary document needs less than 1,000 units for any call. On Cloudflare Workers, the CPU limit of your plan counts as well, and it is
in real time.

```js
const doc = await PDF.open(upload, { limits: { memory: 64 * 1024 * 1024, work: 2000, input: 20 * 1024 * 1024 } });
```

## What the limits rest on

`stream`, `objects` and the fixed limits are checks inside the engine. They give good messages, and they need the engine to be right.

`memory` and `work` do not. [tools/harden-wasm.mjs](../tools/harden-wasm.mjs) puts them into the WebAssembly file after the compiler made
it. Every loop, every long function and every bulk copy takes from a counter, and at zero the engine stops with a trap. The only
instruction that asks for memory is replaced by one that knows the ceiling. A mistake in the engine cannot get around them.

## Errors

Every error is a `PdfError` with a `code`. These are the classes:

| Class | `code` | When | The document |
|---|---|---|---|
| `InvalidPdfError` | `invalid` | not a PDF, or too damaged to repair | – |
| `PasswordError` | `password_needed`, `password_wrong` | the file is encrypted | – |
| `LimitError` | `limit` | see above; `error.limit` says which one | lost at `memory` and `work` |
| `UnsupportedError` | `unsupported` | a valid file that uses something this version does not know | usable |
| `ArgumentError` | `argument` | your call is wrong, such as a page that does not exist | usable |
| `ClosedError` | `closed` | you closed the document before | closed |
| `EngineError` | `engine` | a bug in pdfsheaf. Please report it | lost |
| `PdfError` | `load` | the WebAssembly file could not be loaded | – |

A call that ends in an error leaves a usable document exactly as it was before that call. When a document is lost, later calls on it fail with the same kind of error. **Other documents do not notice**, because they live in
instances of their own.

## One file, one instance

You do not have to do anything to keep files apart: every `PDF` has its own instance. Two documents meet in one instance only when you put
them together with `append`, `stamp` or `PDF.merge`. If one of the sources is too heavy, the target is lost with it. When that matters, open
the source on its own first, or keep the result of `save()` from before.

To also protect the thread, run pdfsheaf in a Web Worker or a worker thread. A call cannot run forever, but it does block the thread for as
long as it takes.

## Cleaning

`doc.audit()` lists what a file holds besides its pages: scripts, actions that start programs or send data, attached files, sound and video,
links. `doc.clean()` removes the first four, and links and metadata on request.

This lowers the risk of opening a file. It does not make a file safe: an image or a font that attacks a bug in a viewer stays, because it looks
like any other image or font.

`page.strip({ text: true })` deletes the text of a page. There is no function to delete a single area. Do not draw a box over text to hide
it: the text stays in the file.

## It is not a sandbox

WebAssembly keeps the engine away from the rest of your program, and the file imports nothing. So the engine cannot open files, reach the
network or read other memory. That lowers the risk a lot. It is not a promise:

- Blood, the language of the engine, is a pre-alpha. Its ownership checker still accepts some unsafe programs. Inside its own memory, a
  mistake could give wrong results for the hostile file itself.
- The runtime, such as V8, can have bugs too.
- What comes out of a PDF is text that a stranger wrote: names, titles, links, scripts. Never put it into HTML as HTML, never use an attachment
  name as a path (see `safeName`), and check a link before you open it.
