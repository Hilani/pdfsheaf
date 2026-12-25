/**
 * Checks the tests: breaks the code on purpose in many places, one after the other, and runs the tests each time. Every break must make
 * a test fail. Works on a copy in build/broken.
 *
 *     node tools/break.mjs            all of them (about ten minutes)
 *     node tools/break.mjs ts         only the TypeScript part, which needs no Blood
 *     node tools/break.mjs crypto     only those whose file or note contains this word
 */

import { spawnSync } from "node:child_process";
import { cpSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const COPY = join(ROOT, "build", "broken");

/** File, what the break means, the text there, and the text that takes its place. */
const BREAKS = [
  // The wrapper
  ["src/engine.ts", "a lost instance is used again", "      this.#x = undefined;\n      throw this.#failure;", "      throw this.#failure;"],
  ["src/engine.ts", "the memory ceiling is forgotten", "x.memory_pages.value = Math.min(65_536, Math.max(", "x.memory_pages.value = Math.max(65_536, Math.max("],
  ["src/engine.ts", "the work counter is never set back", "x.work_left.value = this.#budget;", "x.work_left.value ||= this.#budget;"],
  ["src/engine.ts", "every inner call gets a new work counter", "if (this.#busy) return operation();", "if (this.#busy && this.#budget < 0n) return operation();"],
  ["src/engine.ts", "callbacks use up the budget of the operation", "      x.work_left.value = left;", "      x.work_left.value = left < 0n ? left : x.work_left.value;"],
  ["src/engine.ts", "the last piece of a long result is cut", "for (let from = 0; from < size; from += room) {", "for (let from = 0; from + room <= size; from += room) {"],
  ["src/engine.ts", "only the first piece of a long file goes in", "for (let at = 0; at < piece.length; at += CHUNK) this", "for (let at = 0; at < Math.min(1, piece.length); at += CHUNK) this"],
  ["src/engine.ts", "a byte order mark is swallowed", "ignoreBOM: true", "ignoreBOM: false"],
  ["src/core.ts", "limits.input is not checked in streams", "if (size > most) throw", "if (direct && size > most) throw"],
  ["src/core.ts", "wrong limits are accepted", "if (typeof value !== \"number\" || !(value > 0))", "if (typeof value !== \"number\")"],
  ["src/core.ts", "a locked file counts as open", "return info.encrypted && info.access === 0;", "return info.encrypted && info.access < 0;"],
  ["src/core.ts", "Latin-1 passwords are not tried", "codes.every((c) => c < 256)", "codes.every((c) => c < 128)"],
  ["src/core.ts", "a copy of a changed document is used again", "if (guest?.version !== other.version)", "if (guest === undefined)"],
  ["src/core.ts", "page labels are kept after a change", "if (this.#labels?.version !== this.version)", "if (!this.#labels)"],
  ["src/core.ts", "a page number past the end is accepted", "i < 0 || i >= count) throw new ArgumentError(`there is no page", "i < 0 || i > count) throw new ArgumentError(`there is no page"],
  ["src/document.ts", "the random seed is always the same", "  crypto.getRandomValues(bytes);\n", ""],
  ["src/document.ts", "weak random numbers when there is no better source", "    throw new PdfError(\"encryption needs crypto.getRandomValues, which is missing here\", \"unsupported\");", "    return bytes.map(() => Math.random() * 256);"],
  ["src/document.ts", "encrypt is forgotten on save", "const lock = core.lock;", "const lock = undefined as typeof core.lock;"],
  ["src/document.ts", "the owner password is the user password", "const owner = lock.ownerPassword || user;", "const owner = user;"],
  ["src/document.ts", "permissions are ignored", "if (lock.permissions?.[name] !== false) bits |= bit;", "if (lock.permissions?.[name] !== false || bits !== 0) bits |= bit;"],
  ["src/document.ts", "permissions without an owner password are accepted", "if (limits && (owner === \"\" || plainOwner === plainUser)) {", "if (limits && plainOwner === plainUser) {"],
  ["src/document.ts", "stamps ignore how the page is turned", "invert(target.displayMatrix()),", "invert(toDisplay(target.box(), 0)),"],
  ["src/document.ts", "opacity is lost", "Float64Array.from([...m, opacity])", "Float64Array.from([...m, Math.max(1, opacity)])"],
  ["src/document.ts", "fields are filled before all names are checked", "const [field] = hits;\n      if (!field) throw", "const [field] = hits;\n      if (exact[0]) core.change(\"fill\", exact[0].name, JSON.stringify([\"x\"]), 1);\n      if (!field) throw"],
  ["src/document.ts", "XMP stays when the metadata change", "if (!keepXmp && ", "if (keepXmp && "],
  ["src/document.ts", "clean leaves attached files", "on(options.files, true, 4)", "on(options.files, false, 4)"],
  ["src/document.ts", "a search ignores its limit", "const limit = options.limit ?? 1000;", "const limit = Math.max(1000, options.limit ?? 0);"],
  ["src/document.ts", "a closed document still answers", "    this.#core.close();\n", ""],
  ["src/geometry.ts", "a turned page is off by its width", "return chain(home, [0, -1, 1, 0, 0, w]);", "return chain(home, [0, -1, 1, 0, 0, h]);"],
  ["src/ranges.ts", "file names lead out of the folder", ".split(/[/\\\\]/).at(-1) ?? \"\"", ""],
  // The hard limits in the WebAssembly file
  ["tools/harden-wasm.mjs", "loops cost nothing", "parts.push(input.subarray(from, item.end), charge(work, costs[item.loop]));", "parts.push(input.subarray(from, item.end));"],
  ["tools/harden-wasm.mjs", "the memory grows past its ceiling", "0xad, 0x56, // u64(delta)", "0xad, 0x1a, 0x1a, 0x41, 0x00, // u64(delta)"],
  ["tools/harden-wasm.mjs", "bulk copies cost nothing", "0x42, BULK_SHIFT, 0x88, 0x7d,", "0x42, 63, 0x88, 0x7d,"],
  // The engine
  ["engine/core/crypto.blood", "AES-256 skips a step of its key schedule", "t = sub_word(t)\n", "t = t ^ 0\n"],
  ["engine/core/load.blood", "the largest stream is not limited", "d.max_stream = std.num.min(max_stream, MAX_STREAM)", "d.max_stream = MAX_STREAM"],
  ["engine/core/load.blood", "objects are not counted", "d.max_objects = std.num.min(max_objects, MAX_OBJ_NUM)", "d.max_objects = MAX_OBJ_NUM"],
  ["engine/core/load.blood", "old references lead to new objects", "    d.drop_dangling()\n", ""],
  ["engine/core/load.blood", "damaged files are not repaired", "found = d.rebuild()?", "found = []"],
  ["engine/core/pages.blood", "a page tree with faults is kept", "if !sound { d.moved = true }", ""],
  ["engine/core/pages.blood", "pages do not inherit", "if is_node { shared.set(INHERITED[i], v.to_owned()) }", ""],
  ["engine/core/pages.blood", "the tree may go round in circles", "    seen[n] = true\n", ""],
  ["engine/core/filters.blood", "LZW codes grow one step late", "if next + shift >= 512 { width = 10 }", "if next + shift >= 513 { width = 10 }"],
  ["engine/core/filters.blood", "ASCII85 loses its last bytes", "if count > 1 {", "if count > 9 {"],
  ["engine/core/audit.blood", "scripts in the name tree stay", "(\"JavaScript\", \"javascript\", CLEAN_SCRIPTS), (\"EmbeddedFiles\"", "(\"EmbeddedFiles\""],
  ["engine/core/audit.blood", "actions that run on events stay", "\"AA\" => if d.is_trigger(o, bad)", "\"AA\" => if false && d.is_trigger(o, bad)"],
  ["engine/core/audit.blood", "programs may start", "\"Launch\" => .Some((\"high\", \"launch\", CLEAN_ACTIONS))", "\"Launch\" => .None"],
  ["engine/core/write.blood", "removed pages stay in the file", "if d.gone.contains(num) { continue }", "if num == 0 { continue }"],
  ["engine/core/layout.blood", "right-to-left lines are not turned", "        t.fix_rtl()\n        t.search", "        t.search"],
  ["src/core.ts", "a call that failed is not taken back", "let keep = 0;", "let keep = 1;"],
  ["src/core.ts", "a change that fails inside another one is kept", "if (this.#spoiled) throw this.#spoiled.cause;", ""],
  ["src/check.ts", "arguments are not checked", "if (!test(args[i]))", "if (!test(args[i]) && args.length > 99)"],
  ["engine/core/undo.blood", "changed objects do not come back", "    old.for_each({ i, o => d.objs[i] = o.clone() })\n", ""],
  ["engine/core/undo.blood", "new objects stay after a call that failed", "    d.objs.truncate(count)\n", ""],
  ["engine/core/audit.blood", "cleaning cannot be taken back", "            d.note(i)\n            d.objs[i] = move next\n", "            d.objs[i] = move next\n"],
  ["engine/core/uses.blood", "drawings of other pages come along", "if fewer { .Some(move out) }", "if fewer && false { .Some(move out) }"],
  ["engine/core/uses.blood", "drawings of removed pages stay", "    if theirs.is_empty() { return }\n", "    if theirs.len() > 0 { return }\n"],
  ["engine/core/leave.blood", "texts of removed pages stay in the structure", "    d.walk_structure(d.gone.clone(), true)\n", ""],
  ["engine/core/strip.blood", "texts for screen readers stay", "    if text { d.mute_structure(num) }\n", ""],
  ["engine/core/forms.blood", "text that the font lacks is drawn all the same", "if strict && !d.can_draw(", "if false && !d.can_draw("],
  ["engine/core/forms.blood", "the XML copy of a form keeps the old values", "    if !todo.is_empty() { d.edit_form() { mut f => let _ = f.remove(\"XFA\") } }\n", ""],
  ["engine/core/pages.blood", "links to removed pages stay", "    d.drop_annots(gone)\n", ""],
  ["engine/core/leave.blood", "a field goes with a page that it is not on", "    for x in home { let _ = d.set_key(x.0, \"P\", Obj.Ref { num: x.1, gen: 0 }) }\n", ""],
  ["engine/core/load.blood", "lengths in object streams are guessed", "{ later.push((i, off)) }", "{}"],
  ["engine/core/load.blood", "forms with loose ends stay as they are", "d.settle_root()?; d.settle_fields()", "d.settle_root()?"],
  ["engine/core/lex.blood", "an image without a clear end hides the rest of the page", "if !ok && apart && !loose { maybe = p }", ""],
  ["engine/core/uses.blood", "soft masks and glyphs are not looked at", "    if !d.silent(mut u, res, mut todo) { return .None }\n", ""],
  ["engine/core/forms.blood", "an old appearance counts as the new value", "else if !d.shows_value(w, shown) {", "else if false {"],
  ["engine/cabi/abi.blood", "label styles of a failed call are used again", "    if keep == 0 { s.labels.clear() }\n", ""],
  ["engine/core/copy.blood", "hidden layers show up in copies", "d.add_refs(mine, \"OFF\", hidden)", ""],
];

const wanted = process.argv[2];
const chosen = BREAKS.filter(([file, note]) => !wanted || (wanted === "ts" ? file.startsWith("src/") : `${file} ${note}`.includes(wanted)));

rmSync(COPY, { recursive: true, force: true });
for (const name of ["src", "test", "tools", "engine", "wasm", "dist", "demo", "package.json", "tsconfig.json", "tsconfig.build.json", "vitest.config.ts"]) {
  cpSync(join(ROOT, name), join(COPY, name), { recursive: true, filter: (from) => !/node_modules|__pycache__/.test(from) });
}
symlinkSync(join(ROOT, "node_modules"), join(COPY, "node_modules"));

const run = (command, args) => spawnSync(command, args, { cwd: COPY, encoding: "utf8", timeout: 150_000, killSignal: "SIGKILL", env: { ...process.env, NO_COLOR: "1", CI: "1" } });
// In threads: a test that never ends then goes with the process that is killed.
const test = () => run(process.execPath, [join(ROOT, "node_modules", "vitest", "vitest.mjs"), "run", "--project", "node", "--pool", "threads", "test/api", "test/node/wasm.test.ts"]);
const wasm = readFileSync(join(COPY, "wasm", "pdfsheaf.wasm"));

const clean = test();
if (clean.status !== 0) {
  console.error(clean.stdout.slice(-3000));
  throw new Error("the tests fail before anything is broken");
}

let missed = 0;
for (const [file, note, from, to] of chosen) {
  const path = join(COPY, file);
  const text = readFileSync(path, "utf8");
  if (text.split(from).length !== 2) throw new Error(`${file}: the text for "${note}" must be there once, and is there ${text.split(from).length - 1} times`);
  writeFileSync(path, text.replace(from, () => to));
  const builds = [...(file.startsWith("src/") ? [] : [["tools/build-wasm.mjs"]]), ["tools/build.mjs"]];
  const failed = builds.map((args) => run(process.execPath, args)).find((r) => r.status !== 0);
  let verdict;
  if (failed) verdict = `DOES NOT BUILD ${failed.stderr.slice(0, 600)}`;
  else {
    const result = test();
    const names = [...`${result.stdout}${result.stderr}`.matchAll(/FAIL .*?> (.+)/g)].map((m) => m[1]);
    verdict = result.status === 0 ? "NOT NOTICED" : result.status === null ? "noticed, because the tests never end" : names.length ? `noticed by ${new Set(names).size}: ${names[0]}` : "noticed, because the tests crash";
  }
  if (!verdict.startsWith("noticed")) missed++;
  console.log(`${file}, ${note}: ${verdict}`);
  writeFileSync(path, text);
  if (!file.startsWith("src/")) writeFileSync(join(COPY, "wasm", "pdfsheaf.wasm"), wasm);
}
console.log(`${chosen.length - missed} of ${chosen.length} noticed`);
process.exitCode = missed ? 1 : 0;
