import {
  useAttachmentPreview,
  useAttachments,
} from "../../lib/workspace-attachments.js";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileCode,
  FileText,
  Image,
} from "lucide-react";
import type { KeyboardEvent } from "react";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";
import { useAttachmentText } from "./attachment-text.js";
import { HtmlFrame, OpenWindowButton } from "./html-frame.js";
import { HTML_PREVIEW_MAX, isHtml, isPreviewableHtml } from "./html-preview.js";
import type { MarkdownContext } from "./markdown.js";
import { isPreviewableText } from "./text-preview.js";
import { TextView } from "./text-view.js";

export type AttachmentRef = `attachment://v${number}:${string}`;

/** What the viewer and thumbnails need of an attachment. */
export type ShownAttachment = {
  ref: string;
  name: string;
  mimeType: string;
  sizeBytes?: number;
};

export const isImage = (attachment: { mimeType: string }) =>
  attachment.mimeType.startsWith("image/");

/** What the viewer shows: images, and HTML pages and text under their preview caps. */
export const isPreviewable = (attachment: ShownAttachment) =>
  isImage(attachment) ||
  isPreviewableHtml(attachment) ||
  isPreviewableText(attachment);

/** A small preview: the image itself, or a file icon. */
export function AttachmentThumb(props: {
  documentId: string;
  attachment: ShownAttachment;
  className?: string;
}) {
  const image = isImage(props.attachment);
  const { url } = useAttachmentPreview({
    documentId: props.documentId,
    ref: image ? (props.attachment.ref as AttachmentRef) : null,
  });
  if (image && url)
    return (
      <img
        src={url}
        alt={props.attachment.name}
        className={cn("rounded-sm object-cover", props.className)}
      />
    );
  return (
    <span
      aria-hidden
      className={cn(
        "flex items-center justify-center rounded-sm bg-muted text-muted-foreground",
        props.className,
      )}
    >
      {image ? (
        <Image className="size-3.5" />
      ) : isHtml(props.attachment) ? (
        <FileCode className="size-3.5" />
      ) : (
        <FileText className="size-3.5" />
      )}
    </span>
  );
}

/**
 * The attachment viewer (05 "Attachments": click opens images, HTML pages
 * and text in a viewer). `items` are the issue's previewable attachments in
 * order; the arrows and the arrow keys step through them. The keys reach the
 * dialog only while focus is outside a page's frame.
 */
export function AttachmentViewer(props: {
  context: MarkdownContext;
  items: ShownAttachment[];
  index: number | null;
  onIndex: (index: number | null) => void;
}) {
  const { context, items, index, onIndex } = props;
  const documentId = context.issueId;
  const shown = index === null ? undefined : items[index];
  const step = (by: number) =>
    index !== null && onIndex((index + by + items.length) % items.length);
  const keys = (event: KeyboardEvent) => {
    // React sends up the keys of a viewer that a Markdown file opened on top.
    if (!event.currentTarget.contains(event.target as Node)) return;
    if (items.length < 2) return;
    if (event.key === "ArrowLeft") step(-1);
    if (event.key === "ArrowRight") step(1);
  };
  return (
    <Dialog
      open={shown !== undefined}
      onOpenChange={(open) => !open && onIndex(null)}
    >
      <DialogContent
        className="flex max-h-[calc(100vh-2rem)] flex-col gap-3 sm:max-w-[min(1100px,calc(100vw-4rem))]"
        onKeyDown={keys}
      >
        {shown && (
          <>
            <div className="flex items-center gap-2 pe-8">
              <DialogTitle className="truncate text-sm font-medium">
                {shown.name}
              </DialogTitle>
              <DialogDescription className="shrink-0 text-xs tabular-nums">
                {items.length > 1
                  ? t("issue.attachment.position", {
                      index: (index ?? 0) + 1,
                      count: items.length,
                    })
                  : ""}
              </DialogDescription>
              <span className="flex-1" />
              {isHtml(shown) && (
                <OpenWindowButton documentId={documentId} attachment={shown} />
              )}
              <DownloadButton documentId={documentId} attachment={shown} />
            </div>
            <div className="relative flex min-h-0 flex-1 items-center justify-center">
              {isImage(shown) ? (
                <FullImage documentId={documentId} attachment={shown} />
              ) : isHtml(shown) ? (
                <FullPage
                  key={shown.ref}
                  documentId={documentId}
                  attachment={shown}
                />
              ) : (
                <TextView
                  key={shown.ref}
                  attachment={shown}
                  context={context}
                  className={cn(
                    "h-[calc(100vh-8rem)] w-full",
                    // Clear of the arrows, which would cover its text.
                    items.length > 1 && "sm:mx-12",
                  )}
                />
              )}
              {items.length > 1 && (
                <>
                  <Button
                    size="icon"
                    variant="secondary"
                    className="absolute start-2 top-1/2 -translate-y-1/2 opacity-80 hover:opacity-100"
                    aria-label={t("issue.attachment.previous")}
                    onClick={() => step(-1)}
                  >
                    <ChevronLeft aria-hidden />
                  </Button>
                  <Button
                    size="icon"
                    variant="secondary"
                    className="absolute end-2 top-1/2 -translate-y-1/2 opacity-80 hover:opacity-100"
                    aria-label={t("issue.attachment.next")}
                    onClick={() => step(1)}
                  >
                    <ChevronRight aria-hidden />
                  </Button>
                </>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function FullImage(props: { documentId: string; attachment: ShownAttachment }) {
  const { url, loading } = useAttachmentPreview({
    documentId: props.documentId,
    ref: props.attachment.ref as AttachmentRef,
  });
  if (!url)
    return (
      <p className="py-16 text-sm text-muted-foreground">
        {loading
          ? t("issue.attachment.loading")
          : t("issue.attachment.unavailable")}
      </p>
    );
  return (
    <img
      src={url}
      alt={props.attachment.name}
      className="max-h-[calc(100vh-8rem)] max-w-full rounded-sm object-contain"
    />
  );
}

function FullPage(props: { documentId: string; attachment: ShownAttachment }) {
  const { text, status } = useAttachmentText(
    props.documentId,
    props.attachment.ref,
    HTML_PREVIEW_MAX,
  );
  if (text === undefined)
    return (
      <p className="py-16 text-sm text-muted-foreground">
        {status === "unavailable"
          ? t("issue.attachment.unavailable")
          : t("issue.attachment.loading")}
      </p>
    );
  return (
    <HtmlFrame
      html={text}
      name={props.attachment.name}
      className="h-[calc(100vh-8rem)] w-full rounded-sm border"
    />
  );
}

export function DownloadButton(props: {
  documentId: string;
  attachment: ShownAttachment;
}) {
  const client = useAttachments();
  return (
    <Button
      size="icon"
      variant="ghost"
      className="size-6"
      disabled={!client}
      aria-label={t("issue.attachment.download", {
        name: props.attachment.name,
      })}
      onClick={() =>
        void client?.saveAttachment(
          {
            documentId: props.documentId,
            ref: props.attachment.ref as AttachmentRef,
          },
          {
            fileName: props.attachment.name,
            mimeType: props.attachment.mimeType,
          },
        )
      }
    >
      <Download aria-hidden />
    </Button>
  );
}
