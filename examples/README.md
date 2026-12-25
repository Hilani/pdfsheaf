# Examples

| | |
|---|---|
| [node/bundle.mjs](node/bundle.mjs) | Makes one file of all PDFs in a folder, with a bookmark for each and page numbers |
| [node/chunks.mjs](node/chunks.mjs) | Cuts a document into pieces of text with their page and place, for a search index or a language model |
| [browser](browser) | A web page that finds words in a PDF and marks them. The file never leaves the browser |
| [cloudflare-worker](cloudflare-worker) | A Worker that checks and cleans uploaded PDFs |

`npm run test:package` runs all of them against the packed package.
