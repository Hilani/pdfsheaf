# Changes to bpypdf

This folder holds the engine of [bpypdf](https://github.com/qnoox/bpypdf) 0.1, from commit
`c2454dcd311240d94b503257cc811b6933c244f8d78a7844c7701587d8a2279b`: `core/`, `cabi/`, the workspace files and the licences. The first commit of
this repository has them unchanged, so `git log -p -- engine` shows every difference. bpypdf is by qnoox and under the BSD-3-Clause licence. Faults
in what we changed are ours, not theirs.

Most of the changes are of use to bpypdf too, and may go there.

## Limits

- The caller gives the largest size of a decoded stream and the largest number of objects (`Doc.open_within`).
- Loops that took n × n steps on hostile files now take about n: dictionaries with many keys, attachments, pages that are copied one by one, form
  fields with clashing names, object streams with wrong indexes, resources of flattened pages, values that are inherited.
- Trailers that overlap count against the parse budget, and the budget of a small file is smaller.
- Character tables of TrueType fonts with overlapping groups stop after as many characters as there are.

## Damaged files

- References to objects that do not exist become null when a file is opened. Before, the next new object could get the missing number, and an old
  reference would lead to it.
- A page tree with faults, such as a wrong `/Count`, a missing `/Parent` or an entry that leads nowhere, is written anew when the file is saved.
- Saving works when `/Pages` leads nowhere, to a page or to something else.
- A catalog that is a reference to another object is replaced by a real one.
- Page boxes that reach further than ten million points are ignored.
- A page that is listed twice is there twice.
- The engine remembers which pages were removed. Before, it left out every page object that was not in the page tree.
- A file can be without pages. Then other page objects in it are not taken for its pages.

- A stream whose `/Length` is in an object stream has its real length. Before, a last byte that looks like a line end was cut off.
- Pages without `/MediaBox` or `/Resources` and a catalog without `/Type` get them.
- Form fields that are only listed by their places are put into the tree.
- A cross-reference table that begins at 1 with the entry of object 0 is read as beginning at 0.
- An inline image whose end is not clear no longer hides the rest of the page.

## Text

- New `core/glyphs.blood`. It reads the encoding inside CFF fonts, reads the `cmap` table of TrueType fonts backwards, and turns Latin ligatures
  and the presentation forms of Arabic and Hebrew into letters.
- A font's own encoding counts when `/Encoding` names no base, and when `/ToUnicode` has gaps.
- Glyph names such as `a65`, `x41` and `G4B` give characters, unless the font only numbers its glyphs. So do names of one character, small capitals and
  old-style figures.
- An embedded font that does not say what its glyphs mean gives no text. Before, it gave wrong text.
- Lines from right to left come out in reading order, with numbers and brackets the right way round, and can be found with a search.
- Words say in which direction they run.

## Changes that fail

- New `core/undo.blood`: between `begin_change` and `end_change`, the engine keeps the old state of every object that changes, and can go back to it.

## Pages and forms

- New `core/leave.blood`: when a page is removed, its annotations, the places of form fields on it, and its part of the structure tree go too.
- New `core/uses.blood`: pages often share one list of pictures and drawings. A copy of some pages has only those that these pages draw. After pages are
  removed, those that only they drew go too.
- Copied pages bring only the parts of form fields that are on them. Pages that are copied again get fields of their own.
- Page labels move with their pages, and come along when pages are copied.
- Copied and stamped pages keep their optional content (layers), so hidden layers stay hidden.
- Page boxes end where the media box ends.
- Flattening a form first draws the text fields, choice fields and check boxes that have no appearance, and all text fields when the form asks viewers to
  do so. It leaves out annotations that are not for the screen, and keeps their layers.
- Many fields are filled in with one call. Text that the fonts of a form cannot draw is left to the viewer, not drawn as question marks.
- List boxes show all their options, with the chosen ones marked. Before, only the chosen ones were drawn.
- Filling in a form removes its XML copy (XFA), which would keep the old values.
- `strip` reaches patterns, soft masks and the texts for screen readers, and keeps the marks of layers.
- Stamps can be transparent.
- New `core/label.blood`: a line of text on a page in a standard font, and highlights.

## Active content

- Fonts, drawings and glyphs that happen to be called `JS`, `AA`, `EF` or `OnInstantiate` are no longer taken for scripts and files.
- Actions that claim to be a structure element are found, and so are files that are only listed as related files.
- Cleaning writes a new page tree, so nothing can hide in it, and no page is lost when something did.

## Encryption

- Streams with a crypt filter of their own are decrypted with it.
- Encrypting takes effect for one save only.

## Interface

`cabi/abi.blood` was rewritten for WebAssembly: files go in and results come out in pieces, `bpdf_save` encrypts, limits are arguments, and exports that
pdfsheaf does not use are gone. It has no capability any more (`Scheduler` was for threads, which do not exist here).

## After the build

[tools/harden-wasm.mjs](../tools/harden-wasm.mjs) puts the limits for work and memory into the compiled file, and makes the memory grow in larger steps.
