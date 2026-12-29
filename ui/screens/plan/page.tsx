import { useDriveSession, publicLink } from "../../lib/drive-context.js";
import { Plan } from "document-models/plan";
import { planThreads } from "@issueyard/plan-anchors";
import { Check, Circle, MoreHorizontal, TriangleAlert } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { Badge } from "../../components/ui/badge.js";
import { Button } from "../../components/ui/button.js";
import { Checkbox } from "../../components/ui/checkbox.js";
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
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../../components/ui/tabs.js";
import { systemClock, type Clock } from "../../lib/clock.js";
import { grammarGeneration, onGrammarLoaded } from "../../lib/highlight.js";
import { at, dispatchAsync, newId, type Dispatch } from "../../lib/dispatch.js";
import { errorCodeOf } from "../../lib/errors.js";
import { paths, useGo } from "../../lib/links.js";
import { atLeast, type PlanDocument } from "../../lib/workspace.js";
import { formatDate, formatRelative, t } from "../../strings/index.js";
import { actorLabel, useFailureMatching } from "../issue/activity-view.js";
import type { Operation } from "../issue/activity.js";
import { attachFiles, useAttachmentService } from "../issue/attachments.js";
import { useJournal } from "../issue/journal.js";
import type { MarkdownContext } from "../issue/markdown.js";
import { keyOf, type IssueScope } from "../issue/scope.js";
import { draftAnchor, passageRange, selectionDraft } from "./anchors.js";
import {
  PlanBodyEditor,
  type PlanAction,
  type PlanEditorHandle,
} from "./editor.js";
import { DiffView, HistoryTab } from "./history.js";
import { PlanMarkdown, type MarginBlock } from "./markdown.js";
import { failedContent, planPathSegment, planRef } from "./model.js";
import { Composer, ThreadCard, type Thread } from "./threads.js";

type Tab = "open" | "resolved" | "history";
type Draft = {
  span: { start: number; end: number };
  quote?: { text: string; prefix: string; suffix: string };
  source: string;
};

const PANEL_KEY = "issueyard.plan.panelWidth";
const PANEL_MIN = 260;
const PANEL_DEFAULT = 360;

function storedWidth() {
  try {
    const value = Number(localStorage.getItem(PANEL_KEY));
    return value >= PANEL_MIN ? value : PANEL_DEFAULT;
  } catch {
    return PANEL_DEFAULT;
  }
}

/** The plan page (07 "Plan page"; 12 §5.4). */
export function PlanScreen(props: {
  scope: IssueScope;
  plan: PlanDocument;
  dispatch: Dispatch<PlanAction>;
  operations: Operation[];
  /** New plans open in edit mode (07 "Lifecycle"). */
  initialEditing?: boolean;
  /** A comment (or reply) the inbox opened the plan for: its thread is highlighted. */
  focusCommentId?: string;
  /** Shown inside another page (the inbox): the URL stays the page's own. */
  embedded?: boolean;
  now?: Date;
  clock?: Clock;
}) {
  const journal = useJournal();
  const { scope, plan } = props;
  const clock = props.clock ?? systemClock;
  const now = props.now ?? new Date();
  const state = plan.state.global;
  const planId = plan.header.id;
  const issueKey = keyOf(scope, scope.issue);
  const ref = planRef(issueKey, state.number, planId);
  const member = atLeast(scope.role, "member");
  const archived = state.status === "ARCHIVED";
  const canEdit = member && !archived;
  const go = useGo();
  const drive = useDriveSession();
  useFailureMatching(props.operations);

  const [editing, setEditing] = useState(
    (props.initialEditing ?? false) && plan.state.global.status === "ACTIVE",
  );
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState<Tab>("open");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [floating, setFloating] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const [named] = useState<string | null>(() => {
    const target = state.comments.find((c) => c.id === props.focusCommentId);
    return target ? (target.parentId ?? target.id) : null;
  });
  const [focused, setFocused] = useState<string | null>(named);
  useEffect(() => {
    if (named)
      document
        .querySelector(`[data-comment-id="${CSS.escape(named)}"]`)
        ?.scrollIntoView?.({ block: "center" });
  }, [named]);
  const [deleting, setDeleting] = useState(false);
  const editor = useRef<PlanEditorHandle>(null);
  const documentRef = useRef<HTMLDivElement>(null);
  const service = useAttachmentService();

  // The provisional route segment becomes the number once it arrives.
  const segment = planPathSegment(state.number, planId);
  useEffect(() => {
    if (state.number == null || props.embedded) return;
    const here = paths.plan(scope.slug, issueKey, segment);
    if (
      drive
        ? drive.href(here) !== window.location.pathname + window.location.search
        : decodeURIComponent(window.location.pathname) !== here
    )
      go(here, { replace: true });
  }, [
    go,
    drive?.href,
    props.embedded,
    scope.slug,
    segment,
    state.number,
    issueKey,
  ]);

  const context: MarkdownContext = {
    slug: scope.slug,
    issueId: scope.issue.header.id,
    projects: scope.projects,
    issues: scope.issues,
    attachments: scope.issue.state.global.attachments,
    keyOf: (x) => keyOf(scope, x),
    members: scope.workspace.state.global.members,
  };

  const threads = useMemo(
    () =>
      planThreads({
        body: state.body,
        revision: state.revision,
        comments: state.comments,
      }).threads,
    [state.body, state.revision, state.comments],
  );
  const open = threads.filter((thread) => thread.comment.resolvedAt == null);
  const resolved = threads.filter(
    (thread) => thread.comment.resolvedAt != null,
  );

  const stale = useSyncExternalStore(
    (listener) => journal.subscribe(listener),
    () => journal.stalePlan(planId),
  );

  const send = (action: PlanAction) => {
    journal.record(planId, [action]);
    return dispatchAsync(props.dispatch, action).catch((error: unknown) => {
      const code = errorCodeOf(error as Error);
      journal.fail(action.id, code);
      throw Object.assign(new Error(code), { code });
    });
  };
  const update = (
    input: Omit<
      Parameters<typeof Plan.actions.updatePlan>[0],
      "at" | "expectedRevision" | "expectedRevisionId"
    > & { expectedRevision?: number; expectedRevisionId?: string },
  ) =>
    send(
      Plan.actions.updatePlan({
        expectedRevision: state.revision,
        expectedRevisionId: state.revisionId,
        ...input,
        at: at(clock),
      }),
    );
  const quietly = (run: Promise<unknown>) => void run.catch(() => undefined);

  const markReady = async () => {
    const base = editing ? await editor.current?.flush() : state;
    if (!base) return;
    try {
      await update({
        expectedRevision: base.revision,
        expectedRevisionId: base.revisionId,
        reviewStatus: "READY",
      });
    } catch (error) {
      if ((error as { code?: string }).code === "STALE_REVISION")
        toast(t("plan.ready.stale"));
    }
  };

  const commitTitle = (title: string) => {
    const trimmed = title.trim();
    if (!trimmed || trimmed === state.title) return;
    quietly(update({ revisionId: newId(), title: trimmed }));
  };

  const comment = (body: string, target: Draft | null) =>
    quietly(
      send(
        Plan.actions.addPlanComment({
          id: newId(),
          body,
          ...(target
            ? { anchor: draftAnchor(state.body, state.revision, target) }
            : {}),
          at: at(clock),
        }),
      ),
    );

  // Selecting text shows a floating Comment button (07 "Document").
  const onSelect = () => {
    const root = documentRef.current;
    const selection = window.getSelection();
    if (editing || !root || !selection || selection.isCollapsed) {
      setFloating(null);
      return;
    }
    const range = selection.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return;
    const found = selectionDraft(root, range);
    if (found === "tooLong") {
      toast(t("plan.comment.tooLong"));
      return;
    }
    if (!found) return;
    const box = range.getBoundingClientRect();
    const frame = root.getBoundingClientRect();
    setFloating({
      top: box.bottom - frame.top + 4,
      left: box.left - frame.left,
    });
    pendingSelection.current = {
      ...found,
      source: state.body.slice(found.span.start, found.span.end),
    };
  };
  const pendingSelection = useRef<Draft | null>(null);
  const startComment = (next: Draft) => {
    setDraft(next);
    setFloating(null);
    setTab("open");
  };
  const onMargin = (block: MarginBlock) =>
    startComment({
      span: { start: block.start, end: block.end },
      source: state.body.slice(block.start, block.end),
    });

  // Passages of open comments, highlighted with the CSS Custom Highlight API.
  // A grammar that loads replaces a code block's text nodes, so the ranges
  // are found again.
  const grammars = useSyncExternalStore(
    onGrammarLoaded,
    grammarGeneration,
    grammarGeneration,
  );
  const ranges = useRef(new Map<string, Range>());
  useEffect(() => {
    const root = documentRef.current;
    const map = new Map<string, Range>();
    if (root && !editing)
      for (const thread of open) {
        const range = passageRange(root, thread);
        if (range) map.set(thread.comment.id, range);
      }
    ranges.current = map;
    const registry = (
      globalThis as { CSS?: { highlights?: Map<string, unknown> } }
    ).CSS?.highlights;
    const Highlight = (
      globalThis as { Highlight?: new (...r: Range[]) => unknown }
    ).Highlight;
    if (!registry || !Highlight) return;
    const others = [...map].filter(([id]) => id !== focused).map(([, r]) => r);
    const strong = focused ? map.get(focused) : undefined;
    registry.set("plan-comment", new Highlight(...others));
    registry.set(
      "plan-comment-focus",
      new Highlight(...(strong ? [strong] : [])),
    );
    return () => {
      registry.delete("plan-comment");
      registry.delete("plan-comment-focus");
    };
  }, [open, focused, editing, grammars]);

  // Clicking a highlight focuses its thread; repeated clicks cycle overlaps.
  const onDocumentClick = (event: MouseEvent) => {
    if (window.getSelection()?.isCollapsed === false) return;
    const hits = [...ranges.current]
      .filter(([, range]) =>
        [...range.getClientRects()].some(
          (rect) =>
            event.clientX >= rect.left &&
            event.clientX <= rect.right &&
            event.clientY >= rect.top &&
            event.clientY <= rect.bottom,
        ),
      )
      .map(([id]) => id);
    if (hits.length === 0) return;
    const next = hits[(hits.indexOf(focused ?? "") + 1) % hits.length];
    setFocused(next);
    setTab("open");
  };
  useEffect(() => {
    const clear = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFocused(null);
    };
    window.addEventListener("keydown", clear);
    return () => window.removeEventListener("keydown", clear);
  }, []);

  const focusThread = (thread: Thread) => {
    setFocused(thread.comment.id);
    const range = ranges.current.get(thread.comment.id);
    const target = range?.startContainer.parentElement;
    target?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  };

  const copy = (text: string) =>
    void navigator.clipboard
      .writeText(text)
      .then(() => toast(t("issue.copied")));
  const link = publicLink(paths.plan(scope.slug, issueKey, segment), drive);

  const deletePlan = async () => {
    setDeleting(false);
    if (!scope.api) return toast.error(t("plan.delete.offline"));
    try {
      await scope.api.deleteWorkspaceDocument({
        workspaceId: scope.workspace.header.id,
        documentId: planId,
      });
      go(paths.issue(scope.slug, issueKey));
    } catch {
      toast.error(t("plan.delete.failed"));
    }
  };

  const onFiles = (files: File[]) =>
    attachFiles(files, {
      documentId: scope.issue.header.id,
      service,
      dispatch: (action) => dispatchAsync(scope.dispatch, action),
    });

  const panel = (
    <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
      <TabsList>
        <TabsTrigger value="open">
          {t("plan.tabs.open")}
          <span className="text-xs text-muted-foreground">{open.length}</span>
        </TabsTrigger>
        <TabsTrigger value="resolved">
          {t("plan.tabs.resolved")}
          <span className="text-xs text-muted-foreground">
            {resolved.length}
          </span>
        </TabsTrigger>
        <TabsTrigger value="history">{t("plan.tabs.history")}</TabsTrigger>
      </TabsList>
      <TabsContent value="open" className="flex flex-col gap-4 pt-2">
        {scope.role !== null && !editing && (
          <Composer
            key={draft ? `${draft.span.start}:${draft.span.end}` : "plan"}
            quote={draft?.quote?.text}
            source={draft?.source}
            autoFocus={draft !== null}
            onSubmit={(body) => {
              comment(body, draft);
              setDraft(null);
            }}
            onCancel={draft ? () => setDraft(null) : undefined}
          />
        )}
        {open.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {t("plan.comment.empty")}
          </p>
        )}
        {open.map((thread) => card(thread))}
      </TabsContent>
      <TabsContent value="resolved" className="flex flex-col gap-4 pt-2">
        {resolved.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {t("plan.comment.resolvedEmpty")}
          </p>
        )}
        {resolved.map((thread) => card(thread))}
      </TabsContent>
      <TabsContent value="history" className="pt-2">
        <HistoryTab
          scope={scope}
          plan={plan}
          context={context}
          now={now}
          canRestore={member}
          onRestore={(revision) =>
            quietly(
              update({
                revisionId: newId(),
                title: revision.title,
                body: revision.body,
                restoredFromRevision: revision.revision,
              }),
            )
          }
        />
      </TabsContent>
    </Tabs>
  );

  function card(thread: Thread) {
    return (
      <ThreadCard
        key={thread.comment.id}
        scope={scope}
        thread={thread}
        context={context}
        focused={focused === thread.comment.id}
        now={now}
        canResolve={member}
        canReply={scope.role !== null}
        onFocus={() => focusThread(thread)}
        onResolve={() =>
          quietly(update({ resolveCommentIds: [thread.comment.id] }))
        }
        onReopen={() =>
          quietly(
            send(
              Plan.actions.reopenPlanComment({
                id: thread.comment.id,
                at: at(clock),
              }),
            ),
          )
        }
        onDelete={(id) =>
          quietly(send(Plan.actions.deletePlanComment({ id, at: at(clock) })))
        }
        onReply={(body) =>
          quietly(
            send(
              Plan.actions.addPlanComment({
                id: newId(),
                parentId: thread.comment.id,
                body,
                at: at(clock),
              }),
            ),
          )
        }
      />
    );
  }

  return (
    <div data-plan-page={ref} className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-wrap items-center gap-2 px-8 py-3">
        <span className="text-sm text-muted-foreground tabular-nums">
          {ref}
        </span>
        <Badge
          data-review-status={state.reviewStatus}
          variant={state.reviewStatus === "READY" ? "default" : "secondary"}
        >
          {state.reviewStatus === "READY" ? (
            <Check aria-hidden />
          ) : (
            <Circle aria-hidden />
          )}
          {state.reviewStatus === "READY"
            ? t("plan.badge.ready")
            : t("plan.badge.draft")}
        </Badge>
        <span className="text-xs text-muted-foreground">
          {t("plan.revisionShort", { revision: state.revision })}
        </span>
        {dirty && (
          <span
            data-unsaved=""
            role="img"
            aria-label={t("plan.unsaved")}
            className="size-2 rounded-full bg-primary"
          />
        )}
        <span className="flex-1" />
        {member && (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              state.reviewStatus === "READY"
                ? quietly(update({ reviewStatus: "DRAFT" }))
                : void markReady()
            }
          >
            {state.reviewStatus === "READY"
              ? t("plan.returnDraft")
              : t("plan.markReady")}
          </Button>
        )}
        {canEdit && (
          <Button
            size="sm"
            variant={editing ? "default" : "outline"}
            onClick={() => {
              if (!editing) {
                setDraft(null);
                setEditing(true);
                return;
              }
              void editor.current?.flush().then(() => setEditing(false));
            }}
          >
            {editing ? t("plan.done") : t("plan.edit")}
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              aria-label={t("plan.menu")}
            >
              <MoreHorizontal aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => copy(ref)}>
              {t("plan.copyRef")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copy(link)}>
              {t("plan.copyLink")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => copy(t("plan.prompt.implement", { ref }))}
            >
              {t("plan.copyPrompt.implement")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => copy(t("plan.prompt.revise", { ref }))}
            >
              {t("plan.copyPrompt.revise")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setTab("history")}>
              {t("plan.history")}
            </DropdownMenuItem>
            {member && (
              <DropdownMenuItem
                onSelect={() =>
                  quietly(update({ status: archived ? "ACTIVE" : "ARCHIVED" }))
                }
              >
                {archived ? t("plan.restore") : t("plan.archive")}
              </DropdownMenuItem>
            )}
            {member && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => setDeleting(true)}
                >
                  {t("plan.delete")}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {archived && (
        <div
          role="status"
          className="mx-8 flex h-9 items-center gap-2 rounded-md bg-muted px-4 text-xs"
        >
          <span className="flex-1">{t("plan.archived.banner")}</span>
          {member && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => quietly(update({ status: "ACTIVE" }))}
            >
              {t("plan.restore")}
            </Button>
          )}
        </div>
      )}
      {stale && (
        <LostEdit
          scope={scope}
          plan={plan}
          operations={props.operations}
          entry={stale}
          now={now}
          onApply={(content, resolveCommentIds) =>
            update({
              revisionId: newId(),
              title: content.title,
              body: content.body,
              ...(resolveCommentIds.length ? { resolveCommentIds } : {}),
            }).then(() => journal.dismiss(stale.actionId))
          }
        />
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-6 px-8 pb-8 lg:flex-row">
        <main className="relative mx-auto w-full max-w-3xl min-w-0 flex-1">
          <TitleInput
            title={state.title}
            editable={canEdit}
            onCommit={commitTitle}
          />
          <p className="mb-6 text-xs text-muted-foreground">
            {t("plan.byline", {
              creator: actorLabel(scope, state.createdBy),
              when: formatRelative(new Date(state.updatedAt), now),
              editor: actorLabel(scope, state.updatedBy),
              revision: state.revision,
            })}
          </p>
          {editing ? (
            <PlanBodyEditor
              plan={plan}
              dispatch={props.dispatch}
              context={context}
              clock={clock}
              handle={editor}
              onDirty={setDirty}
              onFiles={onFiles}
            />
          ) : (
            <div
              ref={documentRef}
              className="relative"
              onMouseUp={onSelect}
              onKeyUp={onSelect}
              onClick={onDocumentClick}
            >
              {state.body ? (
                <PlanMarkdown
                  text={state.body}
                  context={context}
                  onBlockComment={scope.role !== null ? onMargin : undefined}
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  {t("plan.body.empty")}
                </p>
              )}
              {floating && scope.role !== null && (
                <Button
                  size="sm"
                  data-plan-comment-selection=""
                  className="absolute z-10"
                  style={{ top: floating.top, left: floating.left }}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    if (pendingSelection.current)
                      startComment(pendingSelection.current);
                  }}
                >
                  {t("plan.comment.button")}
                </Button>
              )}
            </div>
          )}
        </main>
        <ResizablePanel>{panel}</ResizablePanel>
      </div>

      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{t("plan.delete.title", { ref })}</DialogTitle>
            <DialogDescription>
              {t("plan.delete.body", { ref })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleting(false)}>
              {t("common.cancel")}
            </Button>
            <Button variant="destructive" onClick={() => void deletePlan()}>
              {t("plan.delete.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** The plan title, edited in place: Enter commits, Escape cancels (07 "Editor autosave"). */
function TitleInput(props: {
  title: string;
  editable: boolean;
  onCommit: (title: string) => void;
}) {
  const reverting = useRef(false);
  const [value, setValue] = useState(props.title);
  const [seen, setSeen] = useState(props.title);
  if (props.title !== seen) {
    setSeen(props.title);
    setValue(props.title);
  }
  if (!props.editable)
    return (
      <h1 className="mb-1 text-lg leading-snug font-semibold">{props.title}</h1>
    );
  return (
    <input
      aria-label={t("plan.title.label")}
      value={value}
      maxLength={500}
      className="mb-1 w-full bg-transparent text-lg leading-snug font-semibold outline-none"
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => {
        if (!reverting.current) props.onCommit(value);
        reverting.current = false;
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
        if (event.key === "Escape") {
          reverting.current = true;
          setValue(props.title);
          event.currentTarget.blur();
        }
      }}
    />
  );
}

/** The comment panel: on the right at 1024 px and wider, resizable; stacked below otherwise. */
function ResizablePanel(props: { children: ReactNode }) {
  const [width, setWidth] = useState(storedWidth);
  const startDrag = (event: ReactPointerEvent) => {
    const from = event.clientX;
    const start = width;
    const move = (e: PointerEvent) =>
      setWidth(Math.max(PANEL_MIN, start + from - e.clientX));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setWidth((current) => {
        try {
          localStorage.setItem(PANEL_KEY, String(current));
        } catch {
          // Width is a per-device convenience.
        }
        return current;
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return (
    <aside
      data-plan-panel=""
      style={{ "--plan-panel": `${width}px` } as CSSProperties}
      className="relative w-full shrink-0 rounded-md bg-rail p-3 lg:w-[var(--plan-panel)]"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t("plan.panel.resize")}
        className="absolute inset-y-0 -start-1 hidden w-2 cursor-col-resize lg:block"
        onPointerDown={startDrag}
      />
      {props.children}
    </aside>
  );
}

type Content = { title: string; body: string };

/**
 * One of the viewer's edits that lost after sync (07 "Edits that lose after
 * sync"): Compare, and Apply mine again with the comments it would have
 * resolved, checked by default.
 */
function LostEdit(props: {
  scope: IssueScope;
  plan: PlanDocument;
  operations: Operation[];
  entry: NonNullable<ReturnType<ReturnType<typeof useJournal>["stalePlan"]>>;
  now: Date;
  onApply: (content: Content, resolveCommentIds: string[]) => Promise<unknown>;
}) {
  const { scope, plan, entry } = props;
  const state = plan.state.global;
  const mine = failedContent(entry.input, state, props.operations);
  const wanted = Array.isArray(entry.input.resolveCommentIds)
    ? (entry.input.resolveCommentIds as string[]).filter((id) =>
        state.comments.some(
          (c) => c.id === id && !c.deletedAt && c.resolvedAt == null,
        ),
      )
    : [];
  const [resolve, setResolve] = useState(new Set(wanted));
  const [comparing, setComparing] = useState(false);
  return (
    <div
      role="alert"
      data-lost-edit=""
      className="mx-8 flex flex-col gap-2 rounded-md bg-muted px-4 py-2 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <TriangleAlert aria-hidden className="size-3.5 text-warning" />
        <span className="flex-1">
          {t("plan.lost.banner", {
            time: formatDate(new Date(entry.at), props.now),
            name: actorLabel(scope, state.updatedBy),
          })}
        </span>
        <Button size="sm" variant="ghost" onClick={() => setComparing(true)}>
          {t("plan.lost.compare")}
        </Button>
        <Button
          size="sm"
          onClick={() =>
            void props.onApply(mine, [...resolve]).catch(() => undefined)
          }
        >
          {t("plan.lost.apply")}
        </Button>
      </div>
      {wanted.length > 0 && (
        <fieldset className="flex flex-col gap-1">
          <legend>{t("plan.lost.resolves")}</legend>
          {wanted.map((id) => (
            <label key={id} className="flex items-center gap-2">
              <Checkbox
                checked={resolve.has(id)}
                onCheckedChange={(checked) =>
                  setResolve((current) => {
                    const next = new Set(current);
                    if (checked) next.add(id);
                    else next.delete(id);
                    return next;
                  })
                }
              />
              <span className="truncate">
                {state.comments.find((c) => c.id === id)?.body}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <Dialog open={comparing} onOpenChange={setComparing}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t("plan.lost.compare")}</DialogTitle>
            <DialogDescription>{t("plan.lost.compare.body")}</DialogDescription>
          </DialogHeader>
          <DiffView before={mine.body} after={state.body} />
        </DialogContent>
      </Dialog>
    </div>
  );
}
