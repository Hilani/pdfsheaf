# Security

## Reporting a problem

Please report security problems in private: on GitHub, open the **Security** tab of this repository and choose **Report a vulnerability**. Do not open a
public issue for them. Attach the file that shows the problem if you can. One person maintains this project in their free time, so an answer can take
some days.

What counts, for example:

- a PDF that makes a call run past `limits.work`, or makes a document use more memory than `limits.memory`
- a PDF that brings out an `EngineError`, or an error that is not a `PdfError`
- a PDF that gives data from another document, or from outside the engine
- content that `clean()` should remove and does not
- a mistake in the encryption, or random bytes that are not random
- a text from a PDF that runs as code or becomes HTML in the demo page

A `LimitError` or `InvalidPdfError` for a hostile file is the intended result.

## Supported versions

Only the newest release gets fixes.

## What protects you, and what does not

- **The WebAssembly file imports nothing.** It cannot open files, use the network, read a clock or call JavaScript. A test checks this for every build.
- **Memory and work have hard limits** that are part of the compiled code: see [docs/limits.md](docs/limits.md).
- **Every document has a WebAssembly instance of its own.** After a trap, that instance is thrown away.
- **The package has no dependencies and no install scripts**, and it never makes code out of text.
- **The published WebAssembly file can be checked.** CI builds it from the source and compares every byte.

This lowers the risk. It is not a sandbox, and it is no promise that there are no bugs:

- The engine is written in Blood, a pre-alpha language. Its ownership checker still accepts some unsafe programs.
- Nobody independent has audited the encryption code. Its timing depends on the data, so do not use it where an attacker can measure how long it takes.
- Opening a file needs a password or key check, but pdfsheaf does not check signatures, and it does not enforce permissions.
- `clean()` removes active content. It cannot tell whether an image or a font attacks a bug in some viewer.
