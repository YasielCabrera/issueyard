import {
  Fragment,
  Slice,
  type Node as PMNode,
  type Schema,
} from "@tiptap/pm/model";
import type { Nodes, RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkStringify from "remark-stringify";
import { unified } from "unified";
import { fromMdast, key, toMdast } from "./mdast.js";
import { contentSchema } from "./schema.js";

const parser = unified().use(remarkParse).use(remarkGfm);
const writer = (markers: { bullet: "-" | "*"; bulletOrdered: "." | ")" }) =>
  unified()
    .use(remarkStringify, {
      ...markers,
      bulletOther: markers.bullet === "-" ? "*" : "-",
      emphasis: "*",
      fences: true,
      listItemIndent: "one",
      rule: "-",
    })
    .use(remarkGfm, { tablePipeAlign: false });
/** The second writer's lists don't continue a source block's list. */
const writers = [
  writer({ bullet: "-", bulletOrdered: "." }),
  writer({ bullet: "*", bulletOrdered: ")" }),
] as const;

type Block = {
  /** Its line's start when only indentation precedes it, so it keeps its indent. */
  readonly start: number;
  readonly end: number;
  /** The block's `key` as the whole text parsed it. */
  readonly key: string;
};

/** Markdown written for nodes in a document whose definitions are `context`. */
type Written = {
  readonly context: string;
  readonly text: string;
  /** The keys of the blocks `text` reads as, once a join needs them. */
  keys?: readonly string[];
};

/**
 * What saving a document opened from Markdown needs: the text, its
 * top-level blocks, the node each one opened to, and caches by node that
 * keep a keystroke's save to the block it changed.
 */
export type MarkdownSource = {
  readonly text: string;
  readonly eol: "\n" | "\r\n";
  readonly blocks: readonly Block[];
  /** The definitions the blocks' keys were read with. */
  readonly context: string;
  /** The node each block opened to; a node `eq` to it saves as the block's bytes. */
  readonly opened: readonly PMNode[];
  readonly origin: WeakMap<PMNode, number>;
  readonly written: WeakMap<PMNode, Written | null>;
  /** For a node, the last check of its text joined to the text after it. */
  readonly joins: WeakMap<
    PMNode,
    { readonly context: string; readonly text: string; readonly fits: boolean }
  >;
};

function stringify(blocks: RootContent[], markers: 0 | 1 = 0): string {
  return writers[markers]
    .stringify({ type: "root", children: blocks })
    .replace(/\n+$/, "");
}

const BYTE_ORDER_MARK = "﻿";

/** `at`, or the start of its line when only spaces or tabs precede it there. */
function lineStart(text: string, at: number): number {
  const line = text.lastIndexOf("\n", at - 1) + 1;
  return /^[ \t]*$/.test(text.slice(line, at)) ? line : at;
}

/**
 * The node `block`, whose source is `slice`, opens to in Write mode, or
 * null when it must stay source: the schema has no node for something in
 * it, or its Markdown written back wouldn't parse to the same tree. Written
 * back as the same bytes, it parses the same without trying.
 */
function editable(
  block: RootContent,
  slice: string,
  blockKey: string,
  schema: Schema,
): PMNode | null {
  const node = fromMdast(block, schema);
  const tree = node && toMdast(node);
  if (!tree) return null;
  const markdown = stringify([tree]);
  if (markdown === slice.replace(/\r\n/g, "\n")) return node;
  const back = parser.parse(markdown).children;
  return back.length === 1 && key(back[0]) === blockKey ? node : null;
}

/**
 * Opens Markdown for Write mode, one top-level block at a time (05
 * "Description editor"), in a document whose definitions are `context`. A
 * block Write mode can't round-trip opens as a `sourceBlock` that keeps its
 * source. `saveMarkdown(doc, source)` of the result returns `text` unchanged.
 */
export function openMarkdown(
  text: string,
  schema: Schema = contentSchema,
  context = "",
): { doc: PMNode; source: MarkdownSource } {
  const blocks: Block[] = [];
  const opened: PMNode[] = [];
  const origin = new WeakMap<PMNode, number>();
  // The parser drops a leading byte-order mark, which would shift every
  // offset by one; it stays in the text before the first block.
  const mark = text.startsWith(BYTE_ORDER_MARK) ? 1 : 0;
  const parsed = parseIn(text.slice(mark), context);
  const shift = mark - parsed.offset;
  for (const block of parsed.blocks) {
    const start = block.position?.start.offset;
    const end = block.position?.end.offset;
    if (start == null || end == null) continue;
    const from = lineStart(text, start + shift);
    const slice = text.slice(from, end + shift);
    const blockKey = key(block);
    const node =
      editable(block, slice, blockKey, schema) ??
      schema.nodes.sourceBlock.create({
        source: slice,
        visible:
          block.type !== "definition" && block.type !== "footnoteDefinition",
      });
    origin.set(node, opened.length);
    blocks.push({ start: from, end: end + shift, key: blockKey });
    opened.push(node);
  }
  const doc =
    opened.length > 0
      ? schema.topNodeType.createChecked(null, opened)
      : schema.topNodeType.createAndFill();
  if (!doc) throw new Error("The schema has no empty document");
  return {
    doc,
    source: {
      text,
      eol: text.includes("\r\n") ? "\r\n" : "\n",
      blocks,
      context: definitions(doc.content, true).join("\n\n"),
      opened,
      origin,
      written: new WeakMap(),
      joins: new WeakMap(),
    },
  };
}

/**
 * Markdown pasted or inserted into the editor, as editor content. What the
 * user adds is never locked: raw HTML in it is the literal text the read
 * view shows, and a block Write mode can't hold is a paragraph of its lines.
 */
export function parseMarkdown(pasted: string, schema: Schema): PMNode[] {
  const markdown = pasted.startsWith(BYTE_ORDER_MARK)
    ? pasted.slice(1)
    : pasted;
  const nodes: PMNode[] = [];
  for (const block of parser.parse(markdown).children) {
    const start = block.position?.start.offset;
    const end = block.position?.end.offset;
    if (start == null || end == null) continue;
    const slice = markdown.slice(lineStart(markdown, start), end);
    htmlAsText(block);
    nodes.push(
      editable(block, slice, key(block), schema) ?? literal(slice, schema),
    );
  }
  return nodes;
}

function htmlAsText(node: Nodes): void {
  if (node.type === "html") Object.assign(node, { type: "text" });
  else if ("children" in node) node.children.forEach(htmlAsText);
}

function literal(source: string, schema: Schema): PMNode {
  const content: PMNode[] = [];
  source.split(/\r?\n/).forEach((line, index) => {
    if (index > 0) content.push(schema.nodes.hardBreak.create());
    if (line) content.push(schema.text(line));
  });
  return schema.nodes.paragraph.create(null, content);
}

/**
 * `slice`, pasted or dropped into `doc`, with each source block opened
 * again from its source as stored Markdown opens: it stays locked only if
 * that source opens locked, so pasted HTML can't make one up.
 */
export function reopened(slice: Slice, doc: PMNode): Slice {
  const nodes = slice.content.content;
  const locked = (node: PMNode) => node.type.name === "sourceBlock";
  if (!nodes.some(locked)) return slice;
  const context = [
    ...definitions(doc.content, true),
    ...definitions(slice.content, true),
  ].join("\n\n");
  const open = (node: PMNode) =>
    openMarkdown(String(node.attrs.source), doc.type.schema, context).doc
      .content.content;
  return new Slice(
    Fragment.from(nodes.flatMap((node) => (locked(node) ? open(node) : node))),
    slice.openStart,
    slice.openEnd,
  );
}

/**
 * The source of the definitions in `content`, which render as nothing: link
 * definitions, and footnote definitions with `footnotes`. A definition
 * inside a block, such as a quote, is written on its own.
 */
export function definitions(content: Fragment, footnotes: boolean): string[] {
  const found: string[] = [];
  content.forEach((node) => {
    if (node.type.name !== "sourceBlock") return;
    const source = String(node.attrs.source);
    for (const definition of node.attrs.visible ? inside(source) : [source])
      if (footnotes || !definition.trimStart().startsWith("[^"))
        found.push(definition);
  });
  return found;
}

function inside(source: string): string[] {
  if (!source.includes("]:")) return [];
  const found: string[] = [];
  const visit = (node: Nodes) => {
    if (node.type === "definition" || node.type === "footnoteDefinition")
      found.push(stringify([node]));
    else if ("children" in node) node.children.forEach(visit);
  };
  visit(parser.parse(source));
  return found;
}

/** Closes whatever the definitions leave open, so they can't absorb what follows. */
const AFTER_CONTEXT = "\n\n<!---->\n\n";
const contextSize = new Map<string, number>();

/**
 * The top-level blocks `markdown` parses to in a document whose
 * definitions are `context`, and the offset of `markdown` in what was parsed.
 */
function parseIn(
  markdown: string,
  context: string,
): { blocks: RootContent[]; offset: number } {
  if (!context) return { blocks: parser.parse(markdown).children, offset: 0 };
  const prefix = context + AFTER_CONTEXT;
  let size = contextSize.get(context);
  if (size === undefined) {
    if (contextSize.size > 20) contextSize.clear();
    size = parser.parse(prefix).children.length;
    contextSize.set(context, size);
  }
  return {
    blocks: parser.parse(prefix + markdown).children.slice(size),
    offset: prefix.length,
  };
}

const keysIn = (markdown: string, context: string) =>
  parseIn(markdown, context).blocks.map(key);

const DEFINED = /^[ \t]*\[((?:[^\\\]]|\\.)+)\]:/gm;
const BRACKETS = /\\\[((?:[^\\[\]\n]|\\.)*?)\\?\](?![([:])/g;
const SPACED = /(?<=\S[ \t]+)\\([*_])(?=[ \t])/g;
const AUTOLINK = /<(https?:\/\/[^\s<>]*|[^\s<>@]+@[^\s<>]+)>/g;
const label = (name: string) =>
  name
    .replace(/[\t\n\r ]+/g, " ")
    .trim()
    .toLowerCase();

/**
 * `markdown`, as remark writes it, without the escapes text rarely needs:
 * the `\[` of brackets that no link, reference or definition uses, a `\*`
 * or `\_` between spaces inside a line, and an autolink's angle brackets.
 * The text then reads as typed, and a plan comment's quote of it still
 * matches (07 "Anchors").
 */
function unescaped(markdown: string, context: string): string {
  const defined = new Set(
    [...context.matchAll(DEFINED)].map(([, name]) => label(name)),
  );
  return markdown
    .replace(BRACKETS, (escaped, name: string) =>
      defined.has(label(name)) ? escaped : `[${name}]`,
    )
    .replace(SPACED, "$1")
    .replace(AUTOLINK, "$1");
}

/**
 * `nodes` written by remark, or with fewer escapes (`unescaped`) when one
 * parse shows that text reads as the same tree. The same nodes in the same
 * context always give the same text.
 */
function compose(
  nodes: readonly PMNode[],
  context: string,
  eol: string,
  markers: 0 | 1 = 0,
): Written | null {
  const blocks = nodes.map(toMdast).filter((block) => block !== null);
  if (blocks.length === 0) return null;
  const markdown = stringify(blocks, markers);
  let written: Written = { context, text: markdown };
  const candidate = unescaped(markdown, context);
  if (candidate !== markdown) {
    const keys = keysIn(candidate, context);
    if (keys.join("\n") === blocks.map(key).join("\n"))
      written = { context, text: candidate, keys };
  }
  return eol === "\n"
    ? written
    : { ...written, text: written.text.replace(/\n/g, eol) };
}

function serialize(
  node: PMNode,
  source: MarkdownSource,
  context: string,
): Written | null {
  const cached = source.written.get(node);
  if (cached !== undefined && (cached === null || cached.context === context))
    return cached;
  const written =
    node.type.name === "sourceBlock"
      ? { context, text: String(node.attrs.source) }
      : compose([node], context, source.eol);
  source.written.set(node, written);
  return written;
}

type Item = { readonly node: PMNode; slot: number | undefined };

/**
 * The slots of nodes that aren't the opened nodes themselves but equal one
 * that stood between the same neighbors, as after an edit and its undo.
 */
function matchEqual(items: Item[], source: MarkdownSource) {
  let low = -1;
  let run: Item[] = [];
  const flush = (high: number) => {
    let next = low + 1;
    for (const item of run) {
      for (let slot = next; slot < high; slot += 1) {
        if (!source.opened[slot].eq(item.node)) continue;
        item.slot = slot;
        next = slot + 1;
        break;
      }
    }
    run = [];
  };
  for (const item of items) {
    if (item.slot === undefined) {
      run.push(item);
      continue;
    }
    flush(item.slot);
    low = item.slot;
  }
  flush(source.blocks.length);
}

/** A stretch of the saved text: one kept block, or nodes serialized together. */
type Unit = {
  readonly nodes: readonly PMNode[];
  /** The block the first node stands in, so the whitespace before it stays. */
  readonly first: number | undefined;
  readonly last: number | undefined;
  /** The text is the block's own bytes. */
  readonly kept: boolean;
  /** A source block, never rewritten. */
  readonly locked: boolean;
  /** Written with the second writer's list markers. */
  readonly markers: 0 | 1;
  readonly written: Written;
};

function keysOf({ written }: Unit): readonly string[] {
  written.keys ??= keysIn(written.text, written.context);
  return written.keys;
}

/**
 * A run of new nodes between two kept blocks that stands where as many
 * blocks stood takes their places, so an edited block keeps the whitespace
 * around it.
 */
function place(units: Unit[], count: number) {
  let before = -1;
  let runStart = 0;
  for (let i = 0; i <= units.length; i += 1) {
    const unit = units[i] as Unit | undefined;
    if (unit && !unit.kept) continue;
    const after = unit?.first ?? count;
    if (i - runStart === after - before - 1)
      for (let j = runStart; j < i; j += 1) {
        const slot = before + 1 + (j - runStart);
        units[j] = { ...units[j], first: slot, last: slot };
      }
    before = unit?.last ?? count;
    runStart = i + 1;
  }
}

/**
 * Whether `left`'s text, `between` and `right`'s text read as their blocks
 * one after the other, checked by parsing them together.
 */
function joins(
  left: Unit,
  between: string,
  right: Unit,
  source: MarkdownSource,
  context: string,
): boolean {
  const node = left.nodes[left.nodes.length - 1];
  const text = left.written.text + between + right.written.text;
  const known = source.joins.get(node);
  if (known?.text === text && known.context === context) return known.fits;
  const fits =
    keysIn(text, context).join("\n") ===
    [...keysOf(left), ...keysOf(right)].join("\n");
  source.joins.set(node, { context, text, fits });
  return fits;
}

/**
 * The Markdown of `doc`, a document `source` opened (05 "Description
 * editor"). A top-level node that is, or equals, the node a block opened to
 * keeps the block's bytes; a changed or new one is written by remark with
 * fewer escapes where they aren't needed. Each join next to a changed block
 * is checked by parsing it: when two pieces would read as something else
 * together, such as two lists that merge, they are written together as one.
 * Empty paragraphs and list items save as nothing, and an emptied document
 * saves as "".
 */
export function saveMarkdown(doc: PMNode, source: MarkdownSource): string {
  const { text, blocks, eol } = source;
  const context = definitions(doc.content, true).join("\n\n");
  const items: Item[] = [];
  doc.forEach((node) => items.push({ node, slot: source.origin.get(node) }));
  matchEqual(items, source);

  const units: Unit[] = [];
  for (const { node, slot } of items) {
    const locked = node.type.name === "sourceBlock";
    if (slot !== undefined) {
      const block = blocks[slot];
      units.push({
        nodes: [node],
        first: slot,
        last: slot,
        kept: true,
        locked,
        markers: 0,
        written: {
          context,
          text: text.slice(block.start, block.end),
          keys: context === source.context ? [block.key] : undefined,
        },
      });
      continue;
    }
    const written = serialize(node, source, context);
    if (written)
      units.push({
        nodes: [node],
        first: undefined,
        last: undefined,
        kept: false,
        locked,
        markers: 0,
        written,
      });
  }
  if (units.length === 0) return blocks.length === 0 ? text : "";
  place(units, blocks.length);

  const adjacent = (left: Unit, right: Unit) =>
    left.last !== undefined && right.first === left.last + 1;
  const separator = (left: Unit, right: Unit) =>
    adjacent(left, right)
      ? text.slice(
          blocks[left.last as number].end,
          blocks[right.first as number].start,
        )
      : eol + eol;
  const rewrite = (
    nodes: readonly PMNode[],
    first: number | undefined,
    last: number | undefined,
    markers: 0 | 1,
  ): Unit | null => {
    const written = compose(nodes, context, eol, markers);
    return (
      written && {
        nodes,
        first,
        last,
        kept: false,
        locked: false,
        markers,
        written,
      }
    );
  };
  for (let i = 0; i + 1 < units.length;) {
    const left = units[i];
    const right = units[i + 1];
    if (
      (left.kept && right.kept && adjacent(left, right)) ||
      joins(left, separator(left, right), right, source, context)
    ) {
      i += 1;
      continue;
    }
    if (!left.locked && !right.locked) {
      const merged = rewrite(
        [...left.nodes, ...right.nodes],
        left.first,
        right.last,
        0,
      );
      if (merged) {
        units.splice(i, 2, merged);
        i = Math.max(0, i - 1);
      } else i += 1;
      continue;
    }
    // A source block stays as it is, so its neighbor first gives up the
    // whitespace of the block it replaced for a blank line, then changes
    // list markers.
    const at = left.locked ? i + 1 : i;
    const unit = units[at];
    if (!unit.locked && adjacent(left, right)) {
      units[at] = left.locked
        ? { ...unit, first: undefined }
        : { ...unit, last: undefined };
      continue;
    }
    const changed =
      !unit.locked &&
      unit.markers === 0 &&
      rewrite(unit.nodes, unit.first, unit.last, 1);
    if (changed) {
      units[at] = changed;
      i = Math.max(0, at - 1);
    } else i += 1;
  }

  const lead = blocks.length > 0 ? text.slice(0, blocks[0].start) : "";
  const tail =
    blocks.length > 0 ? text.slice(blocks[blocks.length - 1].end) : "";
  let out = lead + units[0].written.text;
  for (let i = 1; i < units.length; i += 1)
    out += separator(units[i - 1], units[i]) + units[i].written.text;
  return out + tail;
}
