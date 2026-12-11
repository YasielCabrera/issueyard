import type { Mark, Node as PMNode, NodeType, Schema } from "@tiptap/pm/model";
import { gfmAutolinkLiteralFromMarkdown } from "mdast-util-gfm-autolink-literal";
import type {
  BlockContent,
  DefinitionContent,
  List,
  ListItem,
  Nodes,
  Paragraph,
  PhrasingContent,
  RootContent,
  Table,
  TableCell,
} from "mdast";

/** A Markdown construct the schema has no node for, such as raw HTML or a footnote. */
class Unrepresentable extends Error {}

/**
 * The editor node a top-level Markdown block opens to, or null when the
 * block holds something the schema has no node for.
 */
export function fromMdast(block: RootContent, schema: Schema): PMNode | null {
  try {
    const node = flowNode(block, schema);
    node.check();
    return node;
  } catch {
    return null;
  }
}

function flowNode(node: Nodes, schema: Schema): PMNode {
  const { nodes } = schema;
  switch (node.type) {
    case "paragraph":
      return nodes.paragraph.create(null, phrasing(node.children, schema, []));
    case "heading":
      return nodes.heading.create(
        { level: node.depth },
        phrasing(node.children, schema, []),
      );
    case "blockquote":
      return nodes.blockquote.create(
        null,
        node.children.map((child) => flowNode(child, schema)),
      );
    case "list":
      return listNode(node, schema);
    case "code":
      return nodes.codeBlock.create(
        { language: node.lang ?? null, meta: node.meta ?? null },
        node.value ? schema.text(lf(node.value)) : null,
      );
    case "thematicBreak":
      return nodes.horizontalRule.create();
    case "table": {
      const align = node.align ?? [];
      return nodes.table.create(
        null,
        node.children.map((row, r) =>
          nodes.tableRow.create(
            null,
            row.children.map((cell, c) =>
              (r === 0 ? nodes.tableHeader : nodes.tableCell).create(
                { align: align[c] ?? null },
                phrasing(cell.children, schema, []),
              ),
            ),
          ),
        ),
      );
    }
    default:
      throw new Unrepresentable(node.type);
  }
}

/** A list whose items are all to-dos or all plain; Write mode has no mixed list. */
function listNode(list: List, schema: Schema): PMNode {
  const { nodes } = schema;
  const tasks = list.children.filter((item) => item.checked != null).length;
  if (tasks > 0 && (tasks < list.children.length || list.ordered))
    throw new Unrepresentable("list");
  const [type, item]: [NodeType, NodeType] =
    tasks > 0
      ? [nodes.taskList, nodes.taskItem]
      : list.ordered
        ? [nodes.orderedList, nodes.listItem]
        : [nodes.bulletList, nodes.listItem];
  return type.create(
    {
      spread: list.spread ?? false,
      ...(list.ordered && { start: list.start ?? 1 }),
    },
    list.children.map((child) =>
      item.create(
        {
          spread: child.spread ?? false,
          ...(tasks > 0 && { checked: child.checked }),
        },
        child.children.map((block) => flowNode(block, schema)),
      ),
    ),
  );
}

function phrasing(
  children: readonly PhrasingContent[],
  schema: Schema,
  marks: readonly Mark[],
): PMNode[] {
  const { nodes, marks: types } = schema;
  const out: PMNode[] = [];
  const add = (mark: Mark) => mark.addToSet(marks);
  for (const child of children) {
    switch (child.type) {
      case "text":
        if (child.value) out.push(schema.text(oneLine(child.value), marks));
        break;
      case "inlineCode":
        if (child.value)
          out.push(schema.text(oneLine(child.value), add(types.code.create())));
        break;
      case "emphasis":
        out.push(
          ...phrasing(child.children, schema, add(types.italic.create())),
        );
        break;
      case "strong":
        out.push(...phrasing(child.children, schema, add(types.bold.create())));
        break;
      case "delete":
        out.push(
          ...phrasing(child.children, schema, add(types.strike.create())),
        );
        break;
      case "link":
        out.push(
          ...phrasing(
            child.children,
            schema,
            add(
              types.link.create({
                href: child.url,
                title: child.title ?? null,
              }),
            ),
          ),
        );
        break;
      case "image":
        out.push(
          nodes.image.create(
            {
              src: child.url,
              alt: child.alt ?? null,
              title: child.title ?? null,
            },
            null,
            marks,
          ),
        );
        break;
      case "break":
        out.push(nodes.hardBreak.create(null, null, marks));
        break;
      default:
        throw new Unrepresentable(child.type);
    }
  }
  return out;
}

function lf(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/**
 * Inline text with each soft line break as a space: the two render the
 * same, and Write mode shows a paragraph's text on one line.
 */
function oneLine(text: string): string {
  return text.replace(/\r\n?|\n/g, " ");
}

/**
 * The Markdown tree of a top-level editor node, or null for one Markdown
 * can't hold: an empty paragraph, a list whose items are all empty, or a
 * node with no Markdown form, so a save never throws.
 */
export function toMdast(node: PMNode): BlockContent | null {
  switch (node.type.name) {
    case "paragraph": {
      const children = phrasingOf(node);
      return children.length > 0 ? { type: "paragraph", children } : null;
    }
    case "heading":
      return {
        type: "heading",
        depth: Number(node.attrs.level) as 1 | 2 | 3 | 4 | 5 | 6,
        children: phrasingOf(node),
      };
    case "blockquote":
      return { type: "blockquote", children: flowOf(node) };
    case "bulletList":
    case "orderedList":
    case "taskList":
      return listOf(node);
    case "codeBlock":
      return {
        type: "code",
        lang: (node.attrs.language as string | null) || null,
        meta: (node.attrs.meta as string | null) || null,
        value: node.textContent,
      };
    case "horizontalRule":
      return { type: "thematicBreak" };
    case "table":
      return tableOf(node);
    default:
      return null;
  }
}

function flowOf(node: PMNode): (BlockContent | DefinitionContent)[] {
  const out: BlockContent[] = [];
  node.forEach((child) => {
    const block = toMdast(child);
    if (block) out.push(block);
  });
  return out;
}

/**
 * Spread is written the way the parser reads it back: a list of one item and
 * an item of one block are tight, and an item whose paragraphs touch is
 * loose. A to-do whose text is empty keeps its checkbox, which GFM reads
 * only before text, as a space.
 */
function listOf(node: PMNode): List | null {
  const ordered = node.type.name === "orderedList";
  const task = node.type.name === "taskList";
  const items: ListItem[] = [];
  node.forEach((item) => {
    const children = flowOf(item);
    if (children.length === 0) return;
    if (task && children[0].type !== "paragraph")
      children.unshift({
        type: "paragraph",
        children: [{ type: "text", value: " " }],
      });
    const touching = children.some(
      (child, i) =>
        i > 0 &&
        child.type === "paragraph" &&
        children[i - 1].type === "paragraph",
    );
    items.push({
      type: "listItem",
      spread: children.length > 1 && (Boolean(item.attrs.spread) || touching),
      checked: task ? Boolean(item.attrs.checked) : null,
      children,
    });
  });
  if (items.length === 0) return null;
  return {
    type: "list",
    ordered,
    start: ordered ? Number(node.attrs.start) : null,
    spread: Boolean(node.attrs.spread) && items.length > 1,
    children: items,
  };
}

function tableOf(node: PMNode): Table {
  const table: Table = { type: "table", align: [], children: [] };
  node.forEach((row, _, r) => {
    const cells: TableCell[] = [];
    row.forEach((cell) => {
      if (r === 0)
        table.align?.push(
          (cell.attrs.align as "left" | "right" | "center" | null) ?? null,
        );
      cells.push({ type: "tableCell", children: phrasingOf(cell, true) });
    });
    table.children.push({ type: "tableRow", children: cells });
  });
  return table;
}

type Frame = {
  readonly mark: Mark | null;
  readonly children: PhrasingContent[];
};

/**
 * Inline content as Markdown nests it: a mark that runs longer opens first,
 * so `*a **b***` keeps its shape, and a code mark is the innermost leaf.
 */
function phrasingOf(node: PMNode, cell = false): PhrasingContent[] {
  const leaves: PMNode[] = [];
  node.forEach((leaf) => leaves.push(leaf));
  const stack: Frame[] = [{ mark: null, children: [] }];
  const close = (depth: number) => {
    while (stack.length > depth) {
      const frame = stack.pop() as Frame;
      stack[stack.length - 1].children.push(...wrap(frame));
    }
  };
  leaves.forEach((leaf, index) => {
    const marks = leaf.marks.filter((mark) => mark.type.name !== "code");
    let depth = 1;
    while (depth < stack.length && stack[depth].mark?.isInSet(marks))
      depth += 1;
    close(depth);
    const extent = (mark: Mark) => {
      let end = index;
      while (end < leaves.length && mark.isInSet(leaves[end].marks)) end += 1;
      return end;
    };
    const opening = marks
      .filter((mark) => !stack.some((frame) => frame.mark?.eq(mark)))
      .sort((a, b) => extent(b) - extent(a));
    for (const mark of opening) stack.push({ mark, children: [] });
    stack[stack.length - 1].children.push(leafOf(leaf));
  });
  close(1);
  // GFM reads a URL in text as a link, and no escape stops it.
  const block: Paragraph = {
    type: "paragraph",
    children: trimEdges(stack[0].children),
  };
  if (cell) splitPipes(block);
  autolinkLiterals?.({ type: "root", children: [block] });
  return block.children;
}

/** Splits text before each `|`, which a cell escapes, so a URL can't hold one. */
function splitPipes(parent: { children: PhrasingContent[] }): void {
  parent.children = parent.children.flatMap((child): PhrasingContent[] => {
    if (child.type === "text")
      return child.value
        .split(/(?=\|)/)
        .map((value) => ({ type: "text", value }));
    if ("children" in child && child.type !== "link") splitPipes(child);
    return [child];
  });
}

const autolinkLiterals = gfmAutolinkLiteralFromMarkdown().transforms?.[0];

function leafOf(leaf: PMNode): PhrasingContent {
  switch (leaf.type.name) {
    case "image":
      return {
        type: "image",
        url: String(leaf.attrs.src ?? ""),
        alt: (leaf.attrs.alt as string | null) ?? null,
        title: (leaf.attrs.title as string | null) ?? null,
      };
    case "hardBreak":
      return { type: "break" };
    default:
      return leaf.marks.some((mark) => mark.type.name === "code")
        ? { type: "inlineCode", value: leaf.textContent }
        : { type: "text", value: leaf.textContent };
  }
}

/**
 * Emphasis can't open after or close before whitespace in Markdown, so the
 * whitespace at its edges moves outside it.
 */
function wrap(frame: Frame): PhrasingContent[] {
  const { mark, children } = frame;
  if (!mark) return children;
  if (mark.type.name === "link")
    return [
      {
        type: "link",
        url: String(mark.attrs.href ?? ""),
        title: (mark.attrs.title as string | null) ?? null,
        children,
      },
    ];
  const inner = [...children];
  const before = splitEdge(inner, "start");
  const after = splitEdge(inner, "end");
  if (inner.length === 0) return [...before, ...after];
  const name = mark.type.name;
  const wrapped: PhrasingContent =
    name === "bold"
      ? { type: "strong", children: inner }
      : name === "italic"
        ? { type: "emphasis", children: inner }
        : { type: "delete", children: inner };
  return [...before, wrapped, ...after];
}

const EDGE = { start: /^[ \t\n]+/, end: /[ \t\n]+$/ };

/** Removes the whitespace and breaks at one edge of `nodes` and returns them. */
function splitEdge(
  nodes: PhrasingContent[],
  edge: "start" | "end",
): PhrasingContent[] {
  const moved: PhrasingContent[] = [];
  while (nodes.length > 0) {
    const index = edge === "start" ? 0 : nodes.length - 1;
    const node = nodes[index];
    if (node.type === "break") {
      moved.push(node);
      nodes.splice(index, 1);
      continue;
    }
    if (node.type !== "text") break;
    const match = EDGE[edge].exec(node.value);
    if (!match) break;
    const rest =
      edge === "start"
        ? node.value.slice(match[0].length)
        : node.value.slice(0, match.index);
    moved.push({ type: "text", value: match[0] });
    if (rest) {
      nodes[index] = { type: "text", value: rest };
      break;
    }
    nodes.splice(index, 1);
  }
  return edge === "start" ? moved : moved.reverse();
}

/**
 * A paragraph, heading or cell as the parser would read it: no whitespace or
 * break at its edges, and no spaces around a hard break.
 */
function trimEdges(children: PhrasingContent[]): PhrasingContent[] {
  const out = [...children];
  splitEdge(out, "start");
  splitEdge(out, "end");
  return out.map((node, i) => {
    if (node.type !== "text") return node;
    let value = node.value;
    if (out[i + 1]?.type === "break") value = value.replace(/[ \t]+$/, "");
    if (out[i - 1]?.type === "break") value = value.replace(/^[ \t]+/, "");
    return value === node.value ? node : { type: "text", value };
  });
}

const PHRASING_PARENTS = new Set(["paragraph", "heading", "tableCell"]);

/**
 * A comparable form of a Markdown node: no positions, `\n` line endings, and
 * inline content as runs of text with the set of marks on each, a soft line
 * break as a space, so two nodes with the same key render the same however
 * their marks nest or their lines wrap.
 */
export function key(node: Nodes): string {
  return JSON.stringify(canonical(node));
}

function canonical(node: Nodes): unknown {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(node).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    if (
      name === "position" ||
      name === "data" ||
      name === "children" ||
      value == null
    )
      continue;
    out[name] = typeof value === "string" ? lf(value) : value;
  }
  if ("children" in node)
    out.children = PHRASING_PARENTS.has(node.type)
      ? runs(node.children as PhrasingContent[], [], [])
      : (node.children as Nodes[]).map(canonical);
  return out;
}

type Run = { text?: string; node?: unknown; marks: string };

function runs(
  children: readonly PhrasingContent[],
  marks: readonly string[],
  out: Run[],
): Run[] {
  const add = (mark: string) => [...new Set([...marks, mark])].sort();
  const id = (set: readonly string[]) => JSON.stringify(set);
  for (const child of children) {
    switch (child.type) {
      case "emphasis":
      case "strong":
      case "delete":
        runs(child.children, add(child.type), out);
        break;
      case "link":
        runs(
          child.children,
          add(JSON.stringify([child.url, child.title ?? null])),
          out,
        );
        break;
      case "text":
      case "inlineCode": {
        const set = id(child.type === "inlineCode" ? add("inlineCode") : marks);
        const last = out.at(-1);
        if (last?.text !== undefined && last.marks === set)
          last.text += oneLine(child.value);
        else if (child.value)
          out.push({ text: oneLine(child.value), marks: set });
        break;
      }
      default:
        out.push({ node: canonical(child), marks: id(marks) });
    }
  }
  return out;
}
