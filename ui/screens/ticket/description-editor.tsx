import { Ticket } from "document-models/ticket";
import { Eye, FileText, PencilLine, TriangleAlert } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import { toast } from "sonner";
import { Button } from "../../components/ui/button.js";
import { systemClock, type Clock } from "../../lib/clock.js";
import { at, dispatchAsync, newId, type Dispatch } from "../../lib/dispatch.js";
import { errorCodeOf } from "../../lib/errors.js";
import type { TicketAction, TicketDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  AttachmentThumb,
  AttachmentViewer,
  isImage,
  type ShownAttachment,
} from "./attachment-viewer.js";
import { journal } from "./journal.js";
import { useTicketFocus } from "./focus.js";
import { Markdown, type MarkdownContext } from "./markdown.js";
import {
  attachmentCandidates,
  MentionTextarea,
  useMentionCandidates,
} from "./mention-picker.js";

export const AUTOSAVE_MS = 800;
export const DESCRIPTION_MAX = 100_000;
const COUNTER_FROM = 90_000;

export type SaveNote = "saved" | "saving" | "unsaved";

/**
 * The description (05 "Description editor", "Autosave and conflicts").
 * Edits save 800 ms after the last change and on blur, panel close, route
 * change and when the window is hidden; one SET_DESCRIPTION at a time, each
 * based on the revision id the text started from. A remote change replaces
 * clean text in place; over unsaved text it pauses autosave and asks.
 */
export function DescriptionEditor(props: {
  ticket: TicketDocument;
  dispatch: Dispatch<TicketAction>;
  editable: boolean;
  context: MarkdownContext;
  clock?: Clock;
  onNote?: (note: SaveNote) => void;
  /** Turns files into Markdown to insert; empty when they were only attached. */
  onFiles?: (files: File[]) => Promise<string[]>;
}) {
  const clock = props.clock ?? systemClock;
  const remote = props.ticket.state.global;
  const candidates = [
    ...useMentionCandidates(remote.projectId),
    ...attachmentCandidates(props.context.ticketId, props.context.attachments),
  ];
  const focused = useTicketFocus()?.description === true;
  const [text, setText] = useState(remote.description);
  const [preview, setPreview] = useState(false);
  const [conflict, setConflictState] = useState(false);
  const initial = {
    base: remote.descriptionRevisionId,
    saved: remote.description,
    own: [] as string[],
  };
  const [track, setTrackState] = useState(initial);
  const tracked = useRef(initial);
  const setTrack = (patch: Partial<typeof initial>) => {
    tracked.current = { ...tracked.current, ...patch };
    setTrackState(tracked.current);
  };
  const saving = useRef<Promise<void> | null>(null);
  const timer = useRef<(() => void) | null>(null);
  const latest = useRef(text);
  const conflictRef = useRef(false);
  const setConflict = (value: boolean) => {
    conflictRef.current = value;
    setConflictState(value);
  };
  useEffect(() => {
    latest.current = text;
  }, [text]);
  useEffect(() => {
    tracked.current = track;
  }, [track]);
  useEffect(() => {
    conflictRef.current = conflict;
  }, [conflict]);
  const [note, setNote] = useState<SaveNote>("saved");
  const onNote = props.onNote;
  const report = useCallback(
    (next: SaveNote) => {
      setNote(next);
      onNote?.(next);
    },
    [onNote],
  );
  const ticketId = props.ticket.header.id;
  const dispatch = props.dispatch;
  // An edit of this user's that a merge refused after sync (05: "when its
  // author has the ticket open, it shows as the same banner, with Keep mine
  // using the text from the failed operation").
  const stale = useSyncExternalStore(
    (listener) => journal.subscribe(listener),
    () => journal.staleDescription(ticketId),
  );
  const offered =
    stale && stale.input.description !== remote.description ? stale : null;

  const save = useCallback(
    async function saveNow(): Promise<void> {
      timer.current?.();
      timer.current = null;
      if (conflictRef.current) return;
      if (saving.current) {
        await saving.current;
        return saveNow();
      }
      const body = latest.current;
      if (body === tracked.current.saved) return;
      const revisionId = newId();
      const action = Ticket.actions.setDescription({
        description: body,
        expectedRevisionId: tracked.current.base,
        revisionId,
        at: at(clock),
      });
      tracked.current = {
        ...tracked.current,
        own: [...tracked.current.own, revisionId],
      };
      setTrackState(tracked.current);
      journal.record(ticketId, [action]);
      report("saving");
      const run = dispatchAsync(dispatch, action).then(
        () => {
          tracked.current = {
            ...tracked.current,
            base: revisionId,
            saved: body,
          };
          setTrackState(tracked.current);
          report(latest.current === body ? "saved" : "unsaved");
        },
        (error: unknown) => {
          const code = errorCodeOf(error as Error);
          journal.fail(action.id, code);
          if (code === "STALE_REVISION") {
            conflictRef.current = true;
            setConflictState(true);
          }
          report("unsaved");
        },
      );
      saving.current = run;
      await run;
      saving.current = null;
    },
    [clock, dispatch, report, ticketId],
  );

  // A remote change: replace clean text, or raise the banner over unsaved text.
  const remoteRevision = remote.descriptionRevisionId;
  const remoteText = remote.description;
  const [seenRevision, setSeenRevision] = useState(remoteRevision);
  if (remoteRevision !== seenRevision) {
    setSeenRevision(remoteRevision);
    if (!track.own.includes(remoteRevision)) {
      if (text === track.saved) {
        setText(remoteText);
        setTrackState({ ...track, saved: remoteText, base: remoteRevision });
      } else if (remoteRevision !== track.base) {
        setConflictState(true);
      }
    }
  }

  const schedule = (next: string) => {
    setText(next);
    latest.current = next;
    report(next === tracked.current.saved ? "saved" : "unsaved");
    timer.current?.();
    timer.current = clock.after(AUTOSAVE_MS, () => void save());
  };

  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") void save();
    };
    const leave = (event: BeforeUnloadEvent) => {
      if (latest.current !== tracked.current.saved) event.preventDefault();
    };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("beforeunload", leave);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("beforeunload", leave);
      void save();
    };
  }, [save]);

  const settle = () => {
    if (stale) journal.dismiss(stale.actionId);
  };
  const reload = () => {
    const mine = offered ? String(offered.input.description) : latest.current;
    settle();
    setText(remoteText);
    latest.current = remoteText;
    setTrack({ saved: remoteText, base: remoteRevision });
    setConflict(false);
    report("saved");
    toast(t("ticket.description.discarded"), {
      duration: 30_000,
      action: {
        label: t("ticket.description.copyMine"),
        onClick: () => void navigator.clipboard.writeText(mine),
      },
    });
  };
  const keepMine = () => {
    if (offered) {
      const mine = String(offered.input.description);
      setText(mine);
      latest.current = mine;
    }
    settle();
    setTrack({ base: remoteRevision });
    setConflict(false);
    void save();
  };

  const insert = async (files: File[], target: HTMLTextAreaElement | null) => {
    if (!props.onFiles || files.length === 0) return;
    const snippets = await props.onFiles(files);
    if (snippets.length === 0) return;
    const position = target?.selectionStart ?? latest.current.length;
    const current = latest.current;
    schedule(
      `${current.slice(0, position)}${snippets.join("\n")}${current.slice(position)}`,
    );
  };

  if (!props.editable) {
    return remote.description ? (
      <Markdown text={remote.description} context={props.context} />
    ) : (
      <p className="text-sm text-muted-foreground">
        {t("ticket.description.empty")}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2" data-note={note}>
      {(conflict || offered) && (
        <div
          role="alert"
          className="flex h-9 items-center gap-2 rounded-md bg-muted px-4 text-xs"
        >
          <TriangleAlert aria-hidden className="size-3.5 text-warning" />
          <span className="flex-1">{t("ticket.description.conflict")}</span>
          <Button size="sm" variant="ghost" onClick={reload}>
            {t("ticket.description.reload")}
          </Button>
          <Button size="sm" variant="ghost" onClick={keepMine}>
            {t("ticket.description.keepMine")}
          </Button>
        </div>
      )}
      <div
        className={`relative ${focused ? "rounded-md ring-2 ring-primary/40" : ""}`}
        data-focused={focused || undefined}
      >
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="absolute end-0 top-0 z-10 size-7"
          aria-label={
            preview
              ? t("ticket.description.write")
              : t("ticket.description.preview")
          }
          aria-pressed={preview}
          onClick={() => setPreview((p) => !p)}
        >
          {preview ? <PencilLine aria-hidden /> : <Eye aria-hidden />}
        </Button>
        {preview ? (
          <Markdown
            text={text}
            context={props.context}
            className="min-h-16 pe-8"
          />
        ) : (
          <MentionTextarea
            aria-label={t("ticket.description.label")}
            placeholder={t(
              props.context.attachments.length > 0
                ? "ticket.description.placeholderAttachments"
                : "ticket.description.placeholder",
            )}
            value={text}
            maxLength={DESCRIPTION_MAX}
            spellCheck
            className="field-sizing-content min-h-24 w-full resize-none bg-transparent pe-8 font-mono text-sm leading-relaxed rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 placeholder:text-muted-foreground"
            candidates={candidates}
            onText={(value) => schedule(value.slice(0, DESCRIPTION_MAX))}
            onBlur={() => void save()}
            onPaste={(e: ClipboardEvent<HTMLTextAreaElement>) => {
              const files = [...e.clipboardData.files];
              if (files.length === 0) return;
              e.preventDefault();
              void insert(files, e.currentTarget);
            }}
            onDrop={(e: DragEvent<HTMLTextAreaElement>) => {
              const files = [...e.dataTransfer.files];
              if (files.length === 0) return;
              e.preventDefault();
              e.stopPropagation();
              void insert(files, e.currentTarget);
            }}
          />
        )}
        {!preview && (
          <ReferencedAttachments
            documentId={props.context.ticketId}
            attachments={referencedAttachments(text, props.context.attachments)}
          />
        )}
      </div>
      {text.length > COUNTER_FROM && (
        <p className="text-end text-xs text-muted-foreground tabular-nums">
          {t("ticket.description.counter", {
            count: text.length,
            max: DESCRIPTION_MAX,
          })}
        </p>
      )}
    </div>
  );
}

const ATTACHMENT_LINK = /\]\((attachment:\/\/v\d+:[^)\s]+)\)/g;

/** The ticket's attachments that `text` links to, in the order it first does. */
export function referencedAttachments<T extends ShownAttachment>(
  text: string,
  attachments: readonly T[],
): T[] {
  const found: T[] = [];
  for (const [, ref] of text.matchAll(ATTACHMENT_LINK)) {
    const attachment = attachments.find((a) => a.ref === ref);
    if (attachment && !found.includes(attachment)) found.push(attachment);
  }
  return found;
}

/**
 * Previews of what the Markdown shows, under the text while it is edited:
 * the raw `![name](attachment://…)` says little, the picture says what it is.
 */
function ReferencedAttachments(props: {
  documentId: string;
  attachments: ShownAttachment[];
}) {
  const [viewing, setViewing] = useState<number | null>(null);
  if (props.attachments.length === 0) return null;
  const images = props.attachments.filter(isImage);
  return (
    <>
      <ul
        aria-label={t("ticket.description.attachments")}
        className="mt-2 flex flex-wrap gap-2"
      >
        {props.attachments.map((attachment) => (
          <li key={attachment.ref} data-referenced={attachment.name}>
            {isImage(attachment) ? (
              <button
                type="button"
                title={attachment.name}
                aria-label={t("ticket.attachment.view", {
                  name: attachment.name,
                })}
                className="block cursor-zoom-in rounded-sm outline-none ring-1 ring-border hover:ring-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                onClick={() => setViewing(images.indexOf(attachment))}
              >
                <AttachmentThumb
                  documentId={props.documentId}
                  attachment={attachment}
                  className="h-16 w-24"
                />
              </button>
            ) : (
              <span
                title={attachment.name}
                className="flex h-16 w-24 flex-col items-center justify-center gap-1 rounded-sm bg-muted px-1 text-[11px] text-muted-foreground"
              >
                <FileText aria-hidden className="size-4" />
                <span className="w-full truncate text-center">
                  {attachment.name}
                </span>
              </span>
            )}
          </li>
        ))}
      </ul>
      <AttachmentViewer
        documentId={props.documentId}
        images={images}
        index={viewing}
        onIndex={setViewing}
      />
    </>
  );
}
