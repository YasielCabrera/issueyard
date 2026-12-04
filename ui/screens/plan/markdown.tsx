import { MessageSquarePlus } from "lucide-react";
import {
  createContext,
  createElement,
  useContext,
  type ComponentProps,
  type ReactNode,
} from "react";
import type { Components } from "react-markdown";
import { t } from "../../strings/index.js";
import { Markdown, type MarkdownContext } from "../ticket/markdown.js";

export type BlockKind = "code" | "diagram" | "image";

/** A whole block a margin button comments on. */
export type MarginBlock = {
  kind: BlockKind;
  index: number;
  start: number;
  end: number;
};

type MdNode = {
  type: string;
  lang?: string | null;
  value?: string;
  children?: MdNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
  data?: { hProperties?: Record<string, string> };
};

function blockKind(node: MdNode): BlockKind | undefined {
  if (node.type === "code") return node.lang === "mermaid" ? "diagram" : "code";
  if (node.type !== "paragraph" || !node.children) return undefined;
  const content = node.children.filter(
    (child) => !(child.type === "text" && !child.value?.trim()),
  );
  return content.length === 1 && content[0].type === "image"
    ? "image"
    : undefined;
}

/**
 * Stamps every top-level block with its UTF-16 offsets into the stored body
 * (07 "Renderer requirement"), from the parser's positions on the original
 * string. Code blocks, diagrams and image paragraphs also get their kind and
 * a 1-based index per kind for the margin button. A top-level text node (an
 * HTML block the sanitizer turned into text) becomes a paragraph so it has
 * an element to carry the offsets.
 */
export function remarkPlanSources() {
  return (tree: MdNode) => {
    const counts: Record<BlockKind, number> = { code: 0, diagram: 0, image: 0 };
    tree.children = (tree.children ?? []).map((node) => {
      const block: MdNode =
        node.type === "text"
          ? { type: "paragraph", children: [node], position: node.position }
          : node;
      const start = block.position?.start.offset;
      const end = block.position?.end.offset;
      if (start == null || end == null) return block;
      const props: Record<string, string> = {
        "data-plan-source-start": String(start),
        "data-plan-source-end": String(end),
      };
      const kind = blockKind(block);
      if (kind) {
        counts[kind] += 1;
        props["data-plan-block"] = kind;
        props["data-plan-block-index"] = String(counts[kind]);
      }
      block.data = {
        ...block.data,
        hProperties: { ...block.data?.hProperties, ...props },
      };
      return block;
    });
  };
}

const AskContext = createContext<((block: MarginBlock) => void) | null>(null);

const MARGIN_LABEL = {
  code: "plan.comment.onCode",
  diagram: "plan.comment.onDiagram",
  image: "plan.comment.onImage",
} as const;

type Stamps = {
  node?: unknown;
  "data-plan-source-start"?: string;
  "data-plan-source-end"?: string;
  "data-plan-block"?: BlockKind;
  "data-plan-block-index"?: string;
};
type Stamped = ComponentProps<"p"> & Stamps;

type HastNode = {
  children?: { properties?: Record<string, unknown> }[];
};

const STAMPS = [
  "data-plan-source-start",
  "data-plan-source-end",
  "data-plan-block",
  "data-plan-block-index",
] as const;

/** A fenced block's stamps sit on its `code` child; they belong to the `pre`. */
function fenceStamps(node: unknown): Partial<Stamped> {
  const properties = (node as HastNode | undefined)?.children?.[0]?.properties;
  if (!properties) return {};
  return Object.fromEntries(
    STAMPS.filter((name) => properties[name] != null).map((name) => [
      name,
      String(properties[name]),
    ]),
  );
}

/** Inline code, or the `code` of a fence without the stamps its `pre` carries. */
function Code(props: ComponentProps<"code"> & Stamps) {
  const {
    node: _node,
    "data-plan-source-start": _start,
    "data-plan-source-end": _end,
    "data-plan-block": _kind,
    "data-plan-block-index": _index,
    ...rest
  } = props;
  return <code {...rest} />;
}

/** A block element; a top-level code block, diagram or image gets a margin button. */
function block(tag: string) {
  return function Block(props: Stamped) {
    const { node, children, ...own } = props;
    const rest = tag === "pre" ? { ...own, ...fenceStamps(node) } : own;
    const ask = useContext(AskContext);
    const kind = rest["data-plan-block"];
    if (!kind) return createElement(tag, rest, children);
    const {
      "data-plan-source-start": start,
      "data-plan-source-end": end,
      "data-plan-block": _kind,
      "data-plan-block-index": index,
      ...element
    } = rest;
    const inner: ReactNode =
      kind === "diagram" ? (
        <figure
          className="rounded-md bg-muted p-3"
          aria-label={t("plan.diagram")}
        >
          {createElement(tag, element, children)}
        </figure>
      ) : (
        createElement(tag, element, children)
      );
    return (
      <div
        className="group relative"
        data-plan-source-start={start}
        data-plan-source-end={end}
        data-plan-block={kind}
        data-plan-block-index={index}
      >
        {inner}
        {ask && (
          <button
            type="button"
            data-plan-margin={kind}
            className="absolute -start-8 top-1 flex size-6 items-center justify-center rounded-md text-muted-foreground opacity-0 hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
            aria-label={t(MARGIN_LABEL[kind], { index: index ?? "" })}
            onClick={() =>
              ask({
                kind,
                index: Number(index),
                start: Number(start),
                end: Number(end),
              })
            }
          >
            <MessageSquarePlus aria-hidden className="size-3.5" />
          </button>
        )}
      </div>
    );
  };
}

const BLOCKS: Components = {
  ...Object.fromEntries(
    ["p", "h1", "h2", "h3", "h4", "h5", "h6", "pre"].map((tag) => [
      tag,
      block(tag),
    ]),
  ),
  code: Code,
};

/**
 * The plan body rendered with source offsets: the ticket's Markdown (GFM,
 * the sanitizer, ticket chips, attachments of the ticket) plus the stamps.
 */
export function PlanMarkdown(props: {
  text: string;
  context: MarkdownContext;
  /** Margin buttons on code blocks, diagrams and images; none when absent. */
  onBlockComment?: (block: MarginBlock) => void;
  className?: string;
}) {
  return (
    <AskContext.Provider value={props.onBlockComment ?? null}>
      <div data-plan-document="">
        <Markdown
          text={props.text}
          context={props.context}
          className={props.className}
          remarkPlugins={[remarkPlanSources]}
          components={BLOCKS}
        />
      </div>
    </AskContext.Provider>
  );
}
