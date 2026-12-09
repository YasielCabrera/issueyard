import {
  getAttachmentClient,
  useAttachmentPreview,
  useAttachments,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import { Ticket } from "document-models/ticket";
import { Copy, FileText, LoaderCircle, RotateCw, Trash2 } from "lucide-react";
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
import { useAccount } from "../../lib/account.js";
import { at, newId } from "../../lib/dispatch.js";
import { localSwitchboardOrigin } from "../../lib/first-run.js";
import {
  replicaOwnerUrl,
  useOwnerReachable,
} from "../../lib/owner-reachable.js";
import { assertWritable } from "../../lib/reactor.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import type { TicketAction, TicketState } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  AttachmentViewer,
  DownloadButton,
  isImage,
} from "./attachment-viewer.js";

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

const reactorService = (available: boolean): AttachmentService => ({
  available,
  async prepare(file, documentId) {
    const client = getAttachmentClient();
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
  const available = useAttachments() !== undefined && ownerReachable;
  return provided ?? reactorService(available);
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

/** Markdown for an attachment: an image, or a link (05 "Attachments"). */
export const attachmentMarkdown = (
  name: string,
  ref: string,
  mimeType: string,
) =>
  mimeType.startsWith("image/") ? `![${name}](${ref})` : `[${name}](${ref})`;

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
    dispatch: (action: TicketAction) => Promise<void>;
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
            ? "ticket.attachment.empty"
            : "ticket.attachment.tooLarge",
          { name: file.name },
        ),
      );
      continue;
    }
    const id = newId();
    await options.dispatch(
      Ticket.actions.addAttachment({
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

type Attachment = TicketState["attachments"][number];

/** The Attachments section: thumbnails for images, icon, name and size for files. */
export function AttachmentsSection(props: {
  documentId: string;
  attachments: Attachment[];
  editable: boolean;
  /** The plan ref that uses a file; such a file can't be removed (07 "Attachments"). */
  usedBy?: (attachment: Attachment) => string | undefined;
  onRemove: (attachment: Attachment) => void;
}) {
  const uploads = usePending();
  const [removing, setRemoving] = useState<Attachment>();
  const [viewing, setViewing] = useState<number | null>(null);
  if (props.attachments.length === 0) return null;
  const images = props.attachments.filter(isImage);
  return (
    <section
      className="flex flex-col gap-2"
      aria-label={t("ticket.section.attachments")}
    >
      <h2 className="text-sm font-medium">
        {t("ticket.section.attachments")}{" "}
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
              className="flex w-48 flex-col gap-1 rounded-md bg-muted p-2"
            >
              {isImage(attachment) ? (
                <button
                  type="button"
                  className="cursor-zoom-in rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  aria-label={t("ticket.attachment.view", {
                    name: attachment.name,
                  })}
                  onClick={() => setViewing(images.indexOf(attachment))}
                >
                  <Thumbnail
                    documentId={props.documentId}
                    attachment={attachment}
                  />
                </button>
              ) : (
                <FileText
                  aria-hidden
                  className="size-8 text-muted-foreground"
                />
              )}
              <span className="truncate text-xs" title={attachment.name}>
                {attachment.name}
              </span>
              <span className="text-[11px] text-muted-foreground">
                {upload?.stage === "uploading"
                  ? t("ticket.attachment.uploading", {
                      percent: Math.round(upload.percent),
                    })
                  : upload?.stage === "failed"
                    ? t("ticket.attachment.failed")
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
              <div className="flex gap-1">
                {upload?.stage === "failed" && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-6"
                    aria-label={t("ticket.attachment.retry")}
                    onClick={upload.retry}
                  >
                    <RotateCw aria-hidden />
                  </Button>
                )}
                {upload?.stage === "uploading" && (
                  <LoaderCircle
                    aria-hidden
                    className="size-4 animate-spin text-muted-foreground"
                  />
                )}
                <DownloadButton
                  documentId={props.documentId}
                  attachment={attachment}
                />
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-6"
                  aria-label={t("ticket.attachment.copyMarkdown", {
                    name: attachment.name,
                  })}
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(
                        attachmentMarkdown(
                          attachment.name,
                          attachment.ref,
                          attachment.mimeType,
                        ),
                      )
                      .then(() => toast(t("ticket.copied")))
                  }
                >
                  <Copy aria-hidden />
                </Button>
                {props.editable && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-6"
                    aria-label={t("ticket.attachment.remove", {
                      name: attachment.name,
                    })}
                    onClick={() =>
                      usedBy
                        ? toast.error(
                            t("plan.attachment.usedBy", { ref: usedBy }),
                          )
                        : setRemoving(attachment)
                    }
                  >
                    <Trash2 aria-hidden />
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <AttachmentViewer
        documentId={props.documentId}
        images={images}
        index={viewing}
        onIndex={setViewing}
      />
      <Dialog
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(undefined)}
      >
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{t("ticket.attachment.removeTitle")}</DialogTitle>
            <DialogDescription>
              {t("ticket.attachment.removeBody", {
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
              {t("ticket.attachment.removeConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function Thumbnail(props: { documentId: string; attachment: Attachment }) {
  const { url } = useAttachmentPreview({
    documentId: props.documentId,
    ref: props.attachment.ref,
  });
  if (!url)
    return (
      <div className="flex h-20 items-center justify-center text-[11px] text-muted-foreground">
        {t("ticket.attachment.loading")}
      </div>
    );
  return (
    <img
      src={url}
      alt={props.attachment.name}
      className="h-20 w-full rounded-sm object-cover"
    />
  );
}
