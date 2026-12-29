import { memberLabel } from "../../../document-models/shared/handles.js";
import { useAttachmentPreview } from "../../lib/workspace-attachments.js";
import { FileCode, FileText, Image, ImageOff, Maximize2 } from "lucide-react";
import {
  createContext,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import { allowedUrl } from "../../components/markdown-editor/urls.js";
import {
  grammarGeneration,
  highlight,
  onGrammarLoaded,
  styleText,
} from "../../lib/highlight.js";
import { cn } from "../../lib/utils.js";
import {
  findIssue,
  type ProjectDocument,
  type IssueDocument,
} from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  AttachmentViewer,
  isPreviewable,
  type ShownAttachment,
} from "./attachment-viewer.js";
import { HtmlEmbed } from "./html-frame.js";
import { isHtml, isPreviewableHtml } from "./html-preview.js";
import { IssueReference } from "./issue-preview.js";

export const KEY_TOKEN = /\b[A-Z][A-Z0-9]{0,9}-[0-9]+\b/g;

type Node = {
  type: string;
  value?: string;
  url?: string;
  children?: Node[];
  position?: unknown;
};

/**
 * A remark plugin for 05 "Issue references" and the sanitizer of 14 §8:
 * raw HTML becomes text, so it renders as escaped source, and an uppercase
 * `KEY-n` of this workspace becomes an `issue:` link that renders as a chip.
 * Tokens in code, links and URLs stay text.
 */
function remarkIssues(isKey: (token: string) => boolean) {
  const visit = (node: Node) => {
    if (!node.children) return;
    const next: Node[] = [];
    for (const child of node.children) {
      if (child.type === "html") {
        next.push({
          type: "text",
          value: child.value ?? "",
          position: child.position,
        });
        continue;
      }
      if (child.type === "text" && child.value) {
        let last = 0;
        for (const match of child.value.matchAll(KEY_TOKEN)) {
          if (!isKey(match[0])) continue;
          const index = match.index;
          if (index > last)
            next.push({ type: "text", value: child.value.slice(last, index) });
          next.push({
            type: "link",
            url: `issue:${match[0]}`,
            children: [{ type: "text", value: match[0] }],
          });
          last = index + match[0].length;
        }
        if (last < child.value.length)
          next.push({ type: "text", value: child.value.slice(last) });
        continue;
      }
      if (
        child.type !== "link" &&
        child.type !== "linkReference" &&
        child.type !== "inlineCode" &&
        child.type !== "code"
      ) {
        visit(child);
      }
      next.push(child);
    }
    node.children = next;
  };
  return () => (tree: Node) => visit(tree);
}

type HastNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

/**
 * A rehype plugin that colors a fence whose language has a grammar: the
 * `code` of each `pre` gets a span per token. Until the grammar loads, and
 * in any other language, the code stays plain text.
 */
function rehypeCode() {
  const visit = (node: HastNode) => {
    for (const child of node.children ?? []) {
      const code = child.tagName === "pre" ? child.children?.[0] : undefined;
      if (code?.tagName !== "code") {
        visit(child);
        continue;
      }
      const classes = code.properties?.className;
      const lang = (Array.isArray(classes) ? classes : [])
        .map(String)
        .find((name) => name.startsWith("language-"))
        ?.slice("language-".length);
      const text = (code.children ?? []).map((c) => c.value ?? "").join("");
      const lines = highlight(text, lang);
      if (!lines) continue;
      code.children = lines.flatMap((line, index) => [
        ...(index > 0 ? [{ type: "text", value: "\n" }] : []),
        ...line.map((token) => ({
          type: "element",
          tagName: "span",
          properties: {
            className: ["iy-token"],
            style: styleText(token.style),
          },
          children: [{ type: "text", value: token.content }],
        })),
      ]);
    }
  };
  return (tree: HastNode) => visit(tree);
}

export type MarkdownContext = {
  slug: string;
  issueId: string;
  projects: ProjectDocument[];
  issues: IssueDocument[];
  /** The refs this issue carries; others render "Removed attachment". */
  attachments: ShownAttachment[];
  keyOf: (issue: IssueDocument) => string;
  /** Members, for mention chips: the chip shows the current name and falls back to the link text. */
  members?: { address: string; handle: string; displayName?: string | null }[];
};

/**
 * The issue a `KEY-n` token names when it is a key of this workspace's
 * projects (05 "Issue references"); other tokens stay text.
 */
export function issueRefMatcher(
  context: MarkdownContext,
): (token: string) => IssueDocument | undefined {
  const keys = new Set(
    context.projects.map((p) => (p.state.global.key ?? "").toUpperCase()),
  );
  return (token) =>
    keys.has(token.slice(0, token.lastIndexOf("-")))
      ? findIssue(token, context.issues, context.projects)
      : undefined;
}

const ScopeContext = createContext<{
  context: MarkdownContext;
  compact?: boolean;
} | null>(null);

function MarkdownLink({ href, children }: ComponentProps<"a">) {
  const scope = useContext(ScopeContext);
  // The URL transform empties a disallowed scheme; such a link stays text.
  if (!href || !scope) return <span>{children}</span>;
  const { context } = scope;
  if (href.startsWith("issue:"))
    return (
      <IssueChip refText={href.slice("issue:".length)} context={context} />
    );
  if (href.startsWith("mention:"))
    return (
      <MentionChip target={href.slice(8)} context={context}>
        {children}
      </MentionChip>
    );
  if (href.startsWith("attachment:"))
    return (
      <AttachmentLink key={href} href={href} context={context}>
        {children}
      </AttachmentLink>
    );
  return (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  );
}

function MarkdownImage({ src, alt = "" }: ComponentProps<"img">) {
  const scope = useContext(ScopeContext);
  if (typeof src !== "string" || !scope) return null;
  if (src.startsWith("attachment:"))
    return <AttachmentImage key={src} src={src} alt={alt} {...scope} />;
  return /^https?:/i.test(src) ? (
    <RemoteImage key={src} src={src} alt={alt} compact={scope.compact} />
  ) : null;
}

/**
 * The same components on every render: new ones would remount each link and
 * image, which closes the viewer it opened. The keys above drop that state
 * when an edit puts another URL in its place: loading one remote image is no
 * consent to load the next.
 */
const COMPONENTS: Components = { a: MarkdownLink, img: MarkdownImage };

/** Rendered Markdown (`.iy-md`) of descriptions and comments, read-only. */
export function Markdown(props: {
  text: string;
  context: MarkdownContext;
  className?: string;
  compact?: boolean;
  /** Plugins after GFM and the issue chips, such as the plan's source offsets. */
  remarkPlugins?: Options["remarkPlugins"];
  /** Element renderers that replace the defaults below. */
  components?: Components;
}) {
  const { context } = props;
  const match = issueRefMatcher(context);
  const isKey = (token: string) => match(token) !== undefined;
  // A grammar that finishes loading renders this text again, now colored.
  useSyncExternalStore(onGrammarLoaded, grammarGeneration, grammarGeneration);
  const scope = useMemo(
    () => ({ context, compact: props.compact }),
    [context, props.compact],
  );
  return (
    <ScopeContext.Provider value={scope}>
      <div className={cn("iy-md", props.className)}>
        <ReactMarkdown
          remarkPlugins={[
            remarkGfm,
            remarkIssues(isKey),
            ...(props.remarkPlugins ?? []),
          ]}
          rehypePlugins={[rehypeCode]}
          urlTransform={(url) => (allowedUrl(url) ? url : "")}
          components={{ ...COMPONENTS, ...props.components }}
        >
          {props.text}
        </ReactMarkdown>
      </div>
    </ScopeContext.Provider>
  );
}

/** An issue reference: a chip with the status icon and key, and the preview card (05 "Issue references"). */
export function IssueChip(props: {
  refText: string;
  context: MarkdownContext;
}) {
  const issue = findIssue(
    props.refText,
    props.context.issues,
    props.context.projects,
  );
  if (!issue) return <>{props.refText}</>;
  return <IssueReference issue={issue} context={props.context} />;
}

/** `![name](attachment://…)`: an image, or the embed of an HTML page; it opens in the viewer. */
export function AttachmentImage(props: {
  src: string;
  alt: string;
  context: MarkdownContext;
  compact?: boolean;
}) {
  const held = props.context.attachments.find((a) => a.ref === props.src);
  if (held && isHtml(held))
    return (
      <AttachmentPage
        attachment={held}
        context={props.context}
        compact={props.compact}
      />
    );
  return <AttachmentPicture {...props} />;
}

function AttachmentPage(props: {
  attachment: ShownAttachment;
  context: MarkdownContext;
  compact?: boolean;
}) {
  const [viewing, setViewing] = useState<number | null>(null);
  const { attachment } = props;
  if (!isPreviewableHtml(attachment))
    return (
      <span className="inline-flex items-center gap-1">
        <FileCode aria-hidden className="size-3.5" />
        {attachment.name}
      </span>
    );
  const items = props.context.attachments.filter(isPreviewable);
  return (
    <>
      <HtmlEmbed
        documentId={props.context.issueId}
        attachment={attachment}
        compact={props.compact}
        onView={() => setViewing(items.indexOf(attachment))}
        unavailable={<Missing text={t("issue.attachment.unavailable")} />}
      />
      <AttachmentViewer
        context={props.context}
        items={items}
        index={viewing}
        onIndex={setViewing}
      />
    </>
  );
}

function AttachmentPicture(props: {
  src: string;
  alt: string;
  context: MarkdownContext;
  compact?: boolean;
}) {
  const held = props.context.attachments.find((a) => a.ref === props.src);
  const [viewing, setViewing] = useState<number | null>(null);
  const { url, loading } = useAttachmentPreview({
    documentId: props.context.issueId,
    ref: held ? (props.src as `attachment://v${number}:${string}`) : null,
  });
  if (!held) return <Missing text={t("issue.attachment.removed")} />;
  if (url) {
    const items = props.context.attachments.filter(isPreviewable);
    const view = () => setViewing(items.indexOf(held));
    return (
      <>
        <span className="group/image relative inline-block align-top">
          <img
            src={url}
            alt={props.alt}
            onClick={view}
            className={cn(
              "cursor-zoom-in",
              props.compact
                ? "max-h-[500px] max-w-[300px]"
                : "max-h-[500px] max-w-[500px]",
            )}
          />
          <button
            type="button"
            aria-label={t("issue.attachment.view", { name: held.name })}
            onClick={view}
            className="absolute end-1 top-1 flex size-6 items-center justify-center rounded-md bg-background/80 text-foreground opacity-0 shadow-sm outline-none group-hover/image:opacity-100 focus-visible:opacity-100 focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <Maximize2 aria-hidden className="size-3.5" />
          </button>
        </span>
        <AttachmentViewer
          context={props.context}
          items={items}
          index={viewing}
          onIndex={setViewing}
        />
      </>
    );
  }
  return (
    <Missing
      text={
        loading
          ? t("issue.attachment.loading")
          : t("issue.attachment.unavailable")
      }
    />
  );
}

/**
 * A remote image waits behind a placeholder until the reader clicks it, so
 * opening an issue never tells another host who read it (14 §8).
 */
export function RemoteImage(props: {
  src: string;
  alt: string;
  compact?: boolean;
}) {
  const [shown, setShown] = useState(false);
  if (shown)
    return (
      <img
        src={props.src}
        alt={props.alt}
        referrerPolicy="no-referrer"
        className={
          props.compact
            ? "max-h-[500px] max-w-[300px]"
            : "max-h-[500px] max-w-[500px]"
        }
      />
    );
  return (
    <button
      type="button"
      onClick={() => setShown(true)}
      className="inline-flex items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground"
    >
      <Image aria-hidden className="size-3" />
      {t("issue.image.remote", { host: new URL(props.src).host })}
    </button>
  );
}

/** `[name](attachment://…)`: a file's name, which opens the viewer when the viewer shows such a file. */
function AttachmentLink(props: {
  href: string;
  context: MarkdownContext;
  children: ReactNode;
}) {
  const held = props.context.attachments.find((a) => a.ref === props.href);
  const [viewing, setViewing] = useState<number | null>(null);
  if (!held) return <Missing text={t("issue.attachment.removed")} />;
  const label = (
    <>
      <FileText aria-hidden className="size-3.5 shrink-0" />
      {props.children}
    </>
  );
  if (!isPreviewable(held))
    return <span className="inline-flex items-center gap-1">{label}</span>;
  const items = props.context.attachments.filter(isPreviewable);
  return (
    <>
      <button
        type="button"
        title={t("issue.attachment.view", { name: held.name })}
        onClick={() => setViewing(items.indexOf(held))}
        // A plan comment's selection runs through the link's text.
        className="inline-flex cursor-pointer items-center gap-1 rounded-sm text-start text-primary underline decoration-primary/40 underline-offset-2 outline-none select-text focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        {label}
      </button>
      <AttachmentViewer
        context={props.context}
        items={items}
        index={viewing}
        onIndex={setViewing}
      />
    </>
  );
}

function Missing(props: { text: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
      <ImageOff aria-hidden className="size-3" />
      {props.text}
    </span>
  );
}

/** A mention (11 "Mentions"): `@` and the member's current name, else the text the link carries. */
function MentionChip(props: {
  target: string;
  context: MarkdownContext;
  children: ReactNode;
}) {
  const member = props.context.members?.find(
    (m) => m.address.toLowerCase() === props.target.toLowerCase(),
  );
  const name = member ? memberLabel(member) : undefined;
  return (
    <span
      data-slot="mention"
      className="rounded bg-primary/10 px-1 font-medium text-primary"
    >
      {name ? `@${name}` : props.children}
    </span>
  );
}
