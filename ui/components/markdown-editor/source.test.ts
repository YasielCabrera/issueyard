// 05 "Description editor": Write mode opens Markdown block by block and
// saves it without rewriting what the user didn't edit, so plan anchors,
// agents' find/replace and GitHub sync see the same bytes; what it does
// write reads back as what the editor showed.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  anchorFromSourceQuote,
  locatePlanAnchor,
} from "@issueyard/plan-anchors";
import { closeHistory, history, undo } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { describe, expect, it } from "vitest";
import { key, toMdast } from "./mdast.js";
import { contentSchema as schema } from "./schema.js";
import {
  openMarkdown,
  parseMarkdown,
  saveMarkdown,
  type MarkdownSource,
} from "./source.js";
import { after } from "./testing.js";

const SPECS = join(import.meta.dirname, "../../../docs/specs");
const FILES = readdirSync(SPECS);
const parser = unified().use(remarkParse).use(remarkGfm);

const opened = new Map<string, ReturnType<typeof openMarkdown>>();
/** `docs/specs/<file>`, opened once for every test that needs it. */
function spec(file: string, eol: "\n" | "\r\n" = "\n") {
  const id = `${file}${eol}`;
  const known = opened.get(id);
  if (known) return known;
  const text = readFileSync(join(SPECS, file), "utf8").replace(/\n/g, eol);
  const result = openMarkdown(text);
  opened.set(id, result);
  return result;
}

const CASES: Record<string, string> = {
  empty: "",
  blankLines: "\n\n\n",
  spaces: "   ",
  leadingAndTrailing: "\n\n# Title\n\nText.\n\n\n",
  noFinalNewline: "Text.",
  byteOrderMark: "﻿# Title\n\nText.\n",
  crlf: "# Title\r\n\r\nOne\r\ntwo\r\n\r\n- a\r\n- b\r\n",
  onlyHtml: "<details>\n<summary>More</summary>\n\nHidden.\n\n</details>\n",
  mention:
    "Ask [@Ana Ruiz](mention:0xabcdef0123456789abcdef0123456789abcdef01) about IY-12 and `snake_case_name`.",
  attachment:
    "![shot.png](attachment://v1:bafy123abc)\n\nSee [spec.pdf](attachment://v1:bafy999).",
  tasks: "- [ ] one\n  - [x] nested done\n  - [ ] nested open\n- [x] two",
  starBullets: "* a\n* b\n\n1) x\n2) y",
  fence:
    "```ts\nconst a: number = 1;\n```\n\n~~~mermaid\ngraph TD; A-->B;\n~~~",
  table: "| a | b |\n|---|:-:|\n| 1 | `x|y` |\n| long cell here | 2 |",
  html: "<details><summary>More</summary>\n\nhidden\n\n</details>\n\nText with <kbd>Ctrl</kbd> inline.",
  footnote: "A claim.[^1]\n\n[^1]: The source.",
  refLink: "See [the docs][d].\n\n[d]: https://example.com",
  hardBreak: "line one  \nline two\\\nline three",
  escapes:
    "2 * 3 * 4 and a_b_c and <not html> and # not heading\n\n\\# literal hash",
  setext: "Title\n=====\n\nSub\n---",
  emphasis: "__bold__ and _em_ and ***both*** and ~~gone~~",
  nestedQuote: "> quote\n> - item\n>\n> more",
  looseList: "- a\n\n- b\n\n  para in b\n- c",
  codeInList: "1. step\n\n   ```sh\n   pnpm test\n   ```\n2. next",
  autolink: "https://example.com and <https://example.org> and www.example.net",
  hr: "a\n\n***\n\nb",
  deepHeadings: "#### Deep heading\n\n###### Deeper",
  imageTitle: '![alt](https://x.dev/a.png "A title")',
  indentedCode: "para\n\n    indented code\n\nend",
  manyBlankLines: "a\n\n\n\nb",
  frontMatter: "---\ntitle: x\n---\n\nBody",
  unclosedFence: "Intro\n\n```js\nconst a = 1;",
};

/** The kinds of the top-level nodes `markdown` opens to. */
function kinds(markdown: string): string[] {
  const kinds: string[] = [];
  openMarkdown(markdown).doc.forEach((node) => kinds.push(node.type.name));
  return kinds;
}

/**
 * `markdown` opened, changed by `edit` the way the editor changes it, and
 * saved; the saved text must read as the editor shows it.
 */
function edited(
  markdown: string,
  edit: (state: EditorState, doc: PMNode) => Transaction,
): string {
  const { doc, source } = openMarkdown(markdown);
  const state = EditorState.create({ doc });
  const changed = state.apply(edit(state, doc)).doc;
  const saved = saveMarkdown(changed, source);
  expectReadsAsShown(saved, changed, source);
  return saved;
}

/** The document `markdown` opens to with its content replaced by `nodes`. */
function written(...nodes: PMNode[]): string {
  return edited("x", (state) =>
    state.tr.replaceWith(0, state.doc.content.size, nodes),
  );
}

/** The position just inside the top-level node that starts with `text`. */
function inside(doc: PMNode, text: string): number {
  let found = -1;
  doc.forEach((node, offset) => {
    if (found === -1 && node.textContent.startsWith(text)) found = offset + 1;
  });
  if (found === -1) throw new Error(`No block starts with ${text}`);
  return found;
}

const { nodes, marks } = schema;
const text = (value: string, ...on: string[]) =>
  schema.text(
    value,
    on.map((mark) => marks[mark].create()),
  );
const paragraph = (...content: (string | PMNode)[]) =>
  nodes.paragraph.create(
    null,
    content.map((part) => (typeof part === "string" ? text(part) : part)),
  );
const item = (value: string) =>
  nodes.listItem.create(null, value ? paragraph(value) : paragraph());
const bullets = (...values: string[]) =>
  nodes.bulletList.create(null, values.map(item));

describe("opening and saving without an edit", () => {
  it.each(Object.entries(CASES))("returns %s byte for byte", (_, markdown) => {
    const { doc, source } = openMarkdown(markdown);
    expect(saveMarkdown(doc, source)).toBe(markdown);
  });

  it.each(FILES)("returns docs/specs/%s byte for byte", (file) => {
    const { doc, source } = spec(file);
    expect(saveMarkdown(doc, source)).toBe(source.text);
  });

  it("opens all but the blocks with raw HTML of docs/specs for editing", () => {
    const locked: string[] = [];
    let total = 0;
    for (const file of FILES)
      spec(file).doc.forEach((node) => {
        total += 1;
        if (node.type.name === "sourceBlock")
          locked.push(String(node.attrs.source));
      });
    expect(total).toBeGreaterThan(1500);
    expect(locked.length).toBeLessThan(10);
    for (const source of locked)
      expect(
        parser.parse(source).children.some(function html(node): boolean {
          return (
            node.type === "html" ||
            ("children" in node && node.children.some(html))
          );
        }),
      ).toBe(true);
  });
});

describe("what Write mode opens for editing", () => {
  it.each([
    ["a paragraph", "Plain **bold** and [a link](https://x.dev).", "paragraph"],
    [
      "a code span in a link",
      "[`file.ts`](src/file.ts) and **`name`**",
      "paragraph",
    ],
    ["an image alone", "![shot](attachment://v1:abc)", "paragraph"],
    ["a task list", "- [ ] one\n  - [x] two", "taskList"],
    ["a table", "| a | b |\n|---|:-:|\n| 1 | 2 |", "table"],
    ["a table with a short row", "| a | b |\n|---|---|\n| 1 |", "table"],
    ["a fenced code block", "```ts\nlet a = 1;\n```", "codeBlock"],
    ["a code fence's info", "```ts title=a.ts\nx\n```", "codeBlock"],
    ["indented code", "    code", "codeBlock"],
    ["a loose list", "- a\n\n- b", "bulletList"],
    ["a loose ordered list", "1. a\n\n2. b", "orderedList"],
    ["a loose item", "- a\n\n  - nested\n- b", "bulletList"],
    ["a list that starts at 3", "3. x\n4. y", "orderedList"],
    [
      "a code block in a list item",
      "1. step\n   ```sh\n   pnpm test\n   ```\n2. next",
      "orderedList",
    ],
    ["a link title", '[a](https://x.dev "t")', "paragraph"],
    ["an image title", '![a](https://x.dev/a.png "t")', "paragraph"],
    ["an aligned table", "| a | b |\n|:-|-:|\n| 1 | 2 |", "table"],
    ["a sixth-level heading", "###### six", "heading"],
    ["a hard break", "a\\\nb", "paragraph"],
    ["strike and inline code", "~~s~~ `c`", "paragraph"],
    ["an escaped heading marker", "\\# not a heading", "paragraph"],
    ["overlapping marks", "*a **b***", "paragraph"],
  ])("opens %s for editing", (_, markdown, expected) => {
    expect(kinds(markdown)).toEqual([expected]);
  });

  it.each([
    ["an HTML block", "<div>x</div>", ["sourceBlock"]],
    ["inline HTML", "Press <kbd>Ctrl</kbd>.", ["sourceBlock"]],
    [
      "a footnote",
      "A claim.[^1]\n\n[^1]: The source.",
      ["sourceBlock", "sourceBlock"],
    ],
    [
      "a reference link and its definition",
      "See [the docs][d].\n\n[d]: https://example.com",
      ["sourceBlock", "sourceBlock"],
    ],
    ["a list of to-dos and plain items", "- [x] a\n- b", ["sourceBlock"]],
    ["an empty list item", "- a\n-", ["sourceBlock"]],
    ["an ordered to-do list", "1. [ ] a", ["sourceBlock"]],
  ])("keeps %s as source", (_, markdown, expected) => {
    expect(kinds(markdown)).toEqual(expected);
  });

  it("marks link and footnote definitions as rendering nothing", () => {
    const shown: unknown[] = [];
    openMarkdown(
      "A[^1] and [b][d].\n\n[d]: https://example.com\n\n[^1]: Note.",
    ).doc.forEach((node) => shown.push(node.attrs.visible));
    expect(shown).toEqual([true, false, false]);
  });
});

describe("what an edited block is written as", () => {
  it("writes literal text that looks like structure with only the escapes it needs", () => {
    expect(
      written(
        paragraph("1. literal"),
        paragraph("- literal"),
        paragraph("# literal"),
        paragraph("---"),
        paragraph("Use snake_case_name for the [M1] flag in 2 * 3 * 4."),
        paragraph("a <T> and `y` and ~z~ and | pipe |"),
      ),
    ).toBe(
      [
        "1\\. literal",
        "\\- literal",
        "\\# literal",
        "\\---",
        "Use snake_case_name for the [M1] flag in 2 * 3 * 4.",
        "a \\<T> and \\`y\\` and \\~z\\~ and | pipe |",
      ].join("\n\n"),
    );
  });

  it("writes a URL typed as text as GFM reads it, a link", () => {
    const saved = written(paragraph("See https://example.com/a_b_c."));
    expect(saved).toBe("See https://example.com/a_b_c.");
    const url = openMarkdown(saved).doc.firstChild?.child(1);
    expect(url?.text).toBe("https://example.com/a_b_c");
    expect(url?.marks.map((mark) => String(mark.attrs.href))).toEqual([
      "https://example.com/a_b_c",
    ]);
  });

  it("keeps the escape a reference to a definition elsewhere needs", () => {
    expect(
      edited("Text.\n\n[M1]: https://example.com", (state, doc) =>
        state.tr.insertText(" See [M1].", after(doc, "Text.")),
      ),
    ).toBe("Text. See \\[M1].\n\n[M1]: https://example.com");
  });

  it("writes a link as an autolink only where it reads as one", () => {
    const link = (href: string) => marks.link.create({ href });
    expect(
      written(
        paragraph(
          "See ",
          schema.text("https://x.dev/a_b", [link("https://x.dev/a_b")]),
          " and ",
          schema.text("docs", [link("https://x.dev/a b")]),
          ".",
        ),
      ),
    ).toBe("See https://x.dev/a_b and [docs](<https://x.dev/a b>).");
  });

  it("nests marks so they don't need HTML, and keeps whitespace outside them", () => {
    expect(
      written(
        paragraph(
          text("one ", "bold"),
          text("two", "bold", "italic"),
          text(" three", "italic"),
          " four ",
          text("five ", "bold"),
          "six",
        ),
      ),
    ).toBe("**one _two_** *three* four **five** six");
  });

  it("fences code that holds a fence with a longer one", () => {
    expect(
      written(
        nodes.codeBlock.create({ language: "md" }, text("```js\nx\n```")),
      ),
    ).toBe("````md\n```js\nx\n```\n````");
  });

  it("writes a URL and image with spaces in angle brackets", () => {
    expect(
      written(
        paragraph(
          nodes.image.create({ src: "https://x.dev/a b.png", alt: "a]b" }),
        ),
      ),
    ).toBe("![a\\]b](<https://x.dev/a b.png>)");
  });

  it("drops a hard break or spaces at the end of a paragraph", () => {
    expect(
      written(
        paragraph(
          " a ",
          nodes.hardBreak.create(),
          "b  ",
          nodes.hardBreak.create(),
        ),
      ),
    ).toBe("a\\\nb");
  });

  it("writes an edited table compactly", () => {
    expect(
      edited("| a |  b |\n|---|:--|\n| 1 |  2 |\n", (state, doc) =>
        state.tr.insertText("X", after(doc, "1")),
      ),
    ).toBe("| a | b |\n| - | :- |\n| 1X | 2 |\n");
  });

  it("saves an empty list item or to-do as nothing, and an emptied list as nothing", () => {
    expect(
      edited("- [ ] ship it\n", (state, doc) =>
        state.tr.insert(
          doc.child(0).nodeSize - 1,
          nodes.taskItem.create({ checked: false }, paragraph()),
        ),
      ),
    ).toBe("- [ ] ship it\n");
    expect(
      edited("- a\n- b\n\nTail", (state, doc) =>
        state.tr.replaceWith(1, doc.child(0).nodeSize - 1, item("")),
      ),
    ).toBe("Tail");
    expect(
      edited("Para", (state) =>
        state.tr.insert(state.doc.content.size, bullets("")),
      ),
    ).toBe("Para");
  });

  it("writes literal text typed after an input rule was undone, which reopens as a paragraph", () => {
    const saved = edited("Intro.", (state) =>
      state.tr.insert(state.doc.content.size, paragraph("- not structure")),
    );
    expect(saved).toBe("Intro.\n\n\\- not structure");
    expect(kinds(saved)).toEqual(["paragraph", "paragraph"]);
  });
});

describe("saving an edit", () => {
  it("changes one line of a spec when one paragraph changes", () => {
    const markdown = readFileSync(join(SPECS, "05-issues.md"), "utf8");
    const saved = edited(markdown, (state, doc) =>
      state.tr.insertText(
        "Edited: ",
        inside(doc, "The description is Markdown"),
      ),
    );
    const before = markdown.split("\n");
    const after = saved.split("\n");
    expect(after).toHaveLength(before.length);
    expect(after.filter((line, i) => line !== before[i])).toEqual([
      "Edited: The description is Markdown. The editor is Tiptap with two modes, inside It's a Plan's inline layout:",
    ]);
  });

  it("changes one line of a list when one item changes", () => {
    const markdown = "1. [M1] One `a`.\n2. [M2] Two *b*.\n3. [M3] Three.\n";
    expect(
      edited(markdown, (state, doc) =>
        state.tr.insertText("!", after(doc, "Two")),
      ),
    ).toBe("1. [M1] One `a`.\n2. [M2] Two! *b*.\n3. [M3] Three.\n");
  });

  it("keeps the whitespace around an edited block", () => {
    const markdown = "# Title\n\n\n\nOne.\n\n\nTwo.\n";
    expect(
      edited(markdown, (state, doc) =>
        state.tr.insertText("!", inside(doc, "One") + 4),
      ),
    ).toBe("# Title\n\n\n\nOne.!\n\n\nTwo.\n");
  });

  it("sets a new block off with a blank line", () => {
    const markdown = "# Title\nOne.";
    const saved = edited(markdown, (state) =>
      state.tr.insert(state.doc.content.size, paragraph("Two.")),
    );
    expect(saved).toBe("# Title\nOne.\n\nTwo.");
  });

  it("writes a changed block with the text's own line endings", () => {
    const markdown = "One.\r\n\r\nTwo.\r\n";
    const saved = edited(markdown, (state, doc) =>
      state.tr.insert(after(doc, "Two."), [
        nodes.hardBreak.create(),
        text("Three."),
      ]),
    );
    expect(saved).toBe("One.\r\n\r\nTwo.\\\r\nThree.\r\n");
  });

  it("serializes a changed block, and only that one", () => {
    const markdown = "* a\n* b\n\nText.\n";
    const saved = edited(markdown, (state, doc) =>
      state.tr.insertText("New ", inside(doc, "Text")),
    );
    expect(saved).toBe("* a\n* b\n\nNew Text.\n");
  });

  it("keeps a block it couldn't open as its source when a neighbor changes", () => {
    const markdown = "<div>x</div>\n\nText.";
    const saved = edited(markdown, (state, doc) =>
      state.tr.insertText("More ", inside(doc, "Text")),
    );
    expect(saved).toBe("<div>x</div>\n\nMore Text.");
  });

  it("keeps a byte-order mark before the first block, and edits after it land where they were made", () => {
    const markdown = "﻿# T\n\nPara\n";
    expect(kinds(markdown)).toEqual(["heading", "paragraph"]);
    expect(
      edited(markdown, (state, doc) =>
        state.tr.insertText("X", after(doc, "Para")),
      ),
    ).toBe("﻿# T\n\nParaX\n");
  });

  it("saves an emptied document as empty, and an empty paragraph as nothing", () => {
    const markdown = "# Title\n\nText.\n";
    expect(
      edited(markdown, (state) => state.tr.delete(0, state.doc.content.size)),
    ).toBe("");
    const { doc, source } = openMarkdown("");
    expect(saveMarkdown(doc, source)).toBe("");
    const typed = EditorState.create({ doc }).tr.insertText("Hello", 1).doc;
    expect(saveMarkdown(typed, source)).toBe("Hello");
  });

  it.each([
    "* a\n* b\n\nText.\n",
    "Title\n=====\n\nText",
    "| a |  b |\n|---|---|\n| 1 |  2 |\n",
    "__bold__ and _em_\n",
    "1) x\n2) y\n",
    "+ a\n+ b\n",
    "Line one\\\nline two\n",
    "~~~\ncode\n~~~\n",
    "# Title #\n",
    "Text with trailing spaces   \n\nNext\n",
  ])("returns %j byte for byte after an edit and its undo", (markdown) => {
    const { doc, source } = openMarkdown(markdown);
    let state = EditorState.create({ doc, plugins: [history()] });
    state = state.apply(state.tr.insertText("X", after(doc, "") + 1));
    expect(saveMarkdown(state.doc, source)).not.toBe(markdown);
    undo(state, (tr) => {
      state = state.apply(tr);
    });
    expect(state.doc.child(0)).not.toBe(doc.child(0));
    expect(saveMarkdown(state.doc, source)).toBe(markdown);
  });
});

describe("joining a written block to its neighbors", () => {
  it("writes a new list after a list with the other marker, so they stay two", () => {
    expect(
      edited("- a", (state) =>
        state.tr.insert(state.doc.content.size, bullets("b")),
      ),
    ).toBe("- a\n\n* b");
  });

  it("writes a new list next to a source block's list with the other marker", () => {
    const markdown = "- a <kbd>b</kbd>";
    expect(kinds(markdown)).toEqual(["sourceBlock"]);
    expect(
      edited(markdown, (state) =>
        state.tr.insert(state.doc.content.size, bullets("c")),
      ),
    ).toBe("- a <kbd>b</kbd>\n\n* c");
  });

  it.each([
    [
      "a heading above it made a paragraph",
      "## Setup\nRun <kbd>x</kbd> then go\n",
      "Setup",
      "Setup\n\nRun <kbd>x</kbd> then go\n",
    ],
    [
      "a heading below it made a paragraph",
      "> q <b>x</b>\n## Next\n",
      "Next",
      "> q <b>x</b>\n\nNext\n",
    ],
  ])(
    "sets a block off from the source block it stood against: %s",
    (_, markdown, heading, expected) => {
      expect(
        edited(markdown, (state, doc) =>
          state.tr.setBlockType(
            inside(doc, heading),
            inside(doc, heading),
            nodes.paragraph,
          ),
        ),
      ).toBe(expected);
    },
  );

  it("closes a fence that would swallow a new paragraph", () => {
    expect(
      edited("Intro\n\n```js\nconst a = 1;", (state) =>
        state.tr.insert(state.doc.content.size, paragraph("After the code")),
      ),
    ).toBe("Intro\n\n```js\nconst a = 1;\n```\n\nAfter the code");
  });

  it("fences indented code that a list would take in once the block between them goes", () => {
    expect(
      edited("- a\n\nMid\n\n    code", (state, doc) =>
        state.tr.delete(
          doc.child(0).nodeSize,
          doc.child(0).nodeSize + doc.child(1).nodeSize,
        ),
      ),
    ).toBe("- a\n\n```\ncode\n```");
    expect(
      edited("Para\n\n    code", (state, doc) =>
        state.tr.replaceWith(0, doc.child(0).nodeSize, bullets("Para")),
      ),
    ).toBe("- Para\n\n```\ncode\n```");
  });
});

/** Where the `index`th top-level node of `doc` starts and ends. */
function top(doc: PMNode, index: number): { from: number; to: number } {
  let from = 0;
  for (let i = 0; i < index; i += 1) from += doc.child(i).nodeSize;
  return { from, to: from + doc.child(index).nodeSize };
}

describe("blocks indented by one to three spaces", () => {
  const insertAfterFirst =
    (node: PMNode) => (state: EditorState, doc: PMNode) =>
      state.tr.insert(top(doc, 0).to, node);
  const remove = (index: number) => (state: EditorState, doc: PMNode) => {
    const { from, to } = top(doc, index);
    return state.tr.delete(from, to);
  };

  it.each([
    [
      "a list, with a block added before it",
      "Intro\n\n  - first\n  - second\n  - third\n",
      insertAfterFirst(paragraph("New")),
      "Intro\n\nNew\n\n  - first\n  - second\n  - third\n",
    ],
    [
      "a list, with the block before it deleted",
      "Intro\n\nMid\n\n  - first\n  - second\n  - third\n",
      remove(1),
      "Intro\n\n  - first\n  - second\n  - third\n",
    ],
    [
      "an ordered list indented three spaces",
      "Intro\n\n   1. first\n   2. second\n",
      insertAfterFirst(paragraph("New")),
      "Intro\n\nNew\n\n   1. first\n   2. second\n",
    ],
    [
      "a list that is the first block",
      "  - first\n  - second\n",
      (state: EditorState) => state.tr.insert(0, paragraph("Top")),
      "Top\n\n  - first\n  - second\n",
    ],
    [
      "a list moved to the end",
      "Intro\n\n  - first\n  - second\n\nEnd.\n",
      (state: EditorState, doc: PMNode) => {
        const { from, to } = top(doc, 1);
        const tr = state.tr.delete(from, to);
        return tr.insert(tr.doc.content.size, doc.child(1));
      },
      "Intro\n\nEnd.\n\n  - first\n  - second\n",
    ],
    [
      "a to-do list indented one space",
      "Todo\n\n - [ ] one\n - [x] two\n",
      insertAfterFirst(paragraph("New")),
      "Todo\n\nNew\n\n - [ ] one\n - [x] two\n",
    ],
    [
      "a list with nested items, now the first block",
      "Steps:\n\n  - first\n    - child\n  - second\n\nEnd.\n",
      remove(0),
      "  - first\n    - child\n  - second\n\nEnd.\n",
    ],
    [
      "a list item holding a code fence",
      "Steps:\n\n  1. run\n\n     ```sh\n     pnpm test\n     ```\n  2. next\n",
      insertAfterFirst(paragraph("New")),
      "Steps:\n\nNew\n\n  1. run\n\n     ```sh\n     pnpm test\n     ```\n  2. next\n",
    ],
    [
      "a code fence",
      "A\n\n  ```\n  x\n  ```\n",
      remove(0),
      "  ```\n  x\n  ```\n",
    ],
    [
      "a paragraph",
      "A\n\n   Indented para\n\nB",
      remove(0),
      "   Indented para\n\nB",
    ],
    [
      "a list in CRLF text",
      "Intro\r\n\r\n  - first\r\n  - second\r\n",
      insertAfterFirst(paragraph("New")),
      "Intro\r\n\r\nNew\r\n\r\n  - first\r\n  - second\r\n",
    ],
  ])("keeps %s byte for byte", (_, markdown, edit, expected) => {
    expect(edited(markdown, edit)).toBe(expected);
  });

  it.each([
    [
      "a list item holding a code fence",
      "Steps:\n\n  1. run\n\n     ```sh\n     pnpm test\n     ```\n  2. next\n",
      "next",
      "Steps:\n\n1. run\n\n   ```sh\n   pnpm test\n   ```\n2. next!\n",
    ],
    [
      "nested items",
      "Steps:\n\n  - first\n    - child\n  - second\n",
      "first",
      "Steps:\n\n- first!\n  - child\n- second\n",
    ],
    [
      "an ordered list indented three spaces, with CRLF",
      "   1. first\r\n   2. second\r\n",
      "second",
      "1. first\r\n2. second!\r\n",
    ],
  ])(
    "rewrites an edited %s from the start of its line",
    (_, markdown, word, expected) => {
      expect(
        edited(markdown, (state, doc) =>
          state.tr.insertText("!", after(doc, word)),
        ),
      ).toBe(expected);
    },
  );
});

describe("a hard-wrapped paragraph", () => {
  it("opens its soft line breaks as spaces, for editing", () => {
    const { doc } = openMarkdown("Ship to:\nAna Ruiz\r\n12 Main St\n");
    expect(kinds("Ship to:\nAna Ruiz\n12 Main St")).toEqual(["paragraph"]);
    expect(doc.child(0).textContent).toBe("Ship to: Ana Ruiz 12 Main St");
    expect(kinds("Line one\nline two\n========")).toEqual(["heading"]);
    expect(kinds("`a\nb` and *c\nd*")).toEqual(["paragraph"]);
  });

  it("keeps its bytes when another block changes, and saves unwrapped once edited", () => {
    const markdown = "Ship to:\nAna Ruiz\n12 Main St\n\nNote.\n";
    expect(
      edited(markdown, (state, doc) =>
        state.tr.insertText("!", after(doc, "Note")),
      ),
    ).toBe("Ship to:\nAna Ruiz\n12 Main St\n\nNote!.\n");
    expect(
      edited(markdown, (state, doc) =>
        state.tr.insertText(",", after(doc, "Ruiz")),
      ),
    ).toBe("Ship to: Ana Ruiz, 12 Main St\n\nNote.\n");
  });
});

describe("escapes in an edited block", () => {
  it("writes the same text for the same document whatever the edits before", () => {
    const markdown = "See \\[foo] here\n\n[foo]: /url\n";
    const definition = (doc: PMNode) => top(doc, 1);
    const typeFirst = (() => {
      const { doc, source } = openMarkdown(markdown);
      let state = EditorState.create({ doc });
      state = state.apply(state.tr.insertText("!", after(doc, "here")));
      saveMarkdown(state.doc, source);
      const { from, to } = definition(state.doc);
      state = state.apply(state.tr.delete(from, to));
      return saveMarkdown(state.doc, source);
    })();
    const deleteFirst = (() => {
      const { doc, source } = openMarkdown(markdown);
      let state = EditorState.create({ doc });
      const { from, to } = definition(doc);
      state = state.apply(state.tr.delete(from, to));
      saveMarkdown(state.doc, source);
      state = state.apply(state.tr.insertText("!", after(state.doc, "here")));
      return saveMarkdown(state.doc, source);
    })();
    expect(typeFirst).toBe("See [foo] here!\n");
    expect(deleteFirst).toBe(typeFirst);
  });

  it.each([
    [
      "a list item with a generic type each",
      Array.from(
        { length: 120 },
        (_, i) => `- item ${i} uses Vec\\<String>`,
      ).join("\n"),
    ],
    [
      "a table row with an escaped pipe each",
      [
        "| a | b |",
        "|---|---|",
        ...Array.from({ length: 100 }, (_, i) => `| ${i} \\| x | y |`),
      ].join("\n"),
    ],
    [
      "a list item with literal stars each",
      Array.from({ length: 100 }, (_, i) => `- ${i} \\* 2 and a\\_b`).join(
        "\n",
      ),
    ],
  ])("saves the first keystroke in %s quickly", (_, markdown) => {
    const { doc, source } = openMarkdown(markdown);
    const state = EditorState.create({ doc });
    const typed = state.apply(state.tr.insertText("!", after(doc, "0"))).doc;
    const started = performance.now();
    const saved = saveMarkdown(typed, source);
    expect(performance.now() - started).toBeLessThan(500);
    expectReadsAsShown(saved, typed, source);
  });

  it("keeps the escape a definition inside a quote or list needs", () => {
    for (const definition of ["> [foo]: /url", "- a\n\n  [foo]: /url"])
      expect(
        edited(`${definition}\n\nText`, (state, doc) =>
          state.tr.insertText(" see [foo] here", after(doc, "Text")),
        ),
      ).toBe(`${definition}\n\nText see \\[foo] here`);
  });
});

describe("a to-do whose own text is empty", () => {
  it("keeps its checkbox", () => {
    const saved = edited("- [ ] head\n  - [ ] t\n", (state, doc) =>
      state.tr.delete(after(doc, "head") - 4, after(doc, "head")),
    );
    expect(saved).toBe("- [ ] &#x20;\n  - [ ] t\n");
    const reopened = openMarkdown(saved);
    expect(kinds(saved)).toEqual(["taskList"]);
    expect(saveMarkdown(reopened.doc, reopened.source)).toBe(saved);
  });
});

describe("plan anchors across a Write mode edit", () => {
  const anchors = (body: string, quotes: string[]) =>
    quotes.map((quote) => {
      const anchor = anchorFromSourceQuote(body, quote, 1);
      if (!("source" in anchor)) throw new Error(`No anchor for ${quote}`);
      return anchor;
    });

  it("keeps the anchors on the blocks the edit didn't touch current", () => {
    const body = [
      "# Plan",
      "",
      "1. First step uses **foo** bar.",
      "2. Second step.",
      "",
      "| Step | Owner |",
      "|---|---|",
      "| one | Ana |",
      "",
      "Closing note with `code`.",
      "",
      "Last paragraph.",
      "",
    ].join("\n");
    const quoted = anchors(body, [
      "First step uses",
      "| one | Ana |",
      "Closing note",
      "Last paragraph",
    ]);
    const saved = edited(body, (state, doc) =>
      state.tr.insertText(
        "the ",
        inside(doc, "Closing note") + "Closing note with ".length,
      ),
    );
    expect(saved).toBe(body.replace("with `code`", "with the `code`"));
    expect(
      quoted.map((anchor) => locatePlanAnchor(saved, anchor).status),
    ).toEqual(["current", "current", "moved", "current"]);
  });

  it("moves a comment on an edited block with snake_case_name and [M1] instead of outdating it", () => {
    const body =
      "# Plan\n\nUse snake_case_name for the [M1] flag in step one.\n\nOther.\n";
    const [anchor] = anchors(body, ["snake_case_name for the [M1] flag"]);
    const saved = edited(body, (state, doc) =>
      state.tr.insertText(", then ship it", after(doc, "step one")),
    );
    expect(saved).toBe(
      "# Plan\n\nUse snake_case_name for the [M1] flag in step one, then ship it.\n\nOther.\n",
    );
    expect(locatePlanAnchor(saved, anchor).status).toBe("moved");
  });
});

describe("parsing pasted Markdown", () => {
  const pasted = (markdown: string) =>
    parseMarkdown(markdown, schema).map((node) => node.toString());

  it("opens raw HTML as the literal text the read view shows", () => {
    expect(pasted("use Vec<String> here")).toEqual([
      'paragraph("use Vec<String> here")',
    ]);
    expect(pasted("- Expected <Foo> but got <Bar>")).toEqual([
      'bulletList(listItem(paragraph("Expected <Foo> but got <Bar>")))',
    ]);
  });

  it("opens a block Write mode can't hold as its literal lines, never locked", () => {
    expect(pasted("## Pasted\n\n<div>raw</div>\n\n- a")).toEqual([
      'heading("Pasted")',
      'paragraph("<div>raw</div>")',
      'bulletList(listItem(paragraph("a")))',
    ]);
    expect(pasted("A claim.[^1]\n\n[^1]: The\nsource.")).toEqual([
      'paragraph("A claim.[^1]")',
      'paragraph("[^1]: The", hardBreak, "source.")',
    ]);
  });
});

/** Mulberry32: the same edits on every run. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TYPED = [
  "x",
  " ",
  "word",
  "*",
  "_",
  "[",
  "]",
  "`",
  "- ",
  "# ",
  "1. ",
  "|",
  "\\",
  "<a>",
  "~",
  "https://x.dev/a_b",
  "Vec<String>",
  " * ",
  "[M1]",
  "2) ",
  "\n",
];

/** Markdown a user could paste, opened as the editor opens a paste. */
const PASTED = [
  "use Vec<String> here",
  "Ship to:\nAna Ruiz",
  "- a\n  - b\n- c",
  "A claim.[^1]\n\n[^1]: The source.",
  "  1. one\n  2. two",
];

/** One random edit of `state`, as a user could make it in Write mode. */
function randomEdit(state: EditorState, random: () => number): Transaction {
  const pick = <T>(list: readonly T[]): T =>
    list[Math.floor(random() * list.length)];
  const { doc, tr } = state;
  const tops: { node: PMNode; pos: number }[] = [];
  doc.forEach((node, pos) => tops.push({ node, pos }));
  const textblocks: { node: PMNode; pos: number }[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) textblocks.push({ node, pos });
    return !node.isTextblock;
  });
  const roll = random();
  if (roll < 0.45 && textblocks.length > 0) {
    const block = pick(textblocks);
    const from =
      block.pos + 1 + Math.floor(random() * (block.node.content.size + 1));
    const kind = random();
    if (kind < 0.6) {
      const typed = pick(TYPED);
      return tr.insertText(
        block.node.type.spec.code || typed !== "\n" ? typed : " ",
        from,
      );
    }
    const to = Math.min(
      block.pos + 1 + block.node.content.size,
      from + 1 + Math.floor(random() * 8),
    );
    if (kind < 0.8) return tr.delete(from, to);
    return tr.addMark(
      from,
      to,
      marks[pick(["bold", "italic", "strike", "code"])].create(),
    );
  }
  const at = pick([...tops.map((top) => top.pos), doc.content.size]);
  if (roll < 0.65) {
    const fresh = pick([
      () => paragraph(pick(TYPED.filter((typed) => typed !== "\n")) + " new"),
      () => bullets("one", "two"),
      () => nodes.orderedList.create({ start: 3 }, [item("three")]),
      () =>
        nodes.taskList.create(null, [
          nodes.taskItem.create({ checked: true }, paragraph("done")),
        ]),
      () => nodes.codeBlock.create({ language: "ts" }, text("let a = 1;")),
      () => nodes.heading.create({ level: 2 }, text("Heading")),
      () => nodes.blockquote.create(null, paragraph("Quoted")),
      () => nodes.horizontalRule.create(),
      () =>
        nodes.table.create(null, [
          nodes.tableRow.create(null, [
            nodes.tableHeader.create(null, text("h")),
            nodes.tableHeader.create(null, text("i")),
          ]),
          nodes.tableRow.create(null, [
            nodes.tableCell.create(null, text("1")),
            nodes.tableCell.create(),
          ]),
        ]),
      () => parseMarkdown(pick(PASTED), schema),
    ])();
    return tr.insert(at, fresh);
  }
  if (tops.length < 2) return tr;
  const top = pick(tops);
  if (roll < 0.85) return tr.delete(top.pos, top.pos + top.node.nodeSize);
  tr.delete(top.pos, top.pos + top.node.nodeSize);
  return tr.insert(tr.mapping.map(at), top.node);
}

/**
 * What the saved text must read as: each top-level node in order, a source
 * block as its own bytes and any other node as its Markdown tree.
 */
function expectReadsAsShown(
  saved: string,
  doc: PMNode,
  source: MarkdownSource,
) {
  const blocks = parser.parse(saved).children;
  const shown: PMNode[] = [];
  doc.forEach((node) => {
    if (node.type.name === "sourceBlock" || toMdast(node)) shown.push(node);
  });
  expect(blocks).toHaveLength(shown.length);
  const neighbors = (index: number): (PMNode | undefined)[] => [
    shown[index - 1],
    shown[index + 1],
  ];
  shown.forEach((node, index) => {
    const block = blocks[index];
    const start = block.position?.start.offset ?? 0;
    const line = saved.lastIndexOf("\n", start - 1) + 1;
    const bytes = saved.slice(
      /^[ \t]*$/.test(saved.slice(line, start)) ? line : start,
      block.position?.end.offset,
    );
    if (node.type.name === "sourceBlock") expect(bytes).toBe(node.attrs.source);
    else
      expect(key(block)).toBe(
        key(toMdast(node) as NonNullable<ReturnType<typeof toMdast>>),
      );
    // A block the session never touched, between neighbors it had, keeps its bytes.
    const slot = source.origin.get(node);
    if (
      slot !== undefined &&
      neighbors(index).every(
        (neighbor, side) =>
          neighbor === undefined ||
          source.origin.get(neighbor) === slot + (side === 0 ? -1 : 1),
      )
    ) {
      const original = source.blocks[slot];
      expect(bytes).toBe(source.text.slice(original.start, original.end));
    }
  });
}

/**
 * Fourteen random edits of a document `openMarkdown` opened, saved after
 * each; the last save, which it returns, must read as the editor shows it
 * and keep untouched blocks byte for byte.
 */
function session(
  opened: ReturnType<typeof openMarkdown>,
  random: () => number,
): string {
  const { doc, source } = opened;
  let state = EditorState.create({ doc, plugins: [history()] });
  for (let step = 0; step < 14; step += 1) {
    if (random() < 0.15)
      undo(state, (tr) => {
        state = state.apply(tr);
      });
    else state = state.apply(closeHistory(randomEdit(state, random)));
    saveMarkdown(state.doc, source);
  }
  const saved = saveMarkdown(state.doc, source);
  expectReadsAsShown(saved, state.doc, source);
  return saved;
}

/**
 * Documents docs/specs doesn't have: lists indented one to three spaces as
 * the first, middle or last block, items holding code fences and nested
 * lists, an indented paragraph, hard-wrapped text, a definition in a quote,
 * and escapes, in CRLF too.
 */
const ADVERSARIAL = (() => {
  const lists = [
    "- a\n- b\n- c",
    "1. a\n2. b",
    "3. a\n4. b",
    "- [ ] a\n- [x] b",
    "- a\n  - nested\n- b",
    "1. run\n\n   ```sh\n   pnpm test\n   ```\n2. next",
  ];
  const others = [
    "Intro with Vec\\<String> and \\[M1] and 2 \\* 3.",
    "Ship to:\nAna Ruiz\n12 Main St",
    "   Indented para",
    "> [foo]: /url\n> quote see [foo]",
    "| a | b |\n|---|---|\n| 1 \\| x | y |",
  ];
  const docs: string[] = [];
  for (const [i, list] of lists.entries())
    for (const indent of [1, 2, 3])
      for (const at of [0, 1, 2]) {
        const blocks = [others[i % 5], others[(i + indent) % 5]];
        blocks.splice(at, 0, list.replace(/^/gm, " ".repeat(indent)));
        const text = `${blocks.join("\n\n")}\n`;
        docs.push(at === indent - 1 ? text.replace(/\n/g, "\r\n") : text);
      }
  return docs;
})();

describe("a seeded edit session", { timeout: 30_000 }, () => {
  it("over docs/specs saves text that reads as the editor shows it, and keeps untouched blocks byte for byte", () => {
    const random = seeded(20261210);
    for (const [index, file] of FILES.entries())
      session(spec(file, index % 3 === 0 ? "\r\n" : "\n"), random);
  });

  it("over indented lists, hard-wrapped text and escapes does the same, and its saves reopen as themselves", () => {
    const random = seeded(20261211);
    for (const markdown of ADVERSARIAL)
      for (let run = 0; run < 3; run += 1) {
        const saved = session(openMarkdown(markdown), random);
        const reopened = openMarkdown(saved);
        expect(saveMarkdown(reopened.doc, reopened.source)).toBe(saved);
      }
  });
});
