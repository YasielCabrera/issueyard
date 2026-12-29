import { useDriveSession, publicLink } from "../../lib/drive-context.js";
import { draftWarning, useDraft } from "../../embedded/draft.js";
import { expiredBrowserSession } from "../../lib/browser-profile.js";
import { driveText } from "../../strings/drive.js";
import { Issue } from "document-models/issue";
import {
  Archive,
  Ban,
  Bot,
  Copy,
  Link2,
  Maximize2,
  MoreHorizontal,
  Paperclip,
  Plus,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { Button } from "../../components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.js";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../components/ui/tooltip.js";
import { at } from "../../lib/dispatch.js";
import { errorSentence } from "../../lib/errors.js";
import { AppLink, paths } from "../../lib/links.js";
import { openPage } from "../../lib/open-page.js";
import { shownStatus } from "../../lib/statuses.js";
import { cn } from "../../lib/utils.js";
import type { IssueAction } from "../../lib/workspace.js";
import {
  formatDate,
  messages,
  t,
  type MessageKey,
} from "../../strings/index.js";
import { ActivityView, useFailureMatching } from "./activity-view.js";
import type { Operation } from "./activity.js";
import {
  AttachmentsSection,
  attachFiles,
  useAttachmentService,
} from "./attachments.js";
import { agentPrompt } from "./copy-text.js";
import { plansOfIssue } from "../plan/documents.js";
import { planRef } from "../plan/model.js";
import { PlansSection, plansUsing } from "../plan/section.js";
import { AgentsSection } from "./agents-section.js";
import {
  DescriptionEditor,
  type DescriptionHandle,
  type SaveNote,
} from "./description-editor.js";
import { useJournal, type JournalEntry } from "./journal.js";
import type { MarkdownContext } from "./markdown.js";
import { PRIORITY_LABEL, personName } from "./properties.js";
import {
  AssigneesControl,
  DateControl,
  DetailsGroup,
  EstimateControl,
  LabelsControl,
  ParentControl,
  PriorityControl,
  StatusControl,
  ancestorKeys,
} from "./properties.js";
import { keyOf, permissions, useIssueEdit, type IssueScope } from "./scope.js";
import {
  AddExistingSubIssue,
  AddLinkDialog,
  AddRelationDialog,
  LinksSection,
  RelationsSection,
  SubIssuesSection,
  blockersOf,
  relationsOf,
} from "./sections.js";
import { DeleteDialog, MoveDialog } from "./issue-dialogs.js";
import { useGitHubApi } from "../../lib/github-api.js";
import { CycleProperty, IssueCycleHistory } from "../cycles/issue-cycle.js";
import { StatusHistorySection } from "../dashboards/status-history.js";
import { WatchingControl } from "../inbox/watching.js";
import { InitiativeProperty } from "../initiatives/issue-initiative.js";
import { IssueFocusContext, useIssueFocus, type IssueFocus } from "./focus.js";
import {
  GitHubNotices,
  PushStateContext,
  useIssuePushState,
  LinkGitHubIssueDialog,
  StopTrackingDialog,
  publishTarget,
  resumeTarget,
} from "./github-line.js";

type Edit = ReturnType<typeof useIssueEdit>;
type Order = "oldest" | "newest";

export type DetailProps = {
  scope: IssueScope;
  container: "panel" | "page";
  operations: Operation[];
  activityOrder: Order;
  onActivityOrderChange?: (order: Order) => void;
  onClose?: () => void;
  onExpand?: () => void;
  /** Opens the new-issue dialog with this issue as parent or related issue. */
  onCreateRelated?: (prefill: {
    parentId?: string;
    relatedTo?: string;
  }) => void;
  onDeleted?: () => void;
  /** Properties as a sidebar (the full page from 1280 px) or a pill row. */
  wide?: boolean;
  now?: Date;
  /** What to highlight on opening, from an inbox item (11 "What each type stores and opens"). */
  focus?: IssueFocus | null;
};

/** Whether the keyboard event comes from a field where ⌘Z is the field's own undo. */
const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/**
 * One issue (05 "Issue detail layout"): the side panel and the full page
 * render this, in the body order and property groups 05 gives.
 */
export function IssueDetail(props: DetailProps) {
  return (
    <IssueFocusContext.Provider value={props.focus ?? null}>
      <IssueDetailBody {...props} />
    </IssueFocusContext.Provider>
  );
}

function IssueDetailBody(props: DetailProps) {
  const { scope } = props;
  const drive = useDriveSession();
  const edit = useIssueEdit(scope);
  useFailureMatching(props.operations);
  const can = permissions(scope);
  const [note, setNote] = useState<SaveNote>("saved");
  const [dialog, setDialog] = useState<
    | "move"
    | "delete"
    | "relation"
    | "link"
    | "existing"
    | "stopTracking"
    | "linkGithubIssue"
    | null
  >(null);
  const githubApi = useGitHubApi();
  const [pushState, reloadPush] = useIssuePushState(scope);
  const resumeTo = resumeTarget(scope);
  const publishTo = publishTarget(scope);
  const service = useAttachmentService();
  const fileInput = useRef<HTMLInputElement>(null);
  const description = useRef<DescriptionHandle>(null);
  const state = scope.issue.state.global;
  const key = keyOf(scope, scope.issue);
  const issuePlans = plansOfIssue(scope.plans, scope.issue.header.id);
  const provisional = state.number == null;
  const slug = scope.slug;
  const subIssues = scope.project?.state.global.features.subIssues ?? true;
  const estimates = scope.project?.state.global.features.estimates ?? false;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== "z" ||
        !(event.metaKey || event.ctrlKey) ||
        event.shiftKey
      )
        return;
      if (typing(event.target)) return;
      event.preventDefault();
      if (edit.undoBlocked) toast(t("issue.undo.blocked"));
      else void edit.undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [edit]);

  const context: MarkdownContext = {
    slug,
    issueId: scope.issue.header.id,
    projects: scope.projects,
    issues: scope.issues,
    attachments: state.attachments,
    keyOf: (x) => keyOf(scope, x),
    members: scope.workspace.state.global.members,
  };
  const attach = (files: File[]) =>
    attachFiles(files, {
      documentId: scope.issue.header.id,
      service,
      dispatch: (action) => edit.edit(action, { undoable: true }),
    });

  const copy = (text: string, message: MessageKey = "issue.copied") =>
    void navigator.clipboard.writeText(text).then(() => toast(t(message)));
  const issueUrl = publicLink(paths.issue(slug, key), drive);
  const canPublish = !!publishTo && !state.publishRequest;
  const canLinkGitHubIssue =
    (scope.project?.state.global.repositories.length ?? 0) > 0 && !!githubApi;
  const archive = () =>
    void edit.edit(
      state.archivedAt
        ? Issue.actions.restore({ at: at() })
        : Issue.actions.archive({ at: at() }),
      {
        toast: state.archivedAt
          ? t("issue.toast.restored")
          : t("issue.toast.archived"),
      },
    );

  const crumbs = (
    <nav
      aria-label={t("issue.breadcrumb")}
      className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground"
    >
      {scope.project && (
        <AppLink
          href={paths.project(slug, scope.project.state.global.key ?? "")}
          className="truncate hover:text-foreground"
        >
          {scope.project.state.global.name}
        </AppLink>
      )}
      {ancestorKeys(scope).map((a) => (
        <span key={a.id} className="flex items-center gap-1">
          <span aria-hidden>›</span>
          <AppLink
            href={`?issue=${encodeURIComponent(a.key)}`}
            className="tabular-nums hover:text-foreground"
          >
            {a.key}
          </AppLink>
        </span>
      ))}
      <span aria-hidden>›</span>
      <IssueKey issueKey={key} provisional={provisional} />
    </nav>
  );

  const header = (
    <header
      className={cn(
        "sticky top-0 z-10 flex h-12 items-center gap-2 backdrop-blur-md",
        props.container === "panel"
          ? "-mx-8 bg-card/85 px-8"
          : "bg-background/85",
      )}
    >
      {crumbs}
      <span className="text-xs text-muted-foreground" role="status">
        {note === "saving"
          ? t("issue.save.saving")
          : note === "unsaved"
            ? t("issue.save.unsaved")
            : ""}
      </span>
      <div className="ms-auto flex items-center gap-0.5">
        <IconButton label={t("issue.copyLink")} onClick={() => copy(issueUrl)}>
          <Link2 aria-hidden />
        </IconButton>
        <IconButton
          label={t("issue.copyPrompt")}
          onClick={() =>
            copy(
              agentPrompt({
                key,
                title: state.title,
                url: issueUrl,
                project: scope.project?.state.global.name ?? "",
                status: scope.project
                  ? (shownStatus(scope.project.state.global, state.statusId)
                      ?.name ?? "")
                  : "",
                priority: t(PRIORITY_LABEL[state.priority]),
                assignees: state.assignees.map((a) =>
                  a.address
                    ? personName(scope, a.address)
                    : `@${a.githubLogin}`,
                ),
                labels: state.labelIds.flatMap(
                  (id) =>
                    scope.project?.state.global.labels.find((l) => l.id === id)
                      ?.name ?? [],
                ),
                startDate: state.startDate ?? null,
                dueDate: state.dueDate ?? null,
                parentKey: ancestorKeys(scope).at(-1)?.key ?? null,
                blocking: relationsOf(scope)
                  .filter((r) => r.choice === "blocks")
                  .map((r) => keyOf(scope, r.other)),
                pullRequests: state.links
                  .filter((l) => l.kind === "PULL_REQUEST")
                  .map((l) => l.key),
                description: state.description,
              }),
            )
          }
        >
          <Bot aria-hidden />
        </IconButton>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t("issue.menu")}
            >
              <MoreHorizontal aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onSelect={() =>
                copy(
                  key,
                  provisional ? "issue.copyId.provisional" : "issue.copied",
                )
              }
            >
              {t("issue.copyId")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copy(state.title)}>
              {t("issue.copyTitle")}
            </DropdownMenuItem>
            {state.github && (
              <>
                <DropdownMenuSeparator />
                {state.github.tracking === "TRACKED" && githubApi && (
                  <DropdownMenuItem
                    onSelect={() =>
                      void githubApi
                        .refreshIssue(scope.issue.header.id)
                        .catch(() => undefined)
                    }
                  >
                    {t("issue.github.refresh")}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => openPage(state.github!.url)}>
                  {t("issue.github.open")}
                </DropdownMenuItem>
                {can.edit && state.github.tracking === "TRACKED" && (
                  <DropdownMenuItem onSelect={() => setDialog("stopTracking")}>
                    {t("issue.github.stop")}
                  </DropdownMenuItem>
                )}
                {can.edit && resumeTo && (
                  <DropdownMenuItem
                    onSelect={() =>
                      void edit.edit(
                        Issue.actions.resumeTracking({
                          repositoryId: resumeTo.id,
                          at: at(),
                        }),
                        { undoable: false },
                      )
                    }
                  >
                    {t("issue.github.resume")}
                  </DropdownMenuItem>
                )}
              </>
            )}
            {!state.github &&
              can.edit &&
              (canPublish || canLinkGitHubIssue) && (
                <>
                  <DropdownMenuSeparator />
                  {canPublish && (
                    <DropdownMenuItem
                      onSelect={() =>
                        void edit.edit(
                          Issue.actions.requestPublish({
                            repositoryId: publishTo.id,
                            at: at(),
                          }),
                          { undoable: false },
                        )
                      }
                    >
                      {t("issue.github.publish")}
                    </DropdownMenuItem>
                  )}
                  {canLinkGitHubIssue && (
                    <DropdownMenuItem
                      onSelect={() => setDialog("linkGithubIssue")}
                    >
                      {t("issue.github.link")}
                    </DropdownMenuItem>
                  )}
                </>
              )}
            {(can.edit || can.archive || can.remove) && (
              <DropdownMenuSeparator />
            )}
            {can.edit && (
              <DropdownMenuItem
                disabled={scope.project?.state.global.restricted}
                title={
                  scope.project?.state.global.restricted
                    ? t("issue.move.restricted")
                    : undefined
                }
                onSelect={() => setDialog("move")}
              >
                {t("issue.move.open")}
              </DropdownMenuItem>
            )}
            {can.archive && (
              <DropdownMenuItem onSelect={archive}>
                {state.archivedAt ? t("issue.restore") : t("issue.archive")}
              </DropdownMenuItem>
            )}
            {can.remove && (
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => setDialog("delete")}
              >
                {t("issue.delete.open")}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {props.onExpand && (
          <IconButton label={t("issue.expand")} onClick={props.onExpand}>
            <Maximize2 aria-hidden />
          </IconButton>
        )}
        {props.onClose && (
          <IconButton label={t("issue.close")} onClick={props.onClose}>
            <X aria-hidden />
          </IconButton>
        )}
      </div>
    </header>
  );

  const blockers = blockersOf(scope);
  const properties = (layout: "pills" | "rows") => (
    <Properties
      layout={layout}
      scope={scope}
      edit={edit}
      subIssues={subIssues}
      estimates={estimates}
      operations={props.operations}
      now={props.now}
    />
  );

  const agents = (
    <AgentsSection
      scope={scope}
      edit={edit}
      operations={props.operations}
      now={props.now}
    />
  );

  /* Each child renders nothing while empty, so a rule sits only between
     groups that show. */
  const connections = (
    <div className="flex flex-col gap-4 [&>*+*]:border-t [&>*+*]:pt-4">
      <SubIssuesSection
        scope={scope}
        onCreate={() =>
          props.onCreateRelated?.({ parentId: scope.issue.header.id })
        }
        onAddExisting={() => setDialog("existing")}
      />
      <RelationsSection
        scope={scope}
        edit={edit}
        onAdd={() => setDialog("relation")}
        onCreateRelated={() =>
          props.onCreateRelated?.({ relatedTo: scope.issue.header.id })
        }
      />
      <LinksSection scope={scope} edit={edit} onAdd={() => setDialog("link")} />
      <AttachmentsSection
        context={context}
        attachments={state.attachments}
        editable={can.edit}
        onAddToDescription={
          can.editText
            ? (markdown) => description.current?.append(markdown) ?? false
            : undefined
        }
        usedBy={(a) => {
          const [plan] = plansUsing(issuePlans, a.ref);
          return plan
            ? planRef(key, plan.state.global.number, plan.header.id)
            : undefined;
        }}
        onRemove={(a) =>
          void edit.edit(Issue.actions.removeAttachment({ id: a.id, at: at() }))
        }
      />
      <StatusHistorySection
        issueId={scope.issue.header.id}
        workspaceId={scope.workspace.header.id}
      />
      <IssueCycleHistory
        issueId={scope.issue.header.id}
        workspaceId={scope.workspace.header.id}
        projectId={state.projectId}
      />
    </div>
  );

  return (
    <PushStateContext.Provider value={{ state: pushState, reload: reloadPush }}>
      <div
        className="flex flex-col gap-6"
        onDragOver={(e) =>
          can.edit &&
          e.dataTransfer.types.includes("Files") &&
          e.preventDefault()
        }
        onDrop={(e) => {
          if (!can.edit || e.dataTransfer.files.length === 0) return;
          e.preventDefault();
          void attach([...e.dataTransfer.files]);
        }}
      >
        {header}
        <div
          className={cn("flex gap-10", props.wide ? "items-start" : "flex-col")}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-6">
            <Notices
              scope={scope}
              edit={edit}
              blockers={blockers.map((b) => keyOf(scope, b))}
              onRestore={archive}
            />
            <GitHubNotices scope={scope} edit={edit} now={props.now} />
            {drive ? (
              <DriveTitle
                key={scope.issue.header.id}
                scope={scope}
                edit={edit}
                editable={can.editText}
              />
            ) : (
              <TitleField
                title={state.title}
                editable={can.editText}
                onCommit={(title) =>
                  void edit
                    .edit(Issue.actions.setTitle({ title, at: at() }))
                    .catch(() => undefined)
                }
              />
            )}
            {!props.wide && properties("pills")}
            <DescriptionEditor
              issue={scope.issue}
              dispatch={scope.dispatch}
              editable={can.editText}
              context={context}
              onNote={setNote}
              onFiles={attach}
              handle={description}
            />
            {can.edit && (
              <div
                className="-ms-2.5 -mt-4 flex flex-wrap gap-1"
                aria-label={t("issue.addBar")}
              >
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  hidden
                  aria-label={t("issue.add.attach")}
                  onChange={(e) => {
                    const files = [...(e.target.files ?? [])];
                    e.target.value = "";
                    void attach(files);
                  }}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  disabled={!service.available}
                  title={
                    service.available
                      ? undefined
                      : t("issue.attachment.offline")
                  }
                  onClick={() => fileInput.current?.click()}
                >
                  <Paperclip aria-hidden />
                  {t("issue.add.attach")}
                </Button>
                {subIssues && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-muted-foreground"
                      >
                        <Plus aria-hidden />
                        {t("issue.add.subIssue")}
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                      <DropdownMenuItem
                        onSelect={() =>
                          props.onCreateRelated?.({
                            parentId: scope.issue.header.id,
                          })
                        }
                      >
                        {t("issue.subIssues.create")}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setDialog("existing")}>
                        {t("issue.subIssues.addExisting")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            )}
            <PlansSection
              scope={scope}
              context={context}
              container={props.container}
            />
            {!props.wide && agents}
            {!props.wide && (
              <div className="rounded-lg border p-4 has-[>div:empty]:hidden">
                {connections}
              </div>
            )}
            <ActivityView
              scope={scope}
              edit={edit}
              context={context}
              operations={props.operations}
              order={props.activityOrder}
              onOrderChange={props.onActivityOrderChange}
              now={props.now}
            />
          </div>
          {props.wide && (
            <aside
              data-slot="issue-properties"
              className="flex w-[340px] shrink-0 flex-col gap-4"
            >
              {properties("rows")}
              <div className="border-t pt-4 empty:hidden">{agents}</div>
              <div className="border-t pt-4 has-[>div:empty]:hidden">
                {connections}
              </div>
            </aside>
          )}
        </div>
        {dialog === "stopTracking" && (
          <StopTrackingDialog
            scope={scope}
            edit={edit}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog === "linkGithubIssue" && (
          <LinkGitHubIssueDialog
            scope={scope}
            edit={edit}
            onClose={() => setDialog(null)}
          />
        )}
        <MoveDialog
          scope={scope}
          open={dialog === "move"}
          onOpenChange={(o) => setDialog(o ? "move" : null)}
        />
        <DeleteDialog
          scope={scope}
          open={dialog === "delete"}
          onOpenChange={(o) => setDialog(o ? "delete" : null)}
          onArchive={archive}
          onDeleted={() => props.onDeleted?.()}
        />
        <AddRelationDialog
          scope={scope}
          edit={edit}
          open={dialog === "relation"}
          onOpenChange={(o) => setDialog(o ? "relation" : null)}
        />
        <AddLinkDialog
          scope={scope}
          edit={edit}
          open={dialog === "link"}
          onOpenChange={(o) => setDialog(o ? "link" : null)}
        />
        <AddExistingSubIssue
          scope={scope}
          open={dialog === "existing"}
          onOpenChange={(o) => setDialog(o ? "existing" : null)}
        />
      </div>
    </PushStateContext.Provider>
  );
}

/** The key, muted with a tooltip while it is provisional (05 "Provisional key"). */
export function IssueKey(props: { issueKey: string; provisional: boolean }) {
  if (!props.provisional)
    return (
      <span
        className="text-xs tabular-nums text-foreground"
        data-issue-key={props.issueKey}
      >
        {props.issueKey}
      </span>
    );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className="text-xs tabular-nums text-muted-foreground"
          data-issue-key={props.issueKey}
          data-provisional
        >
          {props.issueKey}
        </span>
      </TooltipTrigger>
      <TooltipContent>{t("issue.key.provisional")}</TooltipContent>
    </Tooltip>
  );
}

function IconButton(props: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={props.label}
            disabled={props.disabled}
            onClick={props.onClick}
          >
            {props.children}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{props.label}</TooltipContent>
    </Tooltip>
  );
}

// Older Drive releases kept title drafts under this exact document key.
// An expired credential or a rejected write must leave the draft intact.
function DriveTitle({
  scope,
  edit,
  editable,
}: {
  scope: IssueScope;
  edit: Edit;
  editable: boolean;
}) {
  const title = scope.issue.state.global.title;
  const [draft, store, unsaved] = useDraft<string | undefined>(
    scope,
    scope.issue.header.id,
    "title",
    undefined,
  );
  const [expired, setExpired] = useState(false);
  const commit = async (next: string) => {
    if (expiredBrowserSession()) {
      setExpired(true);
      return;
    }
    setExpired(false);
    await edit.edit(Issue.actions.setTitle({ title: next, at: at() })).then(
      () => store(undefined),
      () => undefined,
    );
  };
  return (
    <>
      <TitleField
        title={title}
        editable={editable}
        stored={draft}
        store={store}
        onCommit={(next) => void commit(next)}
      />
      {expired && (
        <p role="alert" className="text-xs text-destructive-text">
          {driveText("drive.save.signIn")}
        </p>
      )}
      {unsaved && (
        <p role="alert" className="text-xs text-destructive-text">
          {draftWarning}
        </p>
      )}
    </>
  );
}

/** Title: auto-growing; Enter or blur commits, Escape reverts; unchanged is skipped (05 "Editing"). */
function TitleField(props: {
  title: string;
  editable: boolean;
  onCommit: (title: string) => void;
  stored?: string;
  store?: (draft: string | undefined) => void;
}) {
  const [draft, setDraft] = useState(props.stored ?? props.title);
  const [shown, setShown] = useState(props.title);
  // Escape reverts and leaves the field; the blur that follows runs with the
  // typed draft still in its closure, so it must not commit it.
  const reverting = useRef(false);
  if (props.title !== shown) {
    setShown(props.title);
    setDraft(props.stored ?? props.title);
  }
  const commit = () => {
    if (reverting.current) {
      reverting.current = false;
      return;
    }
    const next = draft.trim();
    if (!next || next === props.title) {
      props.store?.(undefined);
      return setDraft(props.title);
    }
    props.onCommit(next);
  };
  if (!props.editable)
    return (
      <h1 className="text-lg leading-snug font-semibold">{props.title}</h1>
    );
  return (
    <textarea
      aria-label={t("issue.title")}
      value={draft}
      rows={1}
      maxLength={500}
      className="field-sizing-content w-full resize-none bg-transparent text-lg leading-snug font-semibold rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      onChange={(e) => {
        const value = e.target.value.replace(/[\r\n]+/g, " ");
        setDraft(value);
        props.store?.(value);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === "Escape") {
          // 05: Escape in the title reverts it and leaves the field; the
          // panel closes on the next Escape, once focus is out of the field.
          e.preventDefault();
          reverting.current = true;
          props.store?.(undefined);
          setDraft(props.title);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/** Notices (05 body order 1): changes that didn't apply, archived, blocked by. */
function Notices(props: {
  scope: IssueScope;
  edit: Edit;
  blockers: string[];
  onRestore: () => void;
}) {
  const { scope } = props;
  const archivedAt = scope.issue.state.global.archivedAt;
  return (
    <>
      <UnappliedPill scope={scope} edit={props.edit} />
      {archivedAt && (
        <div
          className="flex h-9 items-center gap-2 rounded-md bg-muted px-4 text-xs"
          role="status"
        >
          <Archive aria-hidden className="size-3.5 text-muted-foreground" />
          <span className="flex-1">
            {t("issue.archived", { date: formatDate(archivedAt) })}
          </span>
          {permissions(scope).archive && (
            <Button size="sm" variant="ghost" onClick={props.onRestore}>
              {t("issue.restore")}
            </Button>
          )}
        </div>
      )}
      {props.blockers.length > 0 && (
        <p className="flex items-center gap-2 text-xs text-destructive-text">
          <Ban aria-hidden className="size-3.5" />
          {t("issue.blockedBy", { keys: props.blockers.join(", ") })}
        </p>
      )}
    </>
  );
}

const describe = (entry: JournalEntry) => {
  const key = `issue.unapplied.${entry.type}`;
  return key in messages
    ? t(key as MessageKey)
    : t("issue.unapplied.other", { type: entry.type });
};

/** "2 changes didn't apply" (05): each change, when and why, with Apply again, Copy text, Dismiss. */
function UnappliedPill(props: { scope: IssueScope; edit: Edit }) {
  const journal = useJournal();
  const id = props.scope.issue.header.id;
  const focus = useIssueFocus();
  useSyncExternalStore(
    (listener) => journal.subscribe(listener),
    () => journal.unapplied(id).length,
  );
  const entries = journal.unapplied(id);
  if (entries.length === 0) return null;
  const again = (entry: JournalEntry) => {
    journal.dismiss(entry.actionId);
    const input = { ...entry.input, at: at() } as Record<string, unknown>;
    if (entry.type === "SET_DESCRIPTION") {
      input.expectedRevisionId =
        props.scope.issue.state.global.descriptionRevisionId;
      input.revisionId = crypto.randomUUID();
    }
    const creator = (
      Issue.actions as unknown as Record<string, (i: unknown) => IssueAction>
    )[
      entry.type
        .toLowerCase()
        .replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
    ];
    if (creator)
      void props.edit
        .edit(creator(input), { undoable: false })
        .catch(() => undefined);
  };
  return (
    <Popover defaultOpen={focus?.unapplied}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex h-7 w-fit items-center gap-1.5 rounded-sm bg-muted px-2 text-xs text-warning"
        >
          <TriangleAlert aria-hidden className="size-3.5" />
          {t("issue.unapplied.count", { count: entries.length })}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-80 flex-col gap-3">
        {entries.map((entry) => (
          <div
            key={entry.actionId}
            className="flex flex-col gap-1"
            data-unapplied={entry.type}
          >
            <p className="text-sm">{describe(entry)}</p>
            <p className="text-xs text-muted-foreground">
              {`${formatDate(entry.at)} · ${errorSentence(entry.failed ?? "UNKNOWN")}`}
            </p>
            <div className="flex gap-1">
              <Button
                size="sm"
                variant="ghost"
                className="h-7"
                onClick={() => again(entry)}
              >
                {t("issue.unapplied.again")}
              </Button>
              {(entry.type === "SET_DESCRIPTION" ||
                entry.type === "ADD_COMMENT" ||
                entry.type === "EDIT_COMMENT") && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7"
                  onClick={() =>
                    void navigator.clipboard.writeText(
                      (entry.input.description ??
                        entry.input.body ??
                        "") as string,
                    )
                  }
                >
                  <Copy aria-hidden />
                  {t("issue.unapplied.copy")}
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                className="h-7"
                onClick={() => journal.dismiss(entry.actionId)}
              >
                {t("issue.unapplied.dismiss")}
              </Button>
            </div>
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}

/** The property groups of 05, in order; empty optional properties hide behind "+ Add property". */
function Properties(props: {
  layout: "pills" | "rows";
  scope: IssueScope;
  edit: Edit;
  subIssues: boolean;
  estimates: boolean;
  operations: readonly Operation[];
  now?: Date;
}) {
  const { layout, scope, edit } = props;
  const state = scope.issue.state.global;
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const shows = (name: string, filled: boolean) => filled || revealed.has(name);
  const optional: [string, MessageKey, boolean][] = [
    [
      "estimate",
      "issue.property.estimate",
      props.estimates && !shows("estimate", state.estimate != null),
    ],
    [
      "startDate",
      "issue.property.startDate",
      !shows("startDate", state.startDate != null),
    ],
    [
      "dueDate",
      "issue.property.dueDate",
      !shows("dueDate", state.dueDate != null),
    ],
    [
      "parent",
      "issue.property.parent",
      props.subIssues && !shows("parent", state.parentId != null),
    ],
  ];
  const addable = optional.filter(([, , hidden]) => hidden);
  const common = { scope, edit, layout };
  const body = (
    <>
      <StatusControl {...common} />
      <PriorityControl {...common} />
      <AssigneesControl {...common} />
      <WatchingControl {...common} />
      {props.estimates && shows("estimate", state.estimate != null) && (
        <EstimateControl {...common} />
      )}
      {shows("startDate", state.startDate != null) && (
        <DateControl {...common} field="startDate" now={props.now} />
      )}
      {shows("dueDate", state.dueDate != null) && (
        <DateControl {...common} field="dueDate" now={props.now} />
      )}
      {props.subIssues && shows("parent", state.parentId != null) && (
        <ParentControl {...common} />
      )}
      <LabelsControl {...common} />
      <CycleProperty {...common} />
      <InitiativeProperty {...common} />
      {permissions(scope).edit && addable.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs text-muted-foreground"
            >
              <Plus aria-hidden />
              {t("issue.property.add")}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {addable.map(([name, label]) => (
              <DropdownMenuItem
                key={name}
                onSelect={() => setRevealed((s) => new Set(s).add(name))}
              >
                {t(label)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  );
  if (layout === "pills") {
    return (
      <section
        aria-label={t("issue.properties")}
        className="flex flex-wrap items-center gap-2"
      >
        {body}
      </section>
    );
  }
  return (
    <section aria-label={t("issue.properties")} className="flex flex-col gap-1">
      {body}
      <div className="mt-4 border-t pt-4">
        <DetailsGroup
          scope={scope}
          operations={props.operations}
          now={props.now}
        />
      </div>
    </section>
  );
}
