// The initiative description (09 "Initiative detail"): Markdown text saved
// 800 ms after the last change and on blur, one SET_INITIATIVE_DESCRIPTION at
// a time, each against the revision id the text started from. A merge that
// refuses a stored edit as stale raises the Reload / Keep mine banner.
import { Eye, PencilLine, TriangleAlert } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { toast } from "sonner";
import { InitiativeV1 } from "../../../document-models/index.js";
import { Button } from "../../components/ui/button.js";
import { systemClock, type Clock } from "../../lib/clock.js";
import { at, dispatchAsync, newId, type Dispatch } from "../../lib/dispatch.js";
import { errorCodeOf } from "../../lib/errors.js";
import { t } from "../../strings/index.js";
import { useJournal, matchFailures } from "../issue/journal.js";
import { Markdown, type MarkdownContext } from "../issue/markdown.js";
import type { InitiativeAction, InitiativeDocument } from "./documents.js";

export const AUTOSAVE_MS = 800;
export const DESCRIPTION_MAX = 100_000;

type SaveNote = "saved" | "saving" | "unsaved";

export function InitiativeDescription(props: {
  document: InitiativeDocument;
  dispatch: Dispatch<InitiativeAction>;
  editable: boolean;
  context: MarkdownContext;
  clock?: Clock;
}) {
  const journal = useJournal();
  const clock = props.clock ?? systemClock;
  const documentId = props.document.header.id;
  const remote = props.document.state.global;
  const [text, setText] = useState(remote.description);
  const [preview, setPreview] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [note, setNote] = useState<SaveNote>("saved");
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
  const latest = useRef(text);
  const saving = useRef<Promise<void> | null>(null);
  const timer = useRef<(() => void) | null>(null);
  const blockedRef = useRef(false);
  const block = (value: boolean) => {
    blockedRef.current = value;
    setConflict(value);
  };
  useEffect(() => {
    latest.current = text;
  }, [text]);
  const { dispatch } = props;

  // A merge can store this author's edit twice and keep the refusal: the
  // journal matches it, and the banner offers the text of the lost edit.
  useEffect(() => {
    for (const { actionId, code } of matchFailures(
      props.document.operations.global,
      journal,
    ))
      journal.fail(actionId, code);
  }, [props.document, journal]);
  const lost = useSyncExternalStore(
    (listener) => journal.subscribe(listener),
    () =>
      journal
        .unapplied(documentId)
        .filter(
          (entry) =>
            entry.type === "SET_INITIATIVE_DESCRIPTION" &&
            entry.failed === "STALE_REVISION",
        )
        .at(-1),
  );
  const offered =
    lost && lost.input.description !== remote.description ? lost : null;
  const showBanner = conflict || offered !== null;

  const save = useCallback(
    async function saveNow(): Promise<void> {
      timer.current?.();
      timer.current = null;
      if (blockedRef.current) return;
      if (saving.current) {
        await saving.current;
        return saveNow();
      }
      const body = latest.current;
      if (body === tracked.current.saved) return;
      const revisionId = newId();
      const action = InitiativeV1.actions.setInitiativeDescription({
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
      journal.record(documentId, [action]);
      setNote("saving");
      const run = dispatchAsync(dispatch, action).then(
        () => {
          tracked.current = {
            ...tracked.current,
            base: revisionId,
            saved: body,
          };
          setTrackState(tracked.current);
          setNote(latest.current === body ? "saved" : "unsaved");
        },
        (error: unknown) => {
          const code = errorCodeOf(error as Error);
          journal.fail(action.id, code);
          if (code === "STALE_REVISION") {
            blockedRef.current = true;
            setConflict(true);
          }
          setNote("unsaved");
        },
      );
      saving.current = run;
      await run;
      saving.current = null;
    },
    [clock, dispatch, documentId, journal],
  );

  // A change that synced in: clean text follows it; unsaved text raises the banner.
  const [seen, setSeen] = useState(remote.descriptionRevisionId);
  if (remote.descriptionRevisionId !== seen) {
    setSeen(remote.descriptionRevisionId);
    if (!track.own.includes(remote.descriptionRevisionId)) {
      if (text === track.saved) {
        setText(remote.description);
        setTrackState({
          ...track,
          saved: remote.description,
          base: remote.descriptionRevisionId,
        });
      } else if (remote.descriptionRevisionId !== track.base) {
        setConflict(true);
      }
    }
  }
  useEffect(() => {
    tracked.current = track;
  }, [track]);
  useEffect(() => {
    blockedRef.current = conflict;
  }, [conflict]);

  const schedule = (next: string) => {
    setText(next);
    latest.current = next;
    setNote(next === tracked.current.saved ? "saved" : "unsaved");
    timer.current?.();
    timer.current = clock.after(AUTOSAVE_MS, () => void save());
  };

  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") void save();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      void save();
    };
  }, [save]);

  const settle = () => {
    if (lost) journal.dismiss(lost.actionId);
  };
  const reload = () => {
    const mine = offered ? String(offered.input.description) : latest.current;
    settle();
    setText(remote.description);
    latest.current = remote.description;
    setTrack({
      saved: remote.description,
      base: remote.descriptionRevisionId,
    });
    block(false);
    setNote("saved");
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
    setTrack({ base: remote.descriptionRevisionId });
    block(false);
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
      {showBanner && (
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
      <div className="relative">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="absolute end-0 top-0 size-7"
          aria-label={
            preview
              ? t("issue.description.write")
              : t("issue.description.preview")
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
          <textarea
            aria-label={t("issue.description.label")}
            placeholder={t("issue.description.placeholder")}
            value={text}
            maxLength={DESCRIPTION_MAX}
            spellCheck
            className="field-sizing-content min-h-24 w-full resize-none rounded-sm bg-transparent pe-8 font-mono text-sm leading-relaxed outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
            onChange={(e) => schedule(e.target.value.slice(0, DESCRIPTION_MAX))}
            onBlur={() => void save()}
          />
        )}
      </div>
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {t(`initiatives.description.${note}`)}
      </p>
    </div>
  );
}
