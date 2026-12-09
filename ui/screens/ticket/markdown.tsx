import { useAttachmentPreview } from "@powerhousedao/reactor-browser";
import { FileText, Image, ImageOff, Maximize2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import { StatusIcon } from "../../components/status-icon.js";
import { AppLink, withTicket } from "../../lib/links.js";
import { shownStatus } from "../../lib/statuses.js";
import { cn } from "../../lib/utils.js";
import {
  findTicket,
  type ProjectDocument,
  type TicketDocument,
} from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { AttachmentViewer, isImage } from "./attachment-viewer.js";

const SCHEMES = /^(https?:|mailto:|attachment:|ticket:|mention:)/i;
const KEY_TOKEN = /\b[A-Z][A-Z0-9]{0,9}-[0-9]+\b/g;

type Node = {
  type: string;
  value?: string;
  url?: string;
  children?: Node[];
  position?: unknown;
};

/**
 * A remark plugin for 05 "Ticket references" and the sanitizer of 14 §8:
 * raw HTML becomes text, so it renders as escaped source, and an uppercase
 * `KEY-n` of this workspace becomes a `ticket:` link that renders as a chip.
 * Tokens in code, links and URLs stay text.
 */
function remarkTickets(isKey: (token: string) => boolean) {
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
            url: `ticket:${match[0]}`,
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

export type MarkdownContext = {
  slug: string;
  ticketId: string;
  projects: ProjectDocument[];
  tickets: TicketDocument[];
  /** The refs this ticket carries; others render "Removed attachment". */
  attachments: { ref: string; name: string; mimeType: string }[];
  keyOf: (ticket: TicketDocument) => string;
  /** Members, for mention chips: the chip shows the current name and falls back to the link text. */
  members?: { address: string; handle: string; displayName?: string | null }[];
};

/** Rendered Markdown (`.tl-md`) of descriptions and comments, read-only. */
export function Markdown(props: {
  text: string;
  context: MarkdownContext;
  className?: string;
  compact?: boolean;
  /** Plugins after GFM and the ticket chips, such as the plan's source offsets. */
  remarkPlugins?: Options["remarkPlugins"];
  /** Element renderers that replace the defaults below. */
  components?: Components;
}) {
  const { context } = props;
  const keys = new Set(
    context.projects.map((p) => (p.state.global.key ?? "").toUpperCase()),
  );
  const isKey = (token: string) => {
    if (!keys.has(token.slice(0, token.lastIndexOf("-")))) return false;
    return findTicket(token, context.tickets, context.projects) !== undefined;
  };
  const components: Components = {
    a: ({ href, children }) => {
      if (href?.startsWith("ticket:"))
        return <TicketChip refText={href.slice(7)} context={context} />;
      if (href?.startsWith("mention:"))
        return (
          <MentionChip target={href.slice(8)} context={context}>
            {children}
          </MentionChip>
        );
      if (href?.startsWith("attachment:"))
        return (
          <AttachmentLink href={href} context={context}>
            {children}
          </AttachmentLink>
        );
      // The URL transform empties a disallowed scheme; such a link stays text.
      if (!href) return <span>{children}</span>;
      return (
        <a href={href} target="_blank" rel="noreferrer noopener">
          {children}
        </a>
      );
    },
    img: ({ src, alt }) =>
      typeof src === "string" && src.startsWith("attachment:") ? (
        <AttachmentImage
          src={src}
          alt={alt ?? ""}
          context={context}
          compact={props.compact}
        />
      ) : typeof src === "string" && /^https?:/i.test(src) ? (
        <RemoteImage src={src} alt={alt ?? ""} compact={props.compact} />
      ) : null,
  };
  return (
    <div className={cn("tl-md", props.className)}>
      <ReactMarkdown
        remarkPlugins={[
          remarkGfm,
          remarkTickets(isKey),
          ...(props.remarkPlugins ?? []),
        ]}
        urlTransform={(url) =>
          SCHEMES.test(url) || !/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : ""
        }
        components={{ ...components, ...props.components }}
      >
        {props.text}
      </ReactMarkdown>
    </div>
  );
}

/** A ticket reference chip: status icon and key, the title on hover; opens the panel. */
export function TicketChip(props: {
  refText: string;
  context: MarkdownContext;
}) {
  const ticket = findTicket(
    props.refText,
    props.context.tickets,
    props.context.projects,
  );
  if (!ticket) return <>{props.refText}</>;
  const project = props.context.projects.find(
    (p) => p.header.id === ticket.state.global.projectId,
  );
  const status = project
    ? shownStatus(project.state.global, ticket.state.global.statusId)
    : undefined;
  const key = props.context.keyOf(ticket);
  return (
    <AppLink
      data-ticket-chip={key}
      href={withTicket(`/${props.context.slug}`, key)}
      title={`${ticket.state.global.title}${status ? ` · ${status.name}` : ""}`}
      className="inline-flex items-center gap-1 rounded-sm bg-muted px-1 align-baseline text-xs no-underline"
    >
      {status && <StatusIcon category={status.category} color={status.color} />}
      {key}
    </AppLink>
  );
}

function AttachmentImage(props: {
  src: string;
  alt: string;
  context: MarkdownContext;
  compact?: boolean;
}) {
  const held = props.context.attachments.find((a) => a.ref === props.src);
  const [viewing, setViewing] = useState<number | null>(null);
  const { url, loading } = useAttachmentPreview({
    documentId: props.context.ticketId,
    ref: held ? (props.src as `attachment://v${number}:${string}`) : null,
  });
  if (!held) return <Missing text={t("ticket.attachment.removed")} />;
  if (url) {
    const images = props.context.attachments.filter(isImage);
    const view = () => setViewing(images.indexOf(held));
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
            aria-label={t("ticket.attachment.view", { name: held.name })}
            onClick={view}
            className="absolute end-1 top-1 flex size-6 items-center justify-center rounded-md bg-background/80 text-foreground opacity-0 shadow-sm outline-none group-hover/image:opacity-100 focus-visible:opacity-100 focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <Maximize2 aria-hidden className="size-3.5" />
          </button>
        </span>
        <AttachmentViewer
          documentId={props.context.ticketId}
          images={images}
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
          ? t("ticket.attachment.loading")
          : t("ticket.attachment.unavailable")
      }
    />
  );
}

/**
 * A remote image waits behind a placeholder until the reader clicks it, so
 * opening a ticket never tells another host who read it (14 §8).
 */
function RemoteImage(props: { src: string; alt: string; compact?: boolean }) {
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
      {t("ticket.image.remote", { host: new URL(props.src).host })}
    </button>
  );
}

function AttachmentLink(props: {
  href: string;
  context: MarkdownContext;
  children: ReactNode;
}) {
  const held = props.context.attachments.find((a) => a.ref === props.href);
  if (!held) return <Missing text={t("ticket.attachment.removed")} />;
  return (
    <span className="inline-flex items-center gap-1">
      <FileText aria-hidden className="size-3.5" />
      {props.children}
    </span>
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
  const name = member ? member.displayName || member.handle : undefined;
  return (
    <span
      data-slot="mention"
      className="rounded bg-primary/10 px-1 font-medium text-primary"
    >
      {name ? `@${name}` : props.children}
    </span>
  );
}
