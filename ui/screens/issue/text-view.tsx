import { FileText } from "lucide-react";
import {
  Fragment,
  memo,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { highlightBlocks, type CodeToken } from "../../lib/highlight.js";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";
import { useAttachmentText } from "./attachment-text.js";
import { useInView } from "./html-frame.js";
import { Markdown, type MarkdownContext } from "./markdown.js";
import {
  codeBlocks,
  isBinary,
  RICH_TEXT_MAX,
  TEXT_PREVIEW_MAX,
  textPreview,
} from "./text-preview.js";

type Shown = { ref: string; name: string; mimeType: string };

/**
 * A text attachment in the viewer (05 "Attachments"): Markdown as the app
 * renders it elsewhere, code with line numbers and colors, other text as
 * it is.
 */
export function TextView(props: {
  attachment: Shown;
  context: MarkdownContext;
  className?: string;
}) {
  const { attachment, context } = props;
  const { status, text } = useAttachmentText(
    context.issueId,
    attachment.ref,
    TEXT_PREVIEW_MAX,
  );
  return (
    <div
      role="region"
      // Focusable, so the keyboard can scroll it.
      tabIndex={0}
      aria-label={t("issue.attachment.frame", { name: attachment.name })}
      data-text-view={attachment.name}
      className={cn(
        "overflow-auto rounded-sm border bg-card text-card-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        props.className,
      )}
    >
      {text === undefined ? (
        <Note>
          {status === "unavailable"
            ? t("issue.attachment.unavailable")
            : t("issue.attachment.loading")}
        </Note>
      ) : isBinary(text) ? (
        <Note>{t("issue.attachment.notText")}</Note>
      ) : (
        <TextBody text={text} attachment={attachment} context={context} />
      )}
    </div>
  );
}

const Note = (props: { children: ReactNode }) => (
  <p className="flex h-full items-center justify-center p-4 text-center text-sm text-muted-foreground">
    {props.children}
  </p>
);

function TextBody(props: {
  text: string;
  attachment: Shown;
  context: MarkdownContext;
}) {
  const text = useMemo(
    () => props.text.replace(/\r\n?/g, "\n").replace(/\n$/, ""),
    [props.text],
  );
  const preview = textPreview(props.attachment);
  const rich = text.length <= RICH_TEXT_MAX;
  if (preview?.kind === "code")
    return <CodeView text={text} lang={rich ? preview.lang : undefined} />;
  if (preview?.kind === "markdown" && rich)
    return <MarkdownFile text={text} context={props.context} />;
  return (
    <pre className="p-4 font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap">
      {text}
    </pre>
  );
}

type LinkNode = { url?: string; children?: LinkNode[] };

/**
 * Empties the URLs that have no scheme, which the renderer shows as text: an
 * attachment has no folder, so `./other.md` would open a page of the app.
 */
const remarkNoRelativeLinks = () => (tree: LinkNode) => {
  const visit = (node: LinkNode) => {
    if (node.url && !/^[a-z][a-z0-9+.-]*:/i.test(node.url)) node.url = "";
    node.children?.forEach(visit);
  };
  visit(tree);
};

/**
 * A long file takes a tenth of a second to render, and the issue's screen
 * makes a new context each time it renders, so this compares what the
 * context holds.
 */
const MarkdownFile = memo(
  function MarkdownFile(props: { text: string; context: MarkdownContext }) {
    return (
      <Markdown
        text={props.text}
        context={props.context}
        remarkPlugins={[remarkNoRelativeLinks]}
        className="mx-auto max-w-[800px] p-4 sm:p-6"
      />
    );
  },
  (was, is) =>
    was.text === is.text &&
    was.context.projects === is.context.projects &&
    was.context.issues === is.context.issues &&
    was.context.attachments === is.context.attachments &&
    was.context.members === is.context.members,
);

/** Line numbers stay put while long lines scroll sideways, and out of a copy. */
function CodeView(props: { text: string; lang?: string }) {
  const { lang } = props;
  const blocks = useMemo(() => codeBlocks(props.text), [props.text]);
  const numbers = useMemo(
    () => props.text.split("\n").map((_, index) => index + 1),
    [props.text],
  );
  const [colored, setColored] = useState<(CodeToken[][] | undefined)[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    void highlightBlocks(
      blocks,
      lang,
      (index, lines) =>
        setColored((was) => {
          const next = was.slice();
          next[index] = lines;
          return next;
        }),
      controller.signal,
    );
    return () => controller.abort();
  }, [blocks, lang]);
  return (
    <div className="flex w-max min-w-full font-mono text-xs leading-5">
      <pre
        aria-hidden
        className="sticky start-0 border-e bg-card px-3 py-3 text-end text-muted-foreground select-none"
      >
        {numbers.join("\n")}
      </pre>
      <pre className="flex-1 py-3 ps-4 pe-6">
        <code>
          {blocks.map((block, index) => (
            <CodeBlock key={index} text={block} lines={colored[index]} />
          ))}
        </code>
      </pre>
    </div>
  );
}

/** Memoized, so a block that gets its colors leaves the others alone. */
const CodeBlock = memo(function CodeBlock(props: {
  text: string;
  lines?: CodeToken[][];
}) {
  return (
    <span className="block">
      {props.lines?.map((line, index) => (
        <Fragment key={index}>
          {line.map((token, at) => (
            <span key={at} className="iy-token" style={token.style}>
              {token.content}
            </span>
          ))}
          {"\n"}
        </Fragment>
      )) ?? `${props.text}\n`}
    </span>
  );
});

/** Enough characters to fill a thumbnail. */
const EXCERPT = 1000;

/** The first lines of a text attachment, small and inert, downloaded only near the viewport. */
export function TextThumbnail(props: {
  documentId: string;
  attachment: { ref: string; name: string };
  className?: string;
}) {
  const [node, setNode] = useState<HTMLSpanElement | null>(null);
  const inView = useInView(node, true);
  const { status, text } = useAttachmentText(
    props.documentId,
    inView ? props.attachment.ref : null,
    TEXT_PREVIEW_MAX,
  );
  return (
    <span
      ref={setNode}
      inert
      data-text-thumbnail={props.attachment.name}
      className={cn(
        "block overflow-hidden rounded-sm bg-background text-muted-foreground",
        props.className,
      )}
    >
      {text !== undefined && !isBinary(text) ? (
        <span className="block p-1.5 text-start font-mono text-[8px] leading-[11px] whitespace-pre">
          {text.slice(0, EXCERPT)}
        </span>
      ) : (
        <span className="flex h-full items-center justify-center text-[11px]">
          {text !== undefined ? (
            <FileText aria-hidden className="size-8" />
          ) : status === "unavailable" ? (
            t("issue.attachment.unavailable")
          ) : (
            t("issue.attachment.loading")
          )}
        </span>
      )}
    </span>
  );
}
