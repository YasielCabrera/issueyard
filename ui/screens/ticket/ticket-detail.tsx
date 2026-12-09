import { Ticket } from "document-models/ticket";
import {
  Archive,
  Ban,
  Bot,
  Copy,
  GitBranch,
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
import { shownStatus } from "../../lib/statuses.js";
import { cn } from "../../lib/utils.js";
import type { TicketAction } from "../../lib/workspace.js";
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
import { agentPrompt, branchName } from "./copy-text.js";
import { plansOfTicket } from "../plan/documents.js";
import { planRef } from "../plan/model.js";
import {
  askAgentToPlan,
  PlansSection,
  plansUsing,
  useNewPlan,
} from "../plan/section.js";
import { DescriptionEditor, type SaveNote } from "./description-editor.js";
import { journal, type JournalEntry } from "./journal.js";
import type { MarkdownContext } from "./markdown.js";
import { PRIORITY_LABEL, personName } from "./properties.js";
import {
  AgentControl,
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
import {
  keyOf,
  permissions,
  useTicketEdit,
  type TicketScope,
} from "./scope.js";
import {
  AddExistingSubTicket,
  AddLinkDialog,
  AddRelationDialog,
  LinksSection,
  RelationsSection,
  SubTicketsSection,
  blockersOf,
  relationsOf,
} from "./sections.js";
import { DeleteDialog, MoveDialog } from "./ticket-dialogs.js";
import { useGitHubApi } from "../../lib/github-api.js";
import { CycleProperty, TicketCycleHistory } from "../cycles/ticket-cycle.js";
import { StatusHistorySection } from "../dashboards/status-history.js";
import { WatchingControl } from "../inbox/watching.js";
import { InitiativeProperty } from "../initiatives/ticket-initiative.js";
import {
  TicketFocusContext,
  useTicketFocus,
  type TicketFocus,
} from "./focus.js";
import {
  GitHubNotices,
  PushStateContext,
  useTicketPushState,
  LinkGitHubIssueDialog,
  StopTrackingDialog,
  publishTarget,
  resumeTarget,
} from "./github-line.js";

type Edit = ReturnType<typeof useTicketEdit>;
type Order = "oldest" | "newest";

export type DetailProps = {
  scope: TicketScope;
  container: "panel" | "page";
  operations: Operation[];
  activityOrder: Order;
  onActivityOrderChange?: (order: Order) => void;
  onClose?: () => void;
  onExpand?: () => void;
  /** Opens the new-ticket dialog with this ticket as parent or related ticket. */
  onCreateRelated?: (prefill: {
    parentId?: string;
    relatedTo?: string;
  }) => void;
  onDeleted?: () => void;
  /** Properties as a sidebar (the full page from 1280 px) or a pill row. */
  wide?: boolean;
  now?: Date;
  /** What to highlight on opening, from an inbox item (11 "What each type stores and opens"). */
  focus?: TicketFocus | null;
};

/** Whether the keyboard event comes from a field where ⌘Z is the field's own undo. */
const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/**
 * One ticket (05 "Ticket detail layout"): the side panel and the full page
 * render this, in the body order and property groups 05 gives.
 */
export function TicketDetail(props: DetailProps) {
  return (
    <TicketFocusContext.Provider value={props.focus ?? null}>
      <TicketDetailBody {...props} />
    </TicketFocusContext.Provider>
  );
}

function TicketDetailBody(props: DetailProps) {
  const { scope } = props;
  const edit = useTicketEdit(scope);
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
  const [pushState, reloadPush] = useTicketPushState(scope);
  const resumeTo = resumeTarget(scope);
  const publishTo = publishTarget(scope);
  const service = useAttachmentService();
  const fileInput = useRef<HTMLInputElement>(null);
  const state = scope.ticket.state.global;
  const key = keyOf(scope, scope.ticket);
  const ticketPlans = plansOfTicket(scope.plans, scope.ticket.header.id);
  const newPlan = useNewPlan(scope);
  const provisional = state.number == null;
  const slug = scope.slug;
  const subTickets = scope.project?.state.global.features.subTickets ?? true;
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
      if (edit.undoBlocked) toast(t("ticket.undo.blocked"));
      else void edit.undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [edit]);

  const context: MarkdownContext = {
    slug,
    ticketId: scope.ticket.header.id,
    projects: scope.projects,
    tickets: scope.tickets,
    attachments: state.attachments,
    keyOf: (x) => keyOf(scope, x),
    members: scope.workspace.state.global.members,
  };
  const attach = (files: File[]) =>
    attachFiles(files, {
      documentId: scope.ticket.header.id,
      service,
      dispatch: (action) => edit.edit(action, { undoable: true }),
    });

  const copy = (text: string, message: MessageKey = "ticket.copied") =>
    void navigator.clipboard.writeText(text).then(() => toast(t(message)));
  const ticketUrl = `${window.location.origin}${paths.ticket(slug, key)}`;
  const handle = scope.workspace.state.global.members.find(
    (m) => m.address.toLowerCase() === scope.me,
  );
  const branch = branchName(
    handle?.githubLogin ?? handle?.handle,
    key,
    state.title,
  );
  const archive = () =>
    void edit.edit(
      state.archivedAt
        ? Ticket.actions.restore({ at: at() })
        : Ticket.actions.archive({ at: at() }),
      {
        toast: state.archivedAt
          ? t("ticket.toast.restored")
          : t("ticket.toast.archived"),
      },
    );

  const crumbs = (
    <nav
      aria-label={t("ticket.breadcrumb")}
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
            href={`?ticket=${encodeURIComponent(a.key)}`}
            className="tabular-nums hover:text-foreground"
          >
            {a.key}
          </AppLink>
        </span>
      ))}
      <span aria-hidden>›</span>
      <TicketKey ticketKey={key} provisional={provisional} />
    </nav>
  );

  const header = (
    <header
      className={cn(
        "sticky top-0 z-10 flex h-12 items-center gap-2 bg-card/85 backdrop-blur-md",
        props.container === "panel" ? "-mx-8 px-8" : "",
      )}
    >
      {crumbs}
      <span className="text-xs text-muted-foreground" role="status">
        {note === "saving"
          ? t("ticket.save.saving")
          : note === "unsaved"
            ? t("ticket.save.unsaved")
            : ""}
      </span>
      <div className="ms-auto flex items-center gap-0.5">
        <IconButton
          label={t("ticket.copyLink")}
          onClick={() => copy(ticketUrl)}
        >
          <Link2 aria-hidden />
        </IconButton>
        <IconButton
          label={
            provisional
              ? t("ticket.copyBranch.waiting")
              : t("ticket.copyBranch")
          }
          disabled={provisional}
          onClick={() => copy(branch)}
        >
          <GitBranch aria-hidden />
        </IconButton>
        <IconButton
          label={t("ticket.copyPrompt")}
          onClick={() =>
            copy(
              agentPrompt({
                key,
                title: state.title,
                url: ticketUrl,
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
                branch,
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
              aria-label={t("ticket.menu")}
            >
              <MoreHorizontal aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onSelect={() =>
                copy(
                  key,
                  provisional ? "ticket.copyId.provisional" : "ticket.copied",
                )
              }
            >
              {t("ticket.copyId")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copy(state.title)}>
              {t("ticket.copyTitle")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {state.github && (
              <>
                {state.github.tracking === "TRACKED" && githubApi && (
                  <DropdownMenuItem
                    onSelect={() =>
                      void githubApi
                        .refreshTicket(scope.ticket.header.id)
                        .catch(() => undefined)
                    }
                  >
                    {t("ticket.github.refresh")}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  onSelect={() =>
                    window.open(state.github!.url, "_blank", "noopener")
                  }
                >
                  {t("ticket.github.open")}
                </DropdownMenuItem>
                {can.edit && state.github.tracking === "TRACKED" && (
                  <DropdownMenuItem onSelect={() => setDialog("stopTracking")}>
                    {t("ticket.github.stop")}
                  </DropdownMenuItem>
                )}
                {can.edit && resumeTo && (
                  <DropdownMenuItem
                    onSelect={() =>
                      void edit.edit(
                        Ticket.actions.resumeTracking({
                          repositoryId: resumeTo.id,
                          at: at(),
                        }),
                        { undoable: false },
                      )
                    }
                  >
                    {t("ticket.github.resume")}
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
              </>
            )}
            {!state.github && can.edit && (
              <>
                {publishTo && !state.publishRequest && (
                  <DropdownMenuItem
                    onSelect={() =>
                      void edit.edit(
                        Ticket.actions.requestPublish({
                          repositoryId: publishTo.id,
                          at: at(),
                        }),
                        { undoable: false },
                      )
                    }
                  >
                    {t("ticket.github.publish")}
                  </DropdownMenuItem>
                )}
                {(scope.project?.state.global.repositories.length ?? 0) > 0 &&
                  githubApi && (
                    <DropdownMenuItem
                      onSelect={() => setDialog("linkGithubIssue")}
                    >
                      {t("ticket.github.link")}
                    </DropdownMenuItem>
                  )}
                <DropdownMenuSeparator />
              </>
            )}
            {can.edit && (
              <DropdownMenuItem
                disabled={scope.project?.state.global.restricted}
                title={
                  scope.project?.state.global.restricted
                    ? t("ticket.move.restricted")
                    : undefined
                }
                onSelect={() => setDialog("move")}
              >
                {t("ticket.move.open")}
              </DropdownMenuItem>
            )}
            {can.archive && (
              <DropdownMenuItem onSelect={archive}>
                {state.archivedAt ? t("ticket.restore") : t("ticket.archive")}
              </DropdownMenuItem>
            )}
            {can.remove && (
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => setDialog("delete")}
              >
                {t("ticket.delete.open")}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {props.onExpand && (
          <IconButton label={t("ticket.expand")} onClick={props.onExpand}>
            <Maximize2 aria-hidden />
          </IconButton>
        )}
        {props.onClose && (
          <IconButton label={t("ticket.close")} onClick={props.onClose}>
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
      subTickets={subTickets}
      estimates={estimates}
      operations={props.operations}
      now={props.now}
    />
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
            <TitleField
              title={state.title}
              editable={can.editText}
              onCommit={(title) =>
                void edit
                  .edit(Ticket.actions.setTitle({ title, at: at() }))
                  .catch(() => undefined)
              }
            />
            <DescriptionEditor
              ticket={scope.ticket}
              dispatch={scope.dispatch}
              editable={can.editText}
              context={context}
              onNote={setNote}
              onFiles={attach}
            />
            {can.edit && (
              <div
                className="flex flex-wrap gap-1"
                aria-label={t("ticket.addBar")}
              >
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  hidden
                  aria-label={t("ticket.add.attach")}
                  onChange={(e) => {
                    const files = [...(e.target.files ?? [])];
                    e.target.value = "";
                    void attach(files);
                  }}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!service.available}
                  title={
                    service.available
                      ? undefined
                      : t("ticket.attachment.offline")
                  }
                  onClick={() => fileInput.current?.click()}
                >
                  <Paperclip aria-hidden />
                  {t("ticket.add.attach")}
                </Button>
                {subTickets && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="sm">
                        <Plus aria-hidden />
                        {t("ticket.add.subTicket")}
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                      <DropdownMenuItem
                        onSelect={() =>
                          props.onCreateRelated?.({
                            parentId: scope.ticket.header.id,
                          })
                        }
                      >
                        {t("ticket.subTickets.create")}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setDialog("existing")}>
                        {t("ticket.subTickets.addExisting")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="sm">
                      <Plus aria-hidden />
                      {t("ticket.add.relation")}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DropdownMenuItem onSelect={() => setDialog("relation")}>
                      {t("ticket.relation.add")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() =>
                        props.onCreateRelated?.({
                          relatedTo: scope.ticket.header.id,
                        })
                      }
                    >
                      {t("ticket.relation.createRelated")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setDialog("link")}
                >
                  <Link2 aria-hidden />
                  {t("ticket.add.link")}
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="sm">
                      <Plus aria-hidden />
                      {t("plan.add")}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DropdownMenuItem onSelect={newPlan}>
                      {t("plan.new")}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => askAgentToPlan(key)}>
                      {t("plan.askAgent")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
            {!props.wide && properties("pills")}
            <SubTicketsSection
              scope={scope}
              onCreate={() =>
                props.onCreateRelated?.({ parentId: scope.ticket.header.id })
              }
              onAddExisting={() => setDialog("existing")}
            />
            <RelationsSection scope={scope} edit={edit} />
            <LinksSection scope={scope} edit={edit} />
            <PlansSection
              scope={scope}
              context={context}
              container={props.container}
            />
            <AttachmentsSection
              documentId={scope.ticket.header.id}
              attachments={state.attachments}
              editable={can.edit}
              usedBy={(a) => {
                const [plan] = plansUsing(ticketPlans, a.ref);
                return plan
                  ? planRef(key, plan.state.global.number, plan.header.id)
                  : undefined;
              }}
              onRemove={(a) =>
                void edit.edit(
                  Ticket.actions.removeAttachment({ id: a.id, at: at() }),
                )
              }
            />
            <StatusHistorySection
              ticketId={scope.ticket.header.id}
              workspaceId={scope.workspace.header.id}
            />
            <TicketCycleHistory
              ticketId={scope.ticket.header.id}
              workspaceId={scope.workspace.header.id}
              projectId={state.projectId}
            />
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
              data-slot="ticket-properties"
              className="sticky top-16 w-[340px] shrink-0"
            >
              {properties("rows")}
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
        <AddExistingSubTicket
          scope={scope}
          open={dialog === "existing"}
          onOpenChange={(o) => setDialog(o ? "existing" : null)}
        />
      </div>
    </PushStateContext.Provider>
  );
}

/** The key, muted with a tooltip while it is provisional (05 "Provisional key"). */
export function TicketKey(props: { ticketKey: string; provisional: boolean }) {
  if (!props.provisional)
    return (
      <span
        className="text-xs tabular-nums text-foreground"
        data-ticket-key={props.ticketKey}
      >
        {props.ticketKey}
      </span>
    );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className="text-xs tabular-nums text-muted-foreground"
          data-ticket-key={props.ticketKey}
          data-provisional
        >
          {props.ticketKey}
        </span>
      </TooltipTrigger>
      <TooltipContent>{t("ticket.key.provisional")}</TooltipContent>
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

/** Title: auto-growing; Enter or blur commits, Escape reverts; unchanged is skipped (05 "Editing"). */
function TitleField(props: {
  title: string;
  editable: boolean;
  onCommit: (title: string) => void;
}) {
  const [draft, setDraft] = useState(props.title);
  const [shown, setShown] = useState(props.title);
  // Escape reverts and leaves the field; the blur that follows runs with the
  // typed draft still in its closure, so it must not commit it.
  const reverting = useRef(false);
  if (props.title !== shown) {
    setShown(props.title);
    setDraft(props.title);
  }
  const commit = () => {
    if (reverting.current) {
      reverting.current = false;
      return;
    }
    const next = draft.trim();
    if (!next || next === props.title) return setDraft(props.title);
    props.onCommit(next);
  };
  if (!props.editable)
    return (
      <h1 className="text-lg leading-snug font-semibold">{props.title}</h1>
    );
  return (
    <textarea
      aria-label={t("ticket.title")}
      value={draft}
      rows={1}
      maxLength={500}
      className="field-sizing-content w-full resize-none bg-transparent text-lg leading-snug font-semibold rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      onChange={(e) => setDraft(e.target.value.replace(/[\r\n]+/g, " "))}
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
          setDraft(props.title);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/** Notices (05 body order 1): changes that didn't apply, archived, blocked by. */
function Notices(props: {
  scope: TicketScope;
  edit: Edit;
  blockers: string[];
  onRestore: () => void;
}) {
  const { scope } = props;
  const archivedAt = scope.ticket.state.global.archivedAt;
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
            {t("ticket.archived", { date: formatDate(archivedAt) })}
          </span>
          {permissions(scope).archive && (
            <Button size="sm" variant="ghost" onClick={props.onRestore}>
              {t("ticket.restore")}
            </Button>
          )}
        </div>
      )}
      {props.blockers.length > 0 && (
        <p className="flex items-center gap-2 text-xs text-destructive-text">
          <Ban aria-hidden className="size-3.5" />
          {t("ticket.blockedBy", { keys: props.blockers.join(", ") })}
        </p>
      )}
    </>
  );
}

const describe = (entry: JournalEntry) => {
  const key = `ticket.unapplied.${entry.type}`;
  return key in messages
    ? t(key as MessageKey)
    : t("ticket.unapplied.other", { type: entry.type });
};

/** "2 changes didn't apply" (05): each change, when and why, with Apply again, Copy text, Dismiss. */
function UnappliedPill(props: { scope: TicketScope; edit: Edit }) {
  const id = props.scope.ticket.header.id;
  const focus = useTicketFocus();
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
        props.scope.ticket.state.global.descriptionRevisionId;
      input.revisionId = crypto.randomUUID();
    }
    const creator = (
      Ticket.actions as unknown as Record<string, (i: unknown) => TicketAction>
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
          {t("ticket.unapplied.count", { count: entries.length })}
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
                {t("ticket.unapplied.again")}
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
                  {t("ticket.unapplied.copy")}
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                className="h-7"
                onClick={() => journal.dismiss(entry.actionId)}
              >
                {t("ticket.unapplied.dismiss")}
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
  scope: TicketScope;
  edit: Edit;
  subTickets: boolean;
  estimates: boolean;
  operations: readonly Operation[];
  now?: Date;
}) {
  const { layout, scope, edit } = props;
  const state = scope.ticket.state.global;
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const shows = (name: string, filled: boolean) => filled || revealed.has(name);
  const optional: [string, MessageKey, boolean][] = [
    [
      "estimate",
      "ticket.property.estimate",
      props.estimates && !shows("estimate", state.estimate != null),
    ],
    [
      "startDate",
      "ticket.property.startDate",
      !shows("startDate", state.startDate != null),
    ],
    [
      "dueDate",
      "ticket.property.dueDate",
      !shows("dueDate", state.dueDate != null),
    ],
    [
      "parent",
      "ticket.property.parent",
      props.subTickets && !shows("parent", state.parentId != null),
    ],
  ];
  const addable = optional.filter(([, , hidden]) => hidden);
  const common = { scope, edit, layout };
  const body = (
    <>
      <StatusControl {...common} />
      <PriorityControl {...common} />
      <AssigneesControl {...common} />
      <AgentControl {...common} />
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
      {props.subTickets && shows("parent", state.parentId != null) && (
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
              {t("ticket.property.add")}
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
        aria-label={t("ticket.properties")}
        className="flex flex-wrap items-center gap-2"
      >
        {body}
      </section>
    );
  }
  return (
    <section
      aria-label={t("ticket.properties")}
      className="flex flex-col gap-1"
    >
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
