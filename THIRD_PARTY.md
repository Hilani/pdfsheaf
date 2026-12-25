# What is inside

pdfsheaf's own code is under the licence in [LICENSE](LICENSE). The rest comes from others.

| What | Where | Licence |
|---|---|---|
| [bpypdf](https://github.com/qnoox/bpypdf) 0.1 by the bpypdf authors, from commit `c2454dcd311240d94b503257cc811b6933c244f8d78a7844c7701587d8a2279b`, with [our changes](https://github.com/Hilani/pdfsheaf/blob/main/engine/CHANGES.md) | `engine/`, and in `pdfsheaf.wasm` | BSD-3-Clause: [engine/LICENSE](engine/LICENSE) |
| Encoding tables from [pypdf](https://github.com/py-pdf/pypdf), names from the Adobe Glyph List, and character widths from the Adobe Core 14 AFM files | `engine/core/tables.blood`, and in `pdfsheaf.wasm` | BSD-3-Clause and the terms of the AFM files: [engine/THIRD_PARTY.md](engine/THIRD_PARTY.md) |
| The standard library and runtime of [Blood](https://github.com/anomalyco/blood) 0.0.22 | in `pdfsheaf.wasm` | MIT, and notices for its parts: [engine/licenses](engine/licenses) |
| Letters for ligatures and presentation forms, made from the Unicode Character Database | `engine/core/glyphs.blood`, and in `pdfsheaf.wasm` | Unicode licence: [engine/licenses/UNICODE-LICENSE.txt](engine/licenses/UNICODE-LICENSE.txt) |

The names of these projects and their authors are here to give credit. They do not endorse pdfsheaf.
