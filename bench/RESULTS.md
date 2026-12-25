# Benchmark

|  | pdfsheaf 0.1.0 | pdf-lib 1.17.1 | @cantoo/pdf-lib 2.11.1 | unpdf 3.1.0 | mupdf 1.28.6 | @embedpdf/pdfium 2.15.1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Download, gzip | 507 KB | 181 KB | 255 KB | 727 KB | 4,780 KB | 2,187 KB |
| Read the text of 113 pages | 61 ms | – | 191 ms | 619 ms | 177 ms | 209 ms |
| Read the text of 2,437 pages | 885 ms | – | 4.4 s | 9.4 s | 2.6 s | 3.5 s |
| Merge 7 files with 687 pages | 110 ms | 537 ms | 750 ms | – | 79 ms | 135 ms |
| Turn 2,437 pages and save | 456 ms | 3.1 s | 16.8 s | – | 1.7 s | 3.0 s |
| Number 2,437 pages and save | 1.0 s | 4.2 s | 19.1 s | – | – | – |

Median of 7 runs with Node.js 24.24.0 on Intel(R) Xeon(R) Processor @ 2.10GHz, 2026-12-25. "–" was not measured: the library has no function for it, or only building blocks.

Made by [bench.mjs](bench.mjs); the code for each library is in [run.mjs](run.mjs).
