/**
 * Which attachments preview as text (05 "Attachments"), and how. The name
 * decides before the declared type: browsers call `.ts` `video/mp2t`, and
 * the agent bridge sends an extension it doesn't know as
 * `application/octet-stream`.
 */
import { grammarOf } from "../../lib/highlight.js";
import { isHtml } from "./html-preview.js";

/** Text over this size isn't downloaded for a preview; it stays a file to download. */
export const TEXT_PREVIEW_MAX = 2 * 1024 * 1024;

/** Markdown and code over this size show as plain text, which any size renders fast. */
export const RICH_TEXT_MAX = 512 * 1024;

export type TextPreview =
  | { kind: "markdown" | "plain" }
  /** Line numbers, and colors when `lang` names a grammar. */
  | { kind: "code"; lang?: string };

const MARKDOWN = new Set(["md", "markdown", "mdown", "mkd"]);

/** Prose, logs and tables: wrapped, without line numbers. */
const PLAIN = new Set(
  "txt text log out err csv tsv rst adoc asciidoc org srt vtt eml ics vcf readme license licence copying notice authors contributors changelog".split(
    " ",
  ),
);

/** Extensions the highlighter doesn't name itself, by the grammar that reads them. */
const GRAMMAR_FILES = new Map(
  Object.entries({
    cpp: "cc cxx hh hxx ino",
    ini: "cfg conf properties editorconfig env gitconfig npmrc service desktop",
    json: "jsonl ndjson geojson webmanifest map ipynb",
    kotlin: "kts",
    markdown: "mdx",
    php: "phtml",
    powershell: "psm1 psd1",
    python: "pyi pyw",
    ruby: "rake gemspec gemfile rakefile podfile",
    shellscript: "ksh bashrc zshrc zshenv zprofile bash_profile profile",
    xml: "plist xsd xsl xslt xaml csproj rss atom xhtml",
  }).flatMap(([lang, names]) =>
    names.split(" ").map((name) => [name, lang] as const),
  ),
);

/** Code in a language without a grammar here: line numbers, no colors. */
const CODE = new Set(
  "asm astro bat bzl clj cljs cmake cmd coffee cr cu dockerignore elm erl f90 fish fs fsx gitattributes gitignore glsl gradle groovy handlebars hbs hcl hlsl hrl hs jl less lisp lock m ml mli mm mod mustache nim nix nvmrc pas pl pm prisma proto pug r s sass scala scm sum styl svelte tcl tex tf tfvars v vb vhd vim vue wat wgsl zig codeowners jenkinsfile procfile".split(
    " ",
  ),
);

const byName = (name: string): TextPreview | undefined => {
  const lower = name.toLowerCase();
  // `Dockerfile.dev` and `.env.local` carry their type in front.
  const suffix =
    /^(?:\.(env)|(dockerfile))\./.exec(lower)?.slice(1).find(Boolean) ??
    lower.slice(lower.lastIndexOf(".") + 1);
  if (MARKDOWN.has(suffix)) return { kind: "markdown" };
  if (PLAIN.has(suffix)) return { kind: "plain" };
  const lang = grammarOf(suffix) ?? GRAMMAR_FILES.get(suffix);
  if (lang) return { kind: "code", lang };
  return CODE.has(suffix) ? { kind: "code" } : undefined;
};

/** `text/x-python`, `application/ld+json` and the like name their language. */
const byType = (mimeType: string): TextPreview | undefined => {
  const type = mimeType.split(";")[0].trim().toLowerCase();
  const subtype = type
    .slice(type.indexOf("/") + 1)
    .replace(/^.*\+/, "")
    .replace(/^x-/, "");
  if (type === "text/markdown") return { kind: "markdown" };
  if (/^(text|application)\//.test(type) && grammarOf(subtype))
    return { kind: "code", lang: subtype };
  return type.startsWith("text/") && subtype !== "rtf"
    ? { kind: "plain" }
    : undefined;
};

/** How an attachment previews as text; undefined for images, HTML pages and other files. */
export function textPreview(attachment: {
  mimeType: string;
  name: string;
}): TextPreview | undefined {
  if (attachment.mimeType.startsWith("image/") || isHtml(attachment))
    return undefined;
  return byName(attachment.name) ?? byType(attachment.mimeType);
}

/** A text attachment small enough to preview; an unknown size counts as small enough. */
export const isPreviewableText = (attachment: {
  mimeType: string;
  name: string;
  sizeBytes?: number;
}) =>
  (attachment.sizeBytes ?? 0) <= TEXT_PREVIEW_MAX &&
  textPreview(attachment) !== undefined;

/** Text by its byte order mark, UTF-8 without one: PowerShell's `>` writes UTF-16. */
export function decodeText(bytes: ArrayBuffer): string {
  const [first, second] = new Uint8Array(
    bytes,
    0,
    Math.min(2, bytes.byteLength),
  );
  const encoding =
    first === 0xff && second === 0xfe
      ? "utf-16le"
      : first === 0xfe && second === 0xff
        ? "utf-16be"
        : "utf-8";
  return new TextDecoder(encoding).decode(bytes);
}

/** Text holds no NUL, so a file that does is binary under a text name, such as a `.ts` video. */
export const isBinary = (text: string) => text.includes("\0");

/** Characters in a block of code; one colors in about 20 ms. */
const BLOCK_CHARS = 4096;

/** `text` as blocks of whole lines, which highlight and render one at a time. */
export function codeBlocks(text: string): string[] {
  const blocks: string[] = [];
  let block: string[] = [];
  let size = 0;
  for (const line of text.split("\n")) {
    if (block.length > 0 && size + line.length > BLOCK_CHARS) {
      blocks.push(block.join("\n"));
      block = [];
      size = 0;
    }
    block.push(line);
    size += line.length + 1;
  }
  blocks.push(block.join("\n"));
  return blocks;
}
