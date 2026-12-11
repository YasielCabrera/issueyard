import { Extension, getSchema, mergeAttributes, Node } from "@tiptap/core";
import Code from "@tiptap/extension-code";
import Heading from "@tiptap/extension-heading";
import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableCell, TableHeader, TableKit } from "@tiptap/extension-table";
import StarterKit from "@tiptap/starter-kit";
import { allowedUrl } from "./urls.js";

/** The classes of the read view's mention chip (11 "Mentions"). */
export const MENTION_CLASS =
  "rounded bg-primary/10 px-1 font-medium text-primary no-underline";

/**
 * A top-level block Write mode can't round-trip, such as raw HTML, a
 * footnote or a reference definition (05 "Description editor"). It keeps its
 * Markdown source and is saved as that source, never re-serialized. Only the
 * document holds one, so no command nests it, and one that is pasted or
 * dropped opens again from its source (./source.ts `reopened`).
 */
export const SourceBlock = Node.create({
  name: "sourceBlock",
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return {
      source: { default: "" },
      /** False for a block the read view renders as nothing, such as a link definition. */
      visible: { default: true },
    };
  },
  parseHTML() {
    return [
      {
        tag: "div[data-markdown-source]",
        getAttrs: (element) => ({
          source: element.getAttribute("data-markdown-source") ?? "",
        }),
      },
    ];
  },
  renderHTML({ node }) {
    return ["div", { "data-markdown-source": String(node.attrs.source) }];
  },
  renderText({ node }) {
    return String(node.attrs.source);
  },
  // Backspace or Delete from the block next to it selects it first, so one
  // key press never removes a whole block of source.
  addKeyboardShortcuts() {
    const beside = (side: "nodeBefore" | "nodeAfter") => {
      const { empty, $from } = this.editor.state.selection;
      const atEdge =
        side === "nodeBefore"
          ? $from.parentOffset === 0
          : $from.parentOffset === $from.parent.content.size;
      if (!empty || $from.depth !== 1 || !atEdge) return false;
      const edge = side === "nodeBefore" ? $from.before(1) : $from.after(1);
      return this.editor.state.doc.resolve(edge)[side]?.type.name === this.name;
    };
    return {
      Backspace: () =>
        beside("nodeBefore") && this.editor.commands.selectNodeBackward(),
      Delete: () =>
        beside("nodeAfter") && this.editor.commands.selectNodeForward(),
    };
  },
});

/**
 * What Markdown distinguishes that the Tiptap nodes don't keep: a loose
 * list or item (`spread`), and the text after a code fence's language.
 */
const MarkdownAttributes = Extension.create({
  name: "markdownAttributes",
  addGlobalAttributes: () => [
    {
      types: ["bulletList", "orderedList", "taskList", "listItem", "taskItem"],
      attributes: { spread: { default: false, rendered: false } },
    },
    {
      types: ["codeBlock"],
      attributes: { meta: { default: null, rendered: false } },
    },
  ],
});

const Document = Node.create({
  name: "doc",
  topNode: true,
  content: "(block | sourceBlock)+",
});

/** A GFM cell or heading holds one line of inline content: no paragraphs, lists or breaks. */
const ONE_LINE = "(text | image)*";

/**
 * Links take only the schemes the read view renders (14 §8); any other
 * renders without an href. A `mention:` link looks like the read view's
 * mention chip and stays an ordinary link, `[@Name](mention:0x…)`.
 */
const SafeLink = Link.extend({
  renderHTML({ HTMLAttributes }) {
    const href = String(HTMLAttributes.href ?? "");
    if (!allowedUrl(href)) return ["a", { ...HTMLAttributes, href: "" }, 0];
    return [
      "a",
      href.startsWith("mention:")
        ? mergeAttributes(HTMLAttributes, {
            "data-slot": "mention",
            class: MENTION_CLASS,
          })
        : HTMLAttributes,
      0,
    ];
  },
}).configure({
  openOnClick: false,
  defaultProtocol: "https",
  isAllowedUri: (url) => allowedUrl(url),
  // GFM links only a URL with a scheme or `www.`, so typing `notes.md` stays text.
  shouldAutoLink: (url) => /^(https?:\/\/|www\.)/i.test(url),
  HTMLAttributes: { target: null, rel: null },
});

/** Markdown images are inline: `See ![shot](attachment://…) here`. */
export const InlineImage = Image.configure({ inline: true });

/**
 * The content of the rich editor: the nodes and marks Write mode edits
 * (./mdast.ts maps them to and from Markdown). The editor adds its behavior
 * (node views, menus, placeholder) on top.
 */
export const contentExtensions = [
  StarterKit.configure({
    // Markdown has no underline.
    underline: false,
    link: false,
    code: false,
    document: false,
    heading: false,
  }),
  Document,
  Heading.extend({ content: ONE_LINE }),
  // Markdown nests a code span in a link or emphasis: [`file`](url), **`name`**.
  Code.extend({ excludes: "" }),
  SafeLink,
  TaskList,
  TaskItem.configure({ nested: true }),
  TableKit.configure({
    table: { resizable: false },
    tableCell: false,
    tableHeader: false,
  }),
  TableCell.extend({ content: ONE_LINE }),
  TableHeader.extend({ content: ONE_LINE }),
  InlineImage,
  SourceBlock,
  MarkdownAttributes,
];

/** The schema of `contentExtensions`, for code that opens Markdown without an editor. */
export const contentSchema = getSchema(contentExtensions);
