/** Prints the text of a PDF in pieces of about 800 characters, one JSON object on each line: node chunks.mjs FILE */
import { readFile } from "node:fs/promises";
import { PDF } from "pdfsheaf";

const SIZE = 800;
const doc = await PDF.open(await readFile(process.argv[2]));

for (const page of doc.pages) {
  let words = [];
  let length = 0;
  const print = () => {
    if (words.length === 0) return;
    // The box around the piece. A program can show later where an answer comes from.
    const box = {
      x0: Math.min(...words.map((w) => w.rect.x0)), y0: Math.min(...words.map((w) => w.rect.y0)),
      x1: Math.max(...words.map((w) => w.rect.x1)), y1: Math.max(...words.map((w) => w.rect.y1)),
    };
    console.log(JSON.stringify({ page: page.index + 1, box, text: words.map((w) => w.text).join(" ") }));
    words = [];
    length = 0;
  };
  for (const word of page.words()) {
    // Cut between lines, not in the middle of one.
    if (length > SIZE && word.line !== words.at(-1).line) print();
    words.push(word);
    length += word.text.length + 1;
  }
  print();
}
