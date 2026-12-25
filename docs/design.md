# Design

One page about how pdfsheaf works inside, and why.

## Parts

```
your code
   │   PDF, Page                 src/document.ts     checks arguments, turns results into objects
   │   Core                      src/core.ts         one open document
   │   Engine                    src/engine.ts       one WebAssembly instance: memory, limits, traps
   ▼
wasm/pdfsheaf.wasm               engine/             parses, changes and writes PDFs. No imports.
```

The engine is [bpypdf](https://github.com/qnoox/bpypdf), written in [Blood](https://github.com/anomalyco/blood).
[engine/CHANGES.md](../engine/CHANGES.md) lists what we changed in it.

## One document, one instance

Every open document has a WebAssembly instance of its own. The file is compiled once, and one more instance costs well under a
millisecond. This decides most of the other questions:

- **Lifetime.** A document and its memory are one thing. When you close it, or when nothing refers to it any more, the garbage collector
  frees everything. There is no handle that can leak, so no `FinalizationRegistry` is needed. `close()` and `using` free the memory sooner.
- **Isolation.** A hostile file can only harm its own document. Nothing in one instance can read or change another one.
- **Memory goes back.** WebAssembly memory can grow but never shrink. With a shared instance, one large file would keep its memory for as
  long as the program runs.

The price: when two open documents work together (`append`, `stamp`), the source is written out and read again inside the instance of the
target. That takes a few milliseconds for a normal file. `PDF.merge()` and `append()` with bytes open the source in the target at once, so
they do not pay it, and `extract()` and `split()` make the new file inside the source. After such a call the target has parsed data from the source, so they share a fate from then on.

## Errors and traps

- An error the engine expects, such as a damaged structure, comes back as a code and a message. It becomes a typed error, and the document
  stays usable. While a call changes the document, the engine keeps a copy of every object from before its first change
  ([undo.blood](../engine/core/undo.blood)). When the call fails half way, these copies go back in. The fuzzer checks that with every operation:
  after a failed call, the saved file is the same to the last byte.
- A trap means that the engine stopped in the middle of something. The state of that instance is unknown, so the instance is thrown away.
  The call fails with `LimitError` or `EngineError`, and so does every later call on that document. Other documents do not notice.

## Limits that hold for any input

The engine checks the size of decoded streams, the number of objects and the depth of nesting itself. These limits end in an error that
leaves the document usable. Behind them stand two that do not depend on the engine being right.
[tools/harden-wasm.mjs](../tools/harden-wasm.mjs) puts them into the WebAssembly file after it is built:

- **Work.** Every loop, every long function and every bulk copy takes from a counter. Each call of the API starts with a full counter, however
  many steps it has inside. What a callback such as `onProgress` does has a counter of its own. At zero the engine traps. So no input can make a call run forever, and the same file gives the same result on every machine.
- **Memory.** The one instruction that asks for more memory is replaced by one that knows a ceiling.

JavaScript has no such counter. So the TypeScript part does no work that grows faster than its input, and one call hands out a limited amount of text.

## Arguments

A text becomes two numbers for the engine, a place and a length. If a number came instead, everything after it would be read from the wrong place.
TypeScript prevents that, but not everyone uses it, and some values come out of JSON. So [src/check.ts](../src/check.ts) compares every argument of
every call with what the engine takes, and a wrong one is an `ArgumentError`.

## No imports

The WebAssembly file imports nothing. It cannot open a file, use the network, read a clock or get random numbers. Random bytes for
encryption are made by `crypto.getRandomValues` in JavaScript and handed in, 32 for each saved file. When that function is missing,
encryption fails. There is no fallback.

## Loading

| Where | How |
|---|---|
| Node.js, Deno, Bun | reads the file next to the module |
| Cloudflare Workers | `import wasm from "./pdfsheaf.wasm"`, because Workers do not compile WebAssembly at run time |
| Browsers | fetches the file next to the module. When a bundler lost it, loads a copy that is stored as text in a JavaScript chunk |

`exports` in package.json picks the right one. `init()` takes a module, bytes or an address for every other case.

## Coordinates

Boxes are in points with the origin at the lower left of the unrotated page, as in the PDF itself. `page.toView()` turns a box into
left, top, width and height on the page as it is displayed. `stamp()` and `label()` place things on the page as it is displayed too.
