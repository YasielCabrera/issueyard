import { Plan } from "document-models/plan";
import { TriangleAlert } from "lucide-react";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from "react";
import { MarkdownField } from "../../components/markdown-editor/markdown-field.js";
import { Button } from "../../components/ui/button.js";
import { systemClock, type Clock } from "../../lib/clock.js";
import { at, dispatchAsync, newId, type Dispatch } from "../../lib/dispatch.js";
import { errorCodeOf } from "../../lib/errors.js";
import type { PlanDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { useJournal } from "../issue/journal.js";
import { attachmentCandidates } from "../issue/mention-picker.js";
import type { MarkdownContext } from "../issue/markdown.js";

export const AUTOSAVE_MS = 800;
export const BODY_MAX = 100_000;

export type PlanAction = ReturnType<
  (typeof Plan.actions)[keyof typeof Plan.actions]
>;

type Base = { revision: number; revisionId: string };

/** What the page asks of the open editor: Done and Mark Ready flush it first. */
export type PlanEditorHandle = {
  /** Saves pending text; resolves to the revision the saved text is, or null on a conflict. */
  flush(): Promise<Base | null>;
};

/**
 * The plan body in edit mode (07 "Editor autosave"). It saves 800 ms after
 * typing stops, on blur and when the window is hidden, one UPDATE_PLAN at a
 * time, each sent against the revision its text started from with a new
 * `revisionId`. A change from elsewhere replaces clean text, and raises a
 * banner over unsaved text.
 */
export function PlanBodyEditor(props: {
  plan: PlanDocument;
  dispatch: Dispatch<PlanAction>;
  /** What the body's chips, mentions and attachments render against. */
  context: MarkdownContext;
  clock?: Clock;
  handle?: Ref<PlanEditorHandle>;
  onDirty?: (dirty: boolean) => void;
  /** Turns files into Markdown to insert, after adding them to the issue. */
  onFiles?: (files: File[]) => Promise<string[]>;
}) {
  const journal = useJournal();
  const clock = props.clock ?? systemClock;
  const remote = props.plan.state.global;
  const planId = props.plan.header.id;
  const dispatch = props.dispatch;
  const [text, setText] = useState(remote.body);
  const [conflict, setConflict] = useState(false);
  const track = useRef({
    base: { revision: remote.revision, revisionId: remote.revisionId },
    saved: remote.body,
    own: [] as string[],
  });
  const latest = useRef(text);
  const conflicted = useRef(false);
  const saving = useRef<Promise<void> | null>(null);
  const timer = useRef<(() => void) | null>(null);
  const onDirty = props.onDirty;
  const mark = useCallback(
    (next: string) => onDirty?.(next !== track.current.saved),
    [onDirty],
  );
  const raise = (value: boolean) => {
    conflicted.current = value;
    setConflict(value);
  };

  const save = useCallback(
    async function saveNow(): Promise<void> {
      timer.current?.();
      timer.current = null;
      if (conflicted.current) return;
      if (saving.current) {
        await saving.current;
        return saveNow();
      }
      const body = latest.current;
      if (body === track.current.saved) return;
      const base = track.current.base;
      const revisionId = newId();
      const action = Plan.actions.updatePlan({
        expectedRevision: base.revision,
        expectedRevisionId: base.revisionId,
        revisionId,
        body,
        at: at(clock),
      });
      track.current.own.push(revisionId);
      journal.record(planId, [action]);
      const run = dispatchAsync(dispatch, action).then(
        () => {
          track.current.base = { revision: base.revision + 1, revisionId };
          track.current.saved = body;
          mark(latest.current);
        },
        (error: unknown) => {
          const code = errorCodeOf(error as Error);
          journal.fail(action.id, code);
          if (code === "STALE_REVISION") {
            conflicted.current = true;
            setConflict(true);
          }
        },
      );
      saving.current = run;
      await run;
      saving.current = null;
    },
    [clock, dispatch, mark, planId, journal],
  );

  useImperativeHandle(props.handle, () => ({
    async flush() {
      await save();
      return conflicted.current ? null : { ...track.current.base };
    },
  }));

  // A content change from elsewhere: replace clean text, or ask over unsaved text.
  useEffect(() => {
    const current = track.current;
    // Shown again after the login page covered it, the editor can still get
    // the plan from before its own last save.
    if (
      current.own.includes(remote.revisionId) ||
      remote.revisionId === current.base.revisionId ||
      remote.revision < current.base.revision
    )
      return;
    if (latest.current !== current.saved) {
      conflicted.current = true;
      setConflict(true);
      return;
    }
    current.base = { revision: remote.revision, revisionId: remote.revisionId };
    current.saved = remote.body;
    latest.current = remote.body;
    setText(remote.body);
  }, [remote.revisionId, remote.revision, remote.body]);

  const schedule = (next: string) => {
    setText(next);
    latest.current = next;
    mark(next);
    timer.current?.();
    timer.current = clock.after(AUTOSAVE_MS, () => void save());
  };

  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") void save();
    };
    const leave = (event: BeforeUnloadEvent) => {
      if (latest.current !== track.current.saved) event.preventDefault();
    };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("beforeunload", leave);
    // Back from the login page: the save below was refused for want of a session.
    void save();
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("beforeunload", leave);
      void save();
    };
  }, [save]);

  const reload = () => {
    track.current.base = {
      revision: remote.revision,
      revisionId: remote.revisionId,
    };
    track.current.saved = remote.body;
    latest.current = remote.body;
    setText(remote.body);
    raise(false);
    mark(remote.body);
  };
  const keepMine = () => {
    track.current.base = {
      revision: remote.revision,
      revisionId: remote.revisionId,
    };
    track.current.saved = remote.body;
    raise(false);
    void save();
  };

  return (
    <div className="flex flex-col gap-2">
      {conflict && (
        <div
          role="alert"
          data-plan-conflict=""
          className="flex h-9 items-center gap-2 rounded-md bg-muted px-4 text-xs"
        >
          <TriangleAlert aria-hidden className="size-3.5 text-warning" />
          <span className="flex-1">{t("plan.conflict")}</span>
          <Button size="sm" variant="ghost" onClick={reload}>
            {t("plan.conflict.reload")}
          </Button>
          <Button size="sm" variant="ghost" onClick={keepMine}>
            {t("plan.conflict.keep")}
          </Button>
        </div>
      )}
      <MarkdownField
        value={text}
        onChange={schedule}
        context={props.context}
        ariaLabel={t("plan.body.label")}
        candidates={attachmentCandidates(
          props.context.issueId,
          props.context.attachments,
        )}
        maxLength={BODY_MAX}
        onBlur={() => void save()}
        onFiles={props.onFiles}
        className="min-h-80"
        writeClassName="text-base leading-7"
      />
    </div>
  );
}
