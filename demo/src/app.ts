/** The page. It never sees a PDF, only what the worker says about it, and it puts text from files on the page as text and nothing else. */

import type { Operations } from "./worker.js";

type Result<K extends keyof Operations> = Awaited<ReturnType<Operations[K]>>;

// ---- Talking to the worker ---------------------------------------------------------------------

// The security policy of this page allows one script address to be made in code: this one.
const policy = (window as { trustedTypes?: { createPolicy(name: string, rules: object): { createScriptURL(url: string): string } } }).trustedTypes
  ?.createPolicy("demo-worker", { createScriptURL: (url: string) => (url === "./worker.js" ? url : "") });
const worker = new Worker(policy?.createScriptURL("./worker.js") ?? "./worker.js", { type: "module" });
const waiting = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>();
let calls = 0;
let lastMs = 0;

worker.onmessage = ({ data }: MessageEvent<{ id: number; result?: never; ms?: number; error?: { message: string; code: string } }>) => {
  const call = waiting.get(data.id);
  waiting.delete(data.id);
  if (data.error) call?.reject(Object.assign(new Error(data.error.message), { code: data.error.code }));
  else {
    lastMs = data.ms ?? 0;
    call?.resolve(data.result as never);
  }
};
worker.onerror = () => say("The engine could not start in this browser.", true);

function ask<K extends keyof Operations>(name: K, ...args: Parameters<Operations[K]>): Promise<Result<K>> {
  return new Promise((resolve, reject) => {
    waiting.set(++calls, { resolve, reject });
    worker.postMessage({ id: calls, name, args });
  });
}

// ---- Building the page -------------------------------------------------------------------------

type Child = Node | string | undefined;
type Props = Record<string, string | number | boolean | ((event: never) => void) | undefined>;

/** Makes an element. Strings become text nodes, so markup in them stays text. */
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (typeof value === "function") el.addEventListener(key.slice(2), value as EventListener);
    else if (key === "value") (el as unknown as HTMLInputElement).value = String(value);
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  el.append(...children.filter((c): c is Node | string => c !== undefined));
  return el;
}

const SVG = "http://www.w3.org/2000/svg";
function s(tag: string, props: Record<string, string | number>, text?: string): SVGElement {
  const el = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(props)) el.setAttribute(key, String(value));
  if (text !== undefined) el.textContent = text;
  return el;
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const status = $("status");
const stack = $("stack");
const sheet = $("sheet");
const panel = $("panel");
const tabs = $("tabs");

let overview: Result<"overview"> | undefined;
let current = 0;
let query = "";
let hits: Result<"search"> = [];
let tab = "search";

function say(text: string, bad = false): void {
  status.textContent = text;
  status.classList.toggle("bad", bad);
}
const time = (ms: number): string => (ms < 10 ? `${ms.toFixed(1)} ms` : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
const size = (n: number): string => (n < 1000 ? `${n} bytes` : n < 1e6 ? `${(n / 1000).toFixed(0)} KB` : `${(n / 1e6).toFixed(1)} MB`);
const many = (n: number, one: string): string => `${n.toLocaleString("en")} ${one}${n === 1 ? "" : "s"}`;

/** Runs an action, shows how long the engine took, and shows errors where people look. */
async function act(what: () => Promise<string | void>): Promise<void> {
  document.body.classList.add("busy");
  try {
    const done = await what();
    if (done) say(`${done} The engine took ${time(lastMs)}.`);
  } catch (error) {
    say((error as Error).message, true);
  } finally {
    document.body.classList.remove("busy");
  }
}

function download(file: { name: string; type: string; data: Uint8Array<ArrayBuffer> }): void {
  // Never `text/html`: a file from a PDF must not run as a page of this site.
  const url = URL.createObjectURL(new Blob([file.data], { type: file.type.startsWith("image/") || file.type === "application/pdf" ? file.type : "application/octet-stream" }));
  h("a", { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ---- Opening -----------------------------------------------------------------------------------

const wordDialog = $<HTMLDialogElement>("password");
function askPassword(file: string, wrong: boolean): Promise<string | undefined> {
  $("password-text").textContent = wrong ? `That password does not open ${file}.` : `${file} needs a password.`;
  const input = $<HTMLInputElement>("password-input");
  input.value = "";
  wordDialog.returnValue = "";
  wordDialog.showModal();
  return new Promise((resolve) => wordDialog.addEventListener("close", () => resolve(wordDialog.returnValue === "open" ? input.value : undefined), { once: true }));
}

/** Tries, and asks for a password for as long as one is needed. */
async function withPassword<T>(file: File, use: (password?: string) => Promise<T>): Promise<T | undefined> {
  let password: string | undefined;
  for (;;) {
    try {
      return await use(password);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code !== "password_needed" && code !== "password_wrong") throw error;
      password = await askPassword(file.name, code === "password_wrong");
      if (password === undefined) return undefined;
    }
  }
}

async function load(files: File[]): Promise<void> {
  const [first, ...rest] = files;
  if (!first) return;
  await act(async () => {
    const opened = await withPassword(first, (password) => ask("open", first, first.name, password));
    if (!opened) return "Not opened.";
    overview = opened;
    const ms = lastMs;
    for (const file of rest) await withPassword(file, (password) => ask("merge", [{ file, ...(password ? { password } : {}) }]));
    if (rest.length) overview = await ask("overview");
    current = 0;
    hits = [];
    query = "";
    await show();
    lastMs = ms;
    return `Opened ${many(overview.info.pageCount, "page")}.`;
  });
}

const picker = $<HTMLInputElement>("file");
$("choose").onclick = () => picker.click();
$("another").onclick = () => picker.click();
picker.onchange = () => {
  void load([...(picker.files ?? [])]);
  picker.value = "";
};
$("sample").onclick = () => void act(async () => {
  overview = await ask("sample");
  current = 0;
  const ms = lastMs;
  await show();
  lastMs = ms;
  return "Made a sample.";
});
for (const type of ["dragenter", "dragover"]) addEventListener(type, (event) => {
  event.preventDefault();
  document.body.classList.add("dragging");
});
addEventListener("dragleave", (event) => {
  if (!(event as DragEvent).relatedTarget) document.body.classList.remove("dragging");
});
addEventListener("drop", (event) => {
  event.preventDefault();
  document.body.classList.remove("dragging");
  void load([...((event as DragEvent).dataTransfer?.files ?? [])]);
});

// ---- The document ------------------------------------------------------------------------------

async function show(): Promise<void> {
  document.body.classList.add("open");
  overview = await ask("overview");
  current = Math.max(0, Math.min(current, overview.info.pageCount - 1));
  if (query) hits = await ask("search", query);
  $("name").textContent = `${overview.name}.pdf`;
  await Promise.all([drawStack(), drawSheet()]);
  // The label tool keeps what was typed, so the next label starts from there.
  if (tab !== "mark" || !panel.hasChildNodes()) await drawPanel();
}

async function pageSvg(index: number, detail: boolean): Promise<SVGElement> {
  const { width, height, words } = await ask("words", index);
  const svg = s("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `Words of page ${index + 1}` });
  for (const hit of detail ? hits.filter((x) => x.page === index) : []) {
    for (const b of hit.boxes) svg.append(s("rect", { class: "hit", x: b.left - 1, y: b.top - 1, width: b.width + 2, height: b.height + 2 }));
  }
  for (const { text, size: points, angle, box } of words) {
    // The box is upright even when the text is not, so the length along the text follows from its angle.
    const turn = (angle * Math.PI) / 180;
    const [cos, sin] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))];
    const long = Math.max(cos > sin ? (box.width - points * sin) / cos : (box.height - points * cos) / sin, 0.1);
    const place = `translate(${box.left + box.width / 2} ${box.top + box.height / 2}) rotate(${angle})`;
    if (!detail) {
      svg.append(s("rect", { class: "mark", x: -long / 2, y: -points / 4, width: long, height: points / 2, transform: place }));
      continue;
    }
    const word = s("text", { "font-size": Math.max(points, 1), "text-anchor": "middle", textLength: long, lengthAdjust: "spacingAndGlyphs" }, text);
    word.setAttribute("transform", `${place} translate(0 ${points * 0.27})`);
    svg.append(word);
  }
  return svg;
}

const seen = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    seen.unobserve(target);
    void pageSvg(Number((target as HTMLElement).dataset["page"]), false).then((svg) => target.replaceChildren(svg)).catch(() => {});
  }
});

async function drawStack(): Promise<void> {
  const list = overview?.pages ?? [];
  stack.replaceChildren(...list.map((page) => {
    const paper = h("span", { class: "paper", "data-page": page.index });
    paper.style.aspectRatio = `${page.width} / ${page.height}`;
    seen.observe(paper);
    return h("li", {}, h("button", {
      type: "button", class: "thumb", "aria-label": `Page ${page.index + 1}`, "aria-current": page.index === current ? "page" : undefined,
      onclick: () => void act(() => go(page.index)),
    }, paper, h("span", { class: "number" }, String(page.index + 1))));
  }));
}

async function go(index: number): Promise<void> {
  current = index;
  for (const [i, el] of stack.querySelectorAll("button").entries()) {
    if (i === index) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  }
  await drawSheet();
  if (tab === "text") await drawPanel();
}

async function drawSheet(): Promise<void> {
  if (!overview || overview.info.pageCount === 0) {
    sheet.replaceChildren(h("p", { class: "note" }, "This document has no pages."));
    return;
  }
  const svg = await pageSvg(current, true);
  const empty = !svg.querySelector("text");
  sheet.replaceChildren(svg, ...(empty ? [h("p", { class: "note" }, "No text on this page. It may be a picture or a scan, which this tool does not draw.")] : []));
  sheet.style.aspectRatio = (svg.getAttribute("viewBox") ?? "0 0 1 1").split(" ").slice(2).join(" / ");
}

/** Changes the document and draws it again. */
const change = (what: () => Promise<unknown>, done: string | (() => string)): void => void act(async () => {
  await what();
  const ms = lastMs;
  await show();
  lastMs = ms;
  return typeof done === "string" ? done : done();
});

// ---- Tools -------------------------------------------------------------------------------------

const field = (label: string, input: HTMLElement): HTMLElement => h("label", { class: "field" }, h("span", {}, label), input);
const button = (text: string, onclick: () => void, kind = ""): HTMLElement => h("button", { type: "button", class: kind, onclick }, text);
const check = (label: string, on = false): [HTMLElement, HTMLInputElement] => {
  const input = h("input", { type: "checkbox" });
  input.checked = on;
  return [h("label", { class: "check" }, input, h("span", {}, label)), input];
};
const row = (name: string, value: Child): HTMLElement => h("div", { class: "row" }, h("dt", {}, name), h("dd", {}, value));
const CORNERS = ["center", "top", "bottom", "top-left", "top-right", "bottom-left", "bottom-right"];
const corners = (chosen: string): HTMLSelectElement => {
  const select = h("select", {}, ...CORNERS.map((c) => h("option", { value: c }, c.replace("-", " "))));
  select.value = chosen;
  return select;
};
const title = (text: string, about: string): HTMLElement[] => [h("h2", {}, text), h("p", { class: "about" }, about)];

const tools: Record<string, { label: string; draw: () => Promise<Child[]> }> = {
  search: { label: "Search", draw: async () => {
    const input = h("input", { type: "search", value: query, placeholder: "Such as total", autocomplete: "off" });
    const run = (): void => void act(async () => {
      query = input.value.trim();
      hits = query ? await ask("search", query) : [];
      const ms = lastMs;
      if (hits[0] && !hits.some((x) => x.page === current)) await go(hits[0].page);
      else await drawSheet();
      await drawPanel();
      lastMs = ms;
      return `${many(hits.length, "hit")}.`;
    });
    return [
      ...title("Search", "Finds words across line ends and gives their place on the page."),
      h("form", { class: "inline", onsubmit: (event: Event) => { event.preventDefault(); run(); } }, field("Text to find", input), h("button", { class: "main" }, "Search")),
      ...(hits.length ? [
        h("ul", { class: "list" }, ...hits.slice(0, 100).map((x) => h("li", {}, button(`Page ${x.page + 1}: ${x.text}`, () => void act(() => go(x.page)), "link")))),
        button(`Highlight ${many(hits.length, "hit")} in the PDF`, () => change(() => ask("highlight", query), "Highlighted. Save the PDF to see it in a viewer.")),
      ] : query ? [h("p", {}, `Nothing found for “${query}”.`)] : []),
    ];
  } },
  text: { label: "Text", draw: async () => {
    const [box, layout] = check("Keep columns in place");
    const out = h("pre", { tabindex: 0 });
    const fill = async (): Promise<void> => {
      out.textContent = await ask("text", current, layout.checked) || "No text on this page.";
    };
    layout.onchange = () => void act(fill);
    await fill();
    return [...title("Text", `What is on page ${current + 1}, ready to copy.`), box, out];
  } },
  pages: { label: "Pages", draw: async () => {
    const last = (overview?.info.pageCount ?? 0) - 1;
    const more = h("input", { type: "file", accept: ".pdf,application/pdf", multiple: true, hidden: true });
    more.onchange = () => change(async () => {
      for (const file of more.files ?? []) await withPassword(file, (password) => ask("merge", [{ file, ...(password ? { password } : {}) }]));
    }, "Added.");
    return [
      ...title("Pages", `These act on page ${current + 1}, which you pick on the left.`),
      h("div", { class: "buttons" },
        button("Turn", () => change(() => ask("rotate", current), "Turned.")),
        button("Move up", () => current > 0 && change(async () => { await ask("move", current, current - 1); current--; }, "Moved.")),
        button("Move down", () => current < last && change(async () => { await ask("move", current, current + 1); current++; }, "Moved.")),
        button("Remove", () => last > 0 && change(() => ask("remove", current), "Removed."))),
      h("h3", {}, "Merge"),
      h("p", { class: "about" }, "Adds other PDFs at the end, with their links, forms and bookmarks."),
      more, button("Add PDFs", () => more.click()),
    ];
  } },
  mark: { label: "Label", draw: async () => {
    const text = h("input", { value: "{page} / {pages}" });
    const place = corners("bottom");
    const points = h("input", { type: "number", value: 12, min: 4, max: 200 });
    const turn = h("input", { type: "number", value: 0, min: -180, max: 180 });
    const clear = h("input", { type: "range", value: 100, min: 5, max: 100 });
    const color = h("input", { type: "color", value: "#14231c" });
    const stampAt = corners("top-right");
    const stampScale = h("input", { type: "number", value: 25, min: 1, max: 400 });
    const logo = h("input", { type: "file", accept: ".pdf,application/pdf", hidden: true });
    logo.onchange = () => {
      const file = logo.files?.[0];
      if (file) change(() => ask("stamp", file, stampAt.value as never, Number(stampScale.value) / 100, 1), "Stamped on every page.");
    };
    return [
      ...title("Label", "A line of text on every page: a page number, a date or a watermark."),
      field("Text", text),
      h("div", { class: "pair" }, field("Place", place), field("Size", points)),
      h("div", { class: "pair" }, field("Turn, in degrees", turn), field("Colour", color)),
      field("Opacity", clear),
      h("div", { class: "buttons" },
        button("Add to every page", () => change(() => ask("label", text.value, place.value as never, Number(points.value), Number(clear.value) / 100, Number(turn.value), color.value), "Added."), "main"),
        button("Try a watermark", () => {
          [text.value, place.value, points.value, turn.value, clear.value] = ["DRAFT", "center", "90", "50", "20"];
        })),
      h("h3", {}, "Stamp"),
      h("p", { class: "about" }, "Draws the first page of another PDF, such as a logo or a letterhead."),
      h("div", { class: "pair" }, field("Place", stampAt), field("Size in percent", stampScale)),
      logo, button("Choose a PDF to stamp", () => logo.click()),
    ];
  } },
  form: { label: "Form", draw: async () => {
    const fields = (await ask("fields")).filter((f) => f.type !== "button" && f.type !== "signature");
    if (fields.length === 0) return title("Form", "This document has no form fields.");
    const inputs = fields.slice(0, 200).map((f) => {
      if (f.type === "checkbox") {
        const [el, input] = check(f.name, f.value !== null && f.value !== "Off");
        return { f, el, get: (): string | boolean => input.checked };
      }
      if (f.type === "radio" || f.type === "choice") {
        const all = f.type === "radio" ? f.states.map((v) => ({ value: v, label: v })) : [{ value: "", label: "" }, ...f.options];
        const input = h("select", {}, ...all.map((o) => h("option", { value: o.value }, o.label)));
        input.value = f.value ?? "";
        return { f, el: field(f.name, input), get: (): string => input.value };
      }
      const input = f.multiline ? h("textarea", { rows: 3 }) : h("input", {});
      input.value = f.value ?? "";
      return { f, el: field(f.name, input), get: (): string => input.value };
    });
    const [box, flatten] = check("Make the values part of the page");
    return [...title("Form", `${many(fields.length, "field")}.`), ...inputs.map((i) => i.el), box, button("Fill in", () => {
      const values = Object.fromEntries(inputs.filter((i) => !(i.f.type === "choice" && i.get() === "")).map((i) => [i.f.name, i.get()]));
      change(() => ask("fill", values, flatten.checked), "Filled in.");
    }, "main")];
  } },
  clean: { label: "Clean", draw: async () => {
    const found = await ask("audit");
    const [linkBox, links] = check("Take out web links too");
    const [metaBox, metadata] = check("Take out title, author and dates too");
    return [
      ...title("Clean", found.length ? "What this file can do or give away besides showing pages." : "No scripts, links or attached files. Nothing to clean."),
      ...(found.length ? [h("ul", { class: "list" }, ...found.map((f) => h("li", { class: `finding ${f.severity}` }, h("strong", {}, f.kind), h("span", {}, f.detail))))] : []),
      linkBox, metaBox,
      button("Remove active content", () => {
        let removed = 0;
        change(async () => { removed = (await ask("clean", links.checked, metadata.checked)).reduce((n, r) => n + r.count, 0); }, () => `Removed ${many(removed, "thing")}.`);
      }, "main"),
      h("p", { class: "about" }, "This lowers the risk. It does not make a file safe: a picture or font that attacks a viewer stays."),
    ];
  } },
  files: { label: "Files", draw: async () => {
    const { images, attachments } = await ask("files");
    const get = (what: () => Promise<Result<"image">>): void => void act(async () => {
      const file = await what();
      download(file);
      return `Saved ${file.name}.`;
    });
    return [
      ...title("Files", "Pictures and attached files inside the PDF."),
      ...(images.length ? [h("ul", { class: "list" }, ...images.map((x) => h("li", {}, button(`Page ${x.page + 1}: ${x.width} × ${x.height}`, () => get(() => ask("image", x.page, x.i)), "link"))))] : [h("p", {}, "No pictures.")]),
      ...(attachments.length ? [h("ul", { class: "list" }, ...attachments.map((a) => h("li", {}, button(`${a.name}${a.size === null ? "" : `, ${size(a.size)}`}`, () => get(() => ask("attachment", a.i)), "link"))))] : [h("p", {}, "No attached files.")]),
    ];
  } },
  info: { label: "Info", draw: async () => {
    const { info, metadata, bookmarks } = await ask("details");
    const [name, author] = [h("input", { value: metadata.title ?? "" }), h("input", { value: metadata.author ?? "" })];
    return [
      ...title("Info", "What the file says about itself."),
      field("Title", name), field("Author", author), button("Change", () => change(() => ask("setTitle", name.value, author.value), "Changed.")),
      h("dl", {},
        row("Pages", String(info.pageCount)), row("Objects", info.objectCount.toLocaleString("en")), row("PDF version", info.version),
        row("Encryption", info.encrypted ? info.encryption : "none"), row("Made with", metadata.creator ?? metadata.producer ?? "not stated"),
        row("Created", metadata.created?.toLocaleString() ?? "not stated"), row("Bookmarks", String(bookmarks.length)),
        ...info.warnings.map((w) => row("Repaired", w))),
    ];
  } },
};

tabs.append(...Object.entries(tools).map(([id, tool]) => h("button", {
  type: "button", role: "tab", id: `tab-${id}`, "aria-controls": "panel", "aria-selected": String(id === tab), tabindex: id === tab ? 0 : -1,
  onclick: () => void act(() => pick(id)),
}, tool.label)));
tabs.onkeydown = (event) => {
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const ids = Object.keys(tools);
  const next = ids[(ids.indexOf(tab) + step + ids.length) % ids.length] as string;
  void act(() => pick(next)).then(() => $(`tab-${next}`).focus());
};

async function pick(id: string): Promise<void> {
  tab = id;
  for (const el of tabs.querySelectorAll("button")) {
    const on = el.id === `tab-${id}`;
    el.setAttribute("aria-selected", String(on));
    el.tabIndex = on ? 0 : -1;
  }
  await drawPanel();
}

let drawing = 0;
async function drawPanel(): Promise<void> {
  const mine = ++drawing;
  const children = await (tools[tab] as (typeof tools)[string]).draw();
  if (mine !== drawing) return;
  panel.setAttribute("aria-labelledby", `tab-${tab}`);
  panel.replaceChildren(...children.filter((c): c is Node | string => c !== undefined));
}

// ---- Saving ------------------------------------------------------------------------------------

const saveDialog = $<HTMLDialogElement>("save-dialog");
$("save").onclick = () => saveDialog.showModal();
saveDialog.addEventListener("close", () => {
  if (saveDialog.returnValue !== "save") return;
  const password = $<HTMLInputElement>("save-password");
  void act(async () => {
    const file = await ask("save", password.value, $<HTMLInputElement>("save-print").checked);
    password.value = "";
    download(file);
    return `Saved ${file.name}, ${size(file.data.length)}.`;
  });
});
document.body.dataset["ready"] = "yes";
