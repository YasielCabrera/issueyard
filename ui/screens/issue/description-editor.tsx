import { Issue } from "document-models/issue";
import { TriangleAlert } from "lucide-react";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
  type Ref,
} from "react";
import { toast } from "sonner";
import { MarkdownField } from "../../components/markdown-editor/markdown-field.js";
import { Button } from "../../components/ui/button.js";
import { systemClock, type Clock } from "../../lib/clock.js";
import { at, dispatchAsync, newId, type Dispatch } from "../../lib/dispatch.js";
import { errorCodeOf } from "../../lib/errors.js";
import type { IssueAction, IssueDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { useJournal } from "./journal.js";
import { useIssueFocus } from "./focus.js";
import { Markdown, type MarkdownContext } from "./markdown.js";
import {
  attachmentCandidates,
  useMentionCandidates,
} from "./mention-picker.js";

/** What the page asks of the description editor. */
export type DescriptionHandle = {
  /** Adds `markdown` as a paragraph at the end and autosaves; false past the limit. */
  append(markdown: string): boolean;
};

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
  issue: IssueDocument;
  dispatch: Dispatch<IssueAction>;
  editable: boolean;
  context: MarkdownContext;
  clock?: Clock;
  onNote?: (note: SaveNote) => void;
  /** Turns files into Markdown to insert; empty when they were only attached. */
  onFiles?: (files: File[]) => Promise<string[]>;
  /** What the Attachments section's "Add to description" calls. */
  handle?: Ref<DescriptionHandle>;
}) {
  const journal = useJournal();
  const clock = props.clock ?? systemClock;
  const remote = props.issue.state.global;
  const candidates = [
    ...useMentionCandidates(remote.projectId),
    ...attachmentCandidates(props.context.issueId, props.context.attachments),
  ];
  const focused = useIssueFocus()?.description === true;
  const [text, setText] = useState(remote.description);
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
  const issueId = props.issue.header.id;
  const dispatch = props.dispatch;
  // An edit of this user's that a merge refused after sync (05: "when its
  // author has the issue open, it shows as the same banner, with Keep mine
  // using the text from the failed operation").
  const stale = useSyncExternalStore(
    (listener) => journal.subscribe(listener),
    () => journal.staleDescription(issueId),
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
      const action = Issue.actions.setDescription({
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
      journal.record(issueId, [action]);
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
    [clock, dispatch, report, issueId, journal],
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

  useImperativeHandle(props.handle, () => ({
    append(markdown) {
      const current = latest.current.trimEnd();
      const next = current ? `${current}\n\n${markdown}\n` : `${markdown}\n`;
      if (next.length > DESCRIPTION_MAX) return false;
      schedule(next);
      return true;
    },
  }));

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
    toast(t("issue.description.discarded"), {
      duration: 30_000,
      action: {
        label: t("issue.description.copyMine"),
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

  if (!props.editable) {
    return remote.description ? (
      <Markdown text={remote.description} context={props.context} />
    ) : (
      <p className="text-sm text-muted-foreground">
        {t("issue.description.empty")}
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
          <span className="flex-1">{t("issue.description.conflict")}</span>
          <Button size="sm" variant="ghost" onClick={reload}>
            {t("issue.description.reload")}
          </Button>
          <Button size="sm" variant="ghost" onClick={keepMine}>
            {t("issue.description.keepMine")}
          </Button>
        </div>
      )}
      <div
        className={focused ? "rounded-md ring-2 ring-primary/40" : undefined}
        data-focused={focused || undefined}
      >
        <MarkdownField
          value={text}
          onChange={schedule}
          context={props.context}
          candidates={candidates}
          ariaLabel={t("issue.description.label")}
          placeholder={t(
            props.context.attachments.length > 0
              ? "issue.description.placeholderAttachments"
              : "issue.description.placeholder",
          )}
          maxLength={DESCRIPTION_MAX}
          onBlur={() => void save()}
          onFiles={props.onFiles}
          className="min-h-24"
        />
      </div>
      {text.length > COUNTER_FROM && (
        <p className="text-end text-xs text-muted-foreground tabular-nums">
          {t("issue.description.counter", {
            count: text.length,
            max: DESCRIPTION_MAX,
          })}
        </p>
      )}
    </div>
  );
}
