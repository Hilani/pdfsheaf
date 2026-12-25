/** Anything pdfsheaf can read a file from: bytes, or an object that gives them, such as a `File`, `Blob` or `Response`. */
export type PdfInput =
  | Uint8Array
  | ArrayBuffer
  | ArrayBufferView
  | { arrayBuffer(): Promise<ArrayBuffer> }
  | AsyncIterable<Uint8Array>
  | { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array | undefined }>; cancel?(reason?: unknown): Promise<void> } };

/** Points (1/72 inch), with the origin at the lower left of the unrotated page. */
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** What one document may use. See docs/limits.md. */
export interface Limits {
  /** Memory in bytes. Default: 1 GiB, and 80 MiB on Cloudflare Workers. */
  memory?: number;
  /**
   * Work for one call, in units of about a millisecond. The engine counts instructions, not time, so the same file gives the same
   * result everywhere. Default: 20,000.
   */
  work?: number;
  /** Decoded size of one stream in bytes, at most 256 MiB. Default: 256 MiB, and 48 MiB on Cloudflare Workers. */
  stream?: number;
  /** Objects in the document, at most 8,388,607. Default: 2,000,000, and 250,000 on Cloudflare Workers. */
  objects?: number;
  /** Size of the file in bytes. Default: no limit besides `memory`. */
  input?: number;
}

export interface OpenOptions {
  /** Opens encrypted files. The user password and the owner password both work. */
  password?: string | Uint8Array;
  limits?: Limits;
}

/** Page numbers count from 0, as array indexes do. Leave it out for every page. */
export type PageSelection = number | Iterable<number>;

/** Called after each page or document. Throw an error in it to stop. */
export type Progress = (done: number, total: number) => void;

export interface DocumentInfo {
  /** Version in the header, such as `1.7`. */
  version: string;
  pageCount: number;
  objectCount: number;
  /** The file was encrypted when it was opened. */
  encrypted: boolean;
  /** Such as `AES-256` or `RC4-128`. Empty for a file that was not encrypted. */
  encryption: string;
  /** Which password opened the file. `user` also stands for a file that opens without one. */
  access: "none" | "user" | "owner";
  /** What the author allows to someone with the user password. pdfsheaf reports this and does not enforce it. */
  permissions: Permissions;
  /** What was wrong with the file and got repaired. */
  warnings: string[];
}

export interface Permissions {
  print: boolean;
  modify: boolean;
  copy: boolean;
  annotate: boolean;
  fillForms: boolean;
  accessibility: boolean;
  assemble: boolean;
  printHighQuality: boolean;
}

export interface Metadata {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  /** The program that made the original document. */
  creator?: string;
  /** The program that made the PDF. */
  producer?: string;
  created?: Date;
  modified?: Date;
  /** Entries with other names. */
  custom: Record<string, string>;
}

/** `null` removes an entry. Entries that are left out stay as they are. */
export interface MetadataChanges {
  title?: string | null;
  author?: string | null;
  subject?: string | null;
  keywords?: string | null;
  creator?: string | null;
  producer?: string | null;
  created?: Date | null;
  modified?: Date | null;
  custom?: Record<string, string | null>;
}

export interface TextOptions {
  /** Keeps columns where they are on the page, with spaces. */
  layout?: boolean;
}

export interface Word {
  text: string;
  rect: Rect;
  /** Font size in points as it appears on the page. */
  size: number;
  font: string;
  /** Number of the line in drawing order. */
  line: number;
  /** Degrees counter-clockwise by which the text is turned on the unrotated page. Ordinary text has 0. */
  angle: number;
}

export interface SearchHit {
  /** Page number from 0. */
  page: number;
  /** The text as it is on the page. */
  text: string;
  /** One box for each line that the hit covers. */
  rects: Rect[];
}

export interface SearchOptions {
  pages?: PageSelection;
  matchCase?: boolean;
  /** Most hits to return. Default: 1000. */
  limit?: number;
  onProgress?: Progress;
}

export interface Bookmark {
  title: string;
  /** Page number from 0, or `null` when the bookmark does not lead to a page. */
  page: number | null;
  /** Address of a web link. It comes from the file, so check it before you open it. */
  url: string | null;
  bold: boolean;
  italic: boolean;
  open: boolean;
  children: Bookmark[];
  /** For `parent` in `addBookmark`. */
  id: number;
}

export interface NewBookmark {
  /** Page number from 0. */
  page?: number;
  url?: string;
  /** `id` of the bookmark it goes under. */
  parent?: number;
  bold?: boolean;
  italic?: boolean;
  /** Shows the bookmarks below it. Default: true. */
  open?: boolean;
}

export interface Attachment {
  /** Comes from the file as it is. Never use it as a path: see `safeName`. */
  name: string;
  description: string;
  /** Size as the file states it, or `null`. */
  size: number | null;
  data(): Uint8Array<ArrayBuffer>;
}

export interface FormField {
  /** Full name, with a dot between levels. */
  name: string;
  type: "text" | "checkbox" | "radio" | "choice" | "button" | "signature";
  /** The value, or `null` when there is none. For a check box or radio button, the state, such as `Yes` or `Off`. */
  value: string | null;
  /** Every selected value of a list that allows several. */
  values: string[];
  defaultValue: string | null;
  /** What a list offers. */
  options: { value: string; label: string }[];
  /** What a check box or radio button can be set to. */
  states: string[];
  /** Pages it is on, from 0. */
  pages: number[];
  /** What a viewer shows as help. */
  tooltip: string;
  readOnly: boolean;
  required: boolean;
  multiline: boolean;
  password: boolean;
  multiple: boolean;
}

/** Text, `true` or `false` for a check box, or several values for a list. */
export type FieldValue = string | number | boolean | readonly string[];

export interface PageImage {
  /** Name inside the page. */
  name: string;
  width: number;
  height: number;
  /** How the PDF stores it, such as `DCTDecode`. */
  filter: string;
  /** The image as a file. JPEG and JPEG 2000 come out unchanged, plain pixels as PNG. */
  file(): ImageFile;
}

export interface ImageFile {
  extension: "jpg" | "jp2" | "png" | "tif" | "jb2" | "bin";
  /** Media type. Empty for `jb2` and `bin`, which no other program opens as they are. */
  type: string;
  data: Uint8Array<ArrayBuffer>;
}

export interface Finding {
  severity: "high" | "medium" | "info";
  /** A stable name, such as `javascript`, `launch`, `embedded-file` or `link`. */
  kind: string;
  /** Object number in the file, or 0. */
  object: number;
  /** Such as the start of a script or the address of a link. It comes from the file. */
  detail: string;
}

export interface CleanOptions {
  /** JavaScript and XFA forms. Default: true. */
  scripts?: boolean;
  /** Actions that start programs, send forms or open other files, and unusual links. Default: true. */
  actions?: boolean;
  /** Attached files. Default: true. */
  files?: boolean;
  /** Sound, video and 3D. Default: true. */
  media?: boolean;
  /** Ordinary web links too. Default: false. */
  links?: boolean;
  /** Title, author, dates and other metadata too. Default: false. */
  metadata?: boolean;
}

export type Corner = "center" | "top" | "bottom" | "left" | "right" | "top-left" | "top-right" | "bottom-left" | "bottom-right";
/** A named place, or the lower left corner in points from the lower left of the page as it is displayed. */
export type Position = Corner | { x: number; y: number };

export interface PlaceOptions {
  pages?: PageSelection;
  position?: Position;
  /** Distance from the edge in points, for named places. Default: 0 for `stamp` and 36 for `label`. */
  margin?: number;
  /** Degrees counter-clockwise. */
  rotate?: number;
  /** From 0 to 1. Default: 1. */
  opacity?: number;
  /** Draws below the content of the page, not on top. */
  under?: boolean;
  onProgress?: Progress;
}

export interface StampOptions extends PlaceOptions {
  /** Page of the source to draw, from 0. Default: 0. */
  sourcePage?: number;
  /** Size relative to the original, or `fit` to fill the page. Default: 1. */
  scale?: number | "fit";
  /** Password of the source. */
  password?: string | Uint8Array;
}

export type LabelFont =
  | "Helvetica"
  | "Helvetica-Bold"
  | "Helvetica-Oblique"
  | "Times-Roman"
  | "Times-Bold"
  | "Times-Italic"
  | "Times-BoldItalic"
  | "Courier"
  | "Courier-Bold";

export interface LabelOptions extends PlaceOptions {
  /** Default: `Helvetica`. These fonts cover Western European text. */
  font?: LabelFont;
  /** Font size in points. Default: 12. */
  size?: number;
  /** Such as `#c00` or `#cc0000`, or red, green and blue from 0 to 1. Default: black. */
  color?: Color;
}

export type Color = string | readonly [number, number, number];

export interface HighlightOptions {
  /** Default: yellow. */
  color?: Color;
  /** Text that a viewer shows for the highlight. */
  note?: string;
}

export interface AppendOptions {
  /** Pages of the source, in the order you want them. Default: every page. */
  pages?: PageSelection;
  /** Page number that the first new page gets. Default: at the end. */
  at?: number;
  /** Adds a bookmark with this title that leads to the first new page. */
  title?: string;
  /** Copies the bookmarks of the source. Default: true. */
  bookmarks?: boolean;
  /** Password of the source, when it is given as a file. */
  password?: string | Uint8Array;
}

export interface EncryptOptions {
  /** Needed to open the file. Leave it out when everyone may open it. */
  userPassword?: string;
  /** Needed to change the permissions. Must differ from the user password when `permissions` are given. */
  ownerPassword?: string;
  /** What the user password allows. What you leave out is allowed. Viewers decide whether they respect this. */
  permissions?: Partial<Permissions>;
}

export interface SaveOptions {
  /** Packs objects into compressed streams (PDF 1.5). Default: true. */
  compact?: boolean;
  /** Merges identical fonts, images and other objects first. Useful after merging many similar files. Default: false. */
  dedupe?: boolean;
}
