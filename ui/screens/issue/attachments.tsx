import {
  useAttachmentPreview,
  useAttachments,
} from "../../lib/workspace-attachments.js";
import { useDefaultDrivesUrl } from "@powerhousedao/reactor-browser";
import { Issue } from "document-models/issue";
import {
  Copy,
  Download,
  Ellipsis,
  FileCode,
  FileText,
  LoaderCircle,
  RotateCw,
  TextCursorInput,
  Trash2,
} from "lucide-react";
import {
  createContext,
  useContext,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import { useAccount } from "../../lib/account.js";
import { ATTACHMENT_DRAG } from "../../lib/attachment-drag.js";
import { at, newId } from "../../lib/dispatch.js";
import { localSwitchboardOrigin } from "../../lib/first-run.js";
import {
  replicaOwnerUrl,
  useOwnerReachable,
} from "../../lib/owner-reachable.js";
import { assertWritable } from "../../lib/reactor.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import type { IssueAction, IssueState } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  AttachmentViewer,
  isImage,
  isPreviewable,
} from "./attachment-viewer.js";
import { HtmlThumbnail } from "./html-frame.js";
import { isHtml } from "./html-preview.js";
import type { MarkdownContext } from "./markdown.js";
import { TextThumbnail } from "./text-view.js";

export const IMAGE_MAX = 10 * 1024 * 1024;
export const FILE_MAX = 50 * 1024 * 1024;

type Ref = `attachment://v${number}:${string}`;
export type Prepared = {
  ref: Ref;
  sizeBytes: number;
  mimeType: string;
  name: string;
  upload: (onProgress: (percent: number) => void) => Promise<void>;
};

/** Hashing and uploading (docs, "Upload and show attachments"); tests use a fake. */
export interface AttachmentService {
  available: boolean;
  /** Hashes the file; no bytes leave the device. */
  prepare(file: File, documentId: string): Promise<Prepared>;
}

const reactorService = (
  available: boolean,
  client: ReturnType<typeof useAttachments>,
): AttachmentService => ({
  available,
  async prepare(file, documentId) {
    if (!client) throw new Error("AttachmentClient not available");
    const typed = file.type
      ? file
      : new File([file], file.name, { type: "application/octet-stream" });
    const prepared = await client.preprocess(typed, { documentId });
    return {
      ref: prepared.ref,
      sizeBytes: prepared.sizeBytes,
      mimeType: prepared.options.mimeType,
      name: file.name,
      upload: async (onProgress) => {
        assertWritable();
        await client.upload(
          { preprocessed: prepared },
          {
            onProgress: (p) =>
              onProgress(
                p.total
                  ? (100 * p.loaded) / p.total
                  : p.stage === "done"
                    ? 100
                    : 0,
              ),
          },
        );
      },
    };
  },
});

const ServiceContext = createContext<AttachmentService | null>(null);
export function AttachmentServiceProvider(props: {
  service: AttachmentService;
  children: ReactNode;
}) {
  return (
    <ServiceContext.Provider value={props.service}>
      {props.children}
    </ServiceContext.Provider>
  );
}
/**
 * Attaching needs the attachment client, and on a replicated workspace the
 * owner, which stores the bytes.
 */
export function useAttachmentService(): AttachmentService {
  const provided = useContext(ServiceContext);
  const account = useAccount();
  const driveId = useOptionalWorkspace()?.driveId;
  const local = localSwitchboardOrigin(useDefaultDrivesUrl());
  const owner =
    account.status === "ready" && driveId
      ? replicaOwnerUrl(account.memberships, driveId, local)
      : undefined;
  const ownerReachable = useOwnerReachable(owner);
  const client = useAttachments();
  const available = client !== undefined && ownerReachable;
  return provided ?? reactorService(available, client);
}

type Pending = {
  stage: "uploading" | "failed";
  percent: number;
  retry: () => void;
};
let pending = new Map<string, Pending>();
const listeners = new Set<() => void>();
const setPending = (id: string, value: Pending | undefined) => {
  pending = new Map(pending);
  if (value) pending.set(id, value);
  else pending.delete(id);
  for (const l of listeners) l();
};
const usePending = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => pending,
  );

/**
 * Markdown for an attachment (05 "Attachments"): the embed form for an image
 * or an HTML page, a link for anything else.
 */
export const attachmentMarkdown = (
  name: string,
  ref: string,
  mimeType: string,
) =>
  mimeType.startsWith("image/") || isHtml({ name, mimeType })
    ? `![${name}](${ref})`
    : `[${name}](${ref})`;

/** The file's size check before any operation (05: limits are enforced twice). */
export function sizeProblem(sizeBytes: number, mimeType: string) {
  if (sizeBytes === 0) return "ATTACHMENT_EMPTY";
  if (sizeBytes > (mimeType.startsWith("image/") ? IMAGE_MAX : FILE_MAX))
    return "ATTACHMENT_TOO_LARGE";
  return null;
}

/**
 * Attaches files in the documented order: hash, then ADD_ATTACHMENT, then
 * the upload, because bytes no operation references are served to no one.
 * Returns the Markdown of each attached file.
 */
export async function attachFiles(
  files: File[],
  options: {
    documentId: string;
    service: AttachmentService;
    dispatch: (action: IssueAction) => Promise<void>;
  },
): Promise<string[]> {
  const snippets: string[] = [];
  for (const file of files) {
    const prepared = await options.service.prepare(file, options.documentId);
    const problem = sizeProblem(prepared.sizeBytes, prepared.mimeType);
    if (problem) {
      toast.error(
        t(
          problem === "ATTACHMENT_EMPTY"
            ? "issue.attachment.empty"
            : "issue.attachment.tooLarge",
          { name: file.name },
        ),
      );
      continue;
    }
    const id = newId();
    await options.dispatch(
      Issue.actions.addAttachment({
        id,
        ref: prepared.ref,
        name: prepared.name,
        mimeType: prepared.mimeType,
        sizeBytes: prepared.sizeBytes,
        at: at(),
      }),
    );
    snippets.push(
      attachmentMarkdown(prepared.name, prepared.ref, prepared.mimeType),
    );
    const run = () => {
      setPending(id, { stage: "uploading", percent: 0, retry: run });
      prepared
        .upload((percent) =>
          setPending(id, { stage: "uploading", percent, retry: run }),
        )
        .then(
          () => setPending(id, undefined),
          () => setPending(id, { stage: "failed", percent: 0, retry: run }),
        );
    };
    run();
  }
  return snippets;
}

const sizeText = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

type Attachment = IssueState["attachments"][number];

/**
 * The Attachments section: thumbnails for images, pages and text, an icon
 * for other files, and each one's name and size. A card drags into a description, comment or plan as its
 * Markdown, and its "⋯" menu names every action.
 */
export function AttachmentsSection(props: {
  context: MarkdownContext;
  attachments: Attachment[];
  editable: boolean;
  /** The plan ref that uses a file; such a file can't be removed (07 "Attachments"). */
  usedBy?: (attachment: Attachment) => string | undefined;
  onRemove: (attachment: Attachment) => void;
  /** Adds the Markdown at the end of the description; false when it doesn't fit. */
  onAddToDescription?: (markdown: string) => boolean;
}) {
  const documentId = props.context.issueId;
  const uploads = usePending();
  const [removing, setRemoving] = useState<Attachment>();
  const [viewing, setViewing] = useState<number | null>(null);
  if (props.attachments.length === 0) return null;
  const previewable = props.attachments.filter(isPreviewable);
  return (
    <section
      className="flex flex-col gap-2"
      aria-label={t("issue.section.attachments")}
    >
      <h2 className="text-sm font-medium">
        {t("issue.section.attachments")}{" "}
        <span className="text-xs text-muted-foreground">
          {props.attachments.length}
        </span>
      </h2>
      <ul className="flex flex-wrap gap-2">
        {props.attachments.map((attachment) => {
          const upload = uploads.get(attachment.id);
          const usedBy = props.usedBy?.(attachment);
          return (
            <li
              key={attachment.id}
              data-attachment={attachment.name}
              draggable
              title={t("issue.attachment.dragHint")}
              onDragStart={(event) => {
                const markdown = attachmentMarkdown(
                  attachment.name,
                  attachment.ref,
                  attachment.mimeType,
                );
                event.dataTransfer.clearData();
                event.dataTransfer.setData(ATTACHMENT_DRAG, markdown);
                event.dataTransfer.setData("text/plain", markdown);
                event.dataTransfer.effectAllowed = "copy";
              }}
              className="flex w-48 cursor-grab flex-col gap-1 rounded-md bg-muted p-2 active:cursor-grabbing"
            >
              {isPreviewable(attachment) ? (
                <button
                  type="button"
                  className="relative cursor-zoom-in rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  aria-label={t("issue.attachment.view", {
                    name: attachment.name,
                  })}
                  onClick={() => setViewing(previewable.indexOf(attachment))}
                >
                  {isImage(attachment) ? (
                    <Thumbnail
                      documentId={documentId}
                      attachment={attachment}
                    />
                  ) : isHtml(attachment) ? (
                    <>
                      <HtmlThumbnail
                        documentId={documentId}
                        attachment={attachment}
                        className="h-[110px] w-full"
                      />
                      <span className="absolute start-1.5 bottom-1.5 inline-flex h-[18px] items-center gap-1 rounded-full bg-background/90 px-1.5 text-[11px] font-medium text-foreground backdrop-blur-sm">
                        <FileCode aria-hidden className="size-3" />
                        {t("issue.attachment.html")}
                      </span>
                    </>
                  ) : (
                    <TextThumbnail
                      documentId={documentId}
                      attachment={attachment}
                      className="h-[110px] w-full"
                    />
                  )}
                </button>
              ) : (
                <FileText
                  aria-hidden
                  className="size-8 text-muted-foreground"
                />
              )}
              <div className="flex items-center gap-1">
                <span
                  className="min-w-0 flex-1 truncate text-xs"
                  title={attachment.name}
                >
                  {attachment.name}
                </span>
                <AttachmentMenu
                  documentId={documentId}
                  attachment={attachment}
                  editable={props.editable}
                  onAddToDescription={props.onAddToDescription}
                  onRemove={() =>
                    usedBy
                      ? toast.error(
                          t("plan.attachment.usedBy", { ref: usedBy }),
                        )
                      : setRemoving(attachment)
                  }
                />
              </div>
              <span className="text-[11px] text-muted-foreground">
                {upload?.stage === "uploading"
                  ? t("issue.attachment.uploading", {
                      percent: Math.round(upload.percent),
                    })
                  : upload?.stage === "failed"
                    ? t("issue.attachment.failed")
                    : sizeText(attachment.sizeBytes)}
              </span>
              {usedBy && (
                <span
                  data-used-by={usedBy}
                  className="truncate text-[11px] text-muted-foreground"
                >
                  {t("plan.attachment.usedBy", { ref: usedBy })}
                </span>
              )}
              {upload && (
                <div className="flex gap-1">
                  {upload.stage === "failed" && (
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-6"
                      aria-label={t("issue.attachment.retry")}
                      onClick={upload.retry}
                    >
                      <RotateCw aria-hidden />
                    </Button>
                  )}
                  {upload.stage === "uploading" && (
                    <LoaderCircle
                      aria-hidden
                      className="size-4 animate-spin text-muted-foreground"
                    />
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <AttachmentViewer
        context={props.context}
        items={previewable}
        index={viewing}
        onIndex={setViewing}
      />
      <Dialog
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(undefined)}
      >
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{t("issue.attachment.removeTitle")}</DialogTitle>
            <DialogDescription>
              {t("issue.attachment.removeBody", {
                name: removing?.name ?? "",
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRemoving(undefined)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (removing) props.onRemove(removing);
                setRemoving(undefined);
              }}
            >
              {t("issue.attachment.removeConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** A card's "⋯" menu: add to the description, copy as Markdown, download, remove. */
function AttachmentMenu(props: {
  documentId: string;
  attachment: Attachment;
  editable: boolean;
  onAddToDescription?: (markdown: string) => boolean;
  onRemove: () => void;
}) {
  const client = useAttachments();
  const { attachment, onAddToDescription } = props;
  const markdown = attachmentMarkdown(
    attachment.name,
    attachment.ref,
    attachment.mimeType,
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          className="size-6 shrink-0"
          aria-label={t("issue.attachment.actions", { name: attachment.name })}
        >
          <Ellipsis aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {onAddToDescription && (
          <DropdownMenuItem
            onSelect={() =>
              onAddToDescription(markdown)
                ? toast(t("issue.attachment.added"))
                : toast.error(t("issue.attachment.addFailed"))
            }
          >
            <TextCursorInput aria-hidden />
            {t("issue.attachment.addToDescription")}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onSelect={() =>
            void navigator.clipboard
              .writeText(markdown)
              .then(() => toast(t("issue.copied")))
          }
        >
          <Copy aria-hidden />
          {t("issue.attachment.copyMarkdown")}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!client}
          onSelect={() =>
            void client?.saveAttachment(
              {
                documentId: props.documentId,
                ref: attachment.ref,
              },
              { fileName: attachment.name, mimeType: attachment.mimeType },
            )
          }
        >
          <Download aria-hidden />
          {t("issue.attachment.downloadItem")}
        </DropdownMenuItem>
        {props.editable && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={props.onRemove}>
              <Trash2 aria-hidden />
              {t("issue.attachment.removeItem")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Thumbnail(props: { documentId: string; attachment: Attachment }) {
  const { url } = useAttachmentPreview({
    documentId: props.documentId,
    ref: props.attachment.ref,
  });
  if (!url)
    return (
      <div className="flex h-[110px] items-center justify-center text-[11px] text-muted-foreground">
        {t("issue.attachment.loading")}
      </div>
    );
  return (
    <img
      src={url}
      alt={props.attachment.name}
      draggable={false}
      className="h-[110px] w-full rounded-sm object-cover"
    />
  );
}
