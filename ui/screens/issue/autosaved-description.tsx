import { TriangleAlert } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { toast } from "sonner";
import { Button } from "../../components/ui/button.js";
import { systemClock } from "../../lib/clock.js";
import { at, dispatchAsync, newId, type Dispatch } from "../../lib/dispatch.js";
import { errorCodeOf } from "../../lib/errors.js";
import { t } from "../../strings/index.js";
import { useJournal } from "./journal.js";

export const AUTOSAVE_MS = 800;
export const DESCRIPTION_MAX = 100_000;

export type SaveNote = "saved" | "saving" | "unsaved";

/**
 * The text of an issue's or initiative's description (05 "Autosave and
 * conflicts"). Edits save 800 ms after the last change, when the caller asks,
 * on unmount and when the window is hidden; one action at a time, each based
 * on the revision id the text started from. A remote change replaces clean
 * text in place; over unsaved text it pauses autosave and asks.
 */
export function useAutosavedDescription<
  A extends { id: string; type: string; input: unknown },
>(props: {
  documentId: string;
  remote: { description: string; descriptionRevisionId: string };
  dispatch: Dispatch<A>;
  /** The model's own creator: a new function each render would save each time. */
  createAction: (input: {
    description: string;
    expectedRevisionId: string;
    revisionId: string;
    at: string;
  }) => A;
  onNote?: (note: SaveNote) => void;
  /** Asks before the window closes over unsaved text. */
  guardUnload?: boolean;
}) {
  const { documentId, remote, dispatch, createAction, onNote, guardUnload } =
    props;
  const journal = useJournal();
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
  const report = useCallback(
    (next: SaveNote) => {
      setNote(next);
      onNote?.(next);
    },
    [onNote],
  );
  // An edit of this user's that a merge refused after sync (05: "when its
  // author has the issue open, it shows as the same banner, with Keep mine
  // using the text from the failed operation").
  const stale = useSyncExternalStore(
    (listener) => journal.subscribe(listener),
    () => journal.staleDescription(documentId),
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
      const action = createAction({
        description: body,
        expectedRevisionId: tracked.current.base,
        revisionId,
        at: at(),
      });
      tracked.current = {
        ...tracked.current,
        own: [...tracked.current.own, revisionId],
      };
      setTrackState(tracked.current);
      journal.record(documentId, [action]);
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
    [createAction, dispatch, report, documentId, journal],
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
    timer.current = systemClock.after(AUTOSAVE_MS, () => void save());
  };

  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") void save();
    };
    const leave = (event: BeforeUnloadEvent) => {
      if (latest.current !== tracked.current.saved) event.preventDefault();
    };
    document.addEventListener("visibilitychange", hidden);
    if (guardUnload) window.addEventListener("beforeunload", leave);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("beforeunload", leave);
      void save();
    };
  }, [save, guardUnload]);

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

  return {
    text,
    latest,
    note,
    schedule,
    save,
    conflict: conflict || offered ? { reload, keepMine } : null,
  };
}

export function DescriptionConflictBanner(props: {
  reload: () => void;
  keepMine: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex h-9 items-center gap-2 rounded-md bg-muted px-4 text-xs"
    >
      <TriangleAlert aria-hidden className="size-3.5 text-warning" />
      <span className="flex-1">{t("issue.description.conflict")}</span>
      <Button size="sm" variant="ghost" onClick={props.reload}>
        {t("issue.description.reload")}
      </Button>
      <Button size="sm" variant="ghost" onClick={props.keepMine}>
        {t("issue.description.keepMine")}
      </Button>
    </div>
  );
}
