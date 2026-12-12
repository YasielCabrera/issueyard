import { memberLabel } from "../../../document-models/shared/handles.js";
import { useRouterState } from "@tanstack/react-router";
import { Issue } from "document-models/issue";
import { CalendarDays, Ellipsis, FolderKanban, Plus, X } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { InitiativeV1 } from "../../../document-models/index.js";
import { PriorityIcon } from "../../components/priority-icon.js";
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
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import { Input } from "../../components/ui/input.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.js";
import { at, dispatchAsync, type Dispatch } from "../../lib/dispatch.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import { AppLink, paths, useGo } from "../../lib/links.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";
import { keyOf } from "../issue/scope.js";
import { useIssueWriter } from "../issue/writer.js";
import { useViewsWorkspace } from "../views/data/use-workspace.js";
import { canWrite } from "../views/model/workspace.js";
import { useInitiativeRead, useInitiativesApi } from "./api.js";
import { InitiativeDescription } from "./description.js";
import type { InitiativeAction, InitiativeDocument } from "./documents.js";
import { HealthBadge } from "./health-badge.js";
import { OwnerAvatar } from "./list.js";
import { RemoveProjectDialog } from "./remove-project.js";
import { InitiativeProgress } from "./progress.js";
import { StarButton, useInitiativeStar } from "./star.js";
import { InitiativeIssues } from "./issues-tab.js";
import { InitiativeUpdates } from "./updates.js";

const TABS = ["overview", "progress", "issues"] as const;
type DetailTab = (typeof TABS)[number];
const STATUSES = [
  "PROPOSED",
  "PLANNED",
  "ACTIVE",
  "COMPLETED",
  "CANCELED",
] as const;
const PRIORITIES = ["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"] as const;

const PILL =
  "inline-flex h-7 items-center gap-1.5 rounded-sm bg-muted px-2 text-xs outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default disabled:hover:bg-muted";

function useDetailTab(): DetailTab {
  const search = useRouterState({
    select: (s) => s.location.search as Record<string, unknown>,
  });
  return TABS.find((tab) => tab === search.tab) ?? "overview";
}

export function InitiativeDetail(props: {
  document: InitiativeDocument;
  dispatch: Dispatch<InitiativeAction>;
  now?: Date;
}) {
  const data = useViewsWorkspace();
  const workspace = useOptionalWorkspace();
  if (!data || !workspace) return null;
  return <Body {...props} />;
}

function Body(props: {
  document: InitiativeDocument;
  dispatch: Dispatch<InitiativeAction>;
  now?: Date;
}) {
  const data = useViewsWorkspace()!;
  const workspace = useOptionalWorkspace()!;
  const go = useGo();
  const index = useIndexApi();
  const writer = useIssueWriter();
  const api = useInitiativesApi();
  const location = useRouterState({ select: (s) => s.location });
  const tab = useDetailTab();
  const state = props.document.state.global;
  const id = props.document.header.id;
  const can = canWrite(data.role);
  const star = useInitiativeStar(data.workspaceId, id);
  const detail = useInitiativeRead(api, data.workspaceId, `detail:${id}`, (a) =>
    a.detail(data.workspaceId, id),
  );
  const loaded = detail.status === "ready" ? detail.data : null;
  const row = loaded?.initiative ?? null;
  const [title, setTitle] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const run = async (action: InitiativeAction) => {
    try {
      await dispatchAsync(props.dispatch, action);
      return true;
    } catch (error) {
      toast.error(errorSentence(errorCodeOf(error as Error)));
      return false;
    }
  };
  const context = useMemo(
    () => ({
      slug: data.slug,
      issueId: "",
      projects: workspace.projects,
      issues: workspace.issues,
      attachments: [],
      keyOf: (issue: (typeof workspace.issues)[number]) =>
        keyOf({ projects: workspace.projects }, issue),
    }),
    [data.slug, workspace],
  );
  const linkable = data.projects.filter(
    (p) =>
      !p.archived && p.features.initiatives && !state.projectIds.includes(p.id),
  );
  const linked = state.projectIds
    .map((pid) => data.projects.find((p) => p.id === pid))
    .filter((p): p is NonNullable<typeof p> => !!p);
  const issuesOf = (projectId: string) =>
    workspace.issues.filter(
      (issue) =>
        issue.state.global.initiativeId === id &&
        issue.state.global.projectId === projectId,
    );
  const commitTitle = async () => {
    const next = title?.trim();
    setTitle(null);
    if (next === undefined || next === state.title) return;
    await run(
      InitiativeV1.actions.setInitiativeTitle({ title: next, at: at() }),
    );
  };
  const select = (next: DetailTab) => {
    const url = new URL(
      `${location.pathname}${location.searchStr}`,
      "http://x",
    );
    url.searchParams.set("tab", next);
    go(`${url.pathname}${url.search}`, { replace: true });
  };
  const owner = state.ownerAddress
    ? data.members.find((m) => m.address === state.ownerAddress?.toLowerCase())
    : undefined;
  const remove = async (alsoIssues: boolean) => {
    const projectId = removing;
    setRemoving(null);
    if (!projectId) return;
    const issues = alsoIssues ? issuesOf(projectId) : [];
    if (
      !(await run(
        InitiativeV1.actions.removeInitiativeProject({ projectId, at: at() }),
      ))
    )
      return;
    for (const issue of issues) {
      try {
        await writer?.execute(issue.header.id, [
          Issue.actions.setInitiative({ initiativeId: null, at: at() }),
        ]);
      } catch (error) {
        toast.error(errorSentence(errorCodeOf(error as Error)));
      }
    }
  };
  const deleteInitiative = async () => {
    setDeleting(false);
    try {
      if (!index) throw new Error("offline");
      await index.deleteWorkspaceDocument({
        workspaceId: data.workspaceId,
        documentId: id,
      });
    } catch {
      toast.error(t("initiatives.detail.deleteFailed"));
      return;
    }
    toast(t("initiatives.detail.deleted"));
    go(`${paths.workspace(data.slug)}/initiatives`);
  };
  const removingProject = removing
    ? data.projects.find((p) => p.id === removing)
    : undefined;

  return (
    <div
      className="flex h-full min-h-0 flex-col overflow-auto"
      data-screen="initiative"
    >
      <header className="flex flex-col gap-3 border-b px-6 py-4">
        <AppLink
          href={`${paths.workspace(data.slug)}/initiatives`}
          className="w-fit text-xs text-muted-foreground hover:underline"
        >
          {t("initiatives.detail.back")}
        </AppLink>
        <div className="flex items-center gap-2">
          <input
            aria-label={t("initiatives.detail.titleLabel")}
            value={title ?? state.title}
            readOnly={!can}
            maxLength={200}
            className="min-w-0 flex-1 rounded-sm bg-transparent text-xl font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => void commitTitle()}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") setTitle(null);
            }}
          />
          <StarButton
            starred={star.starred}
            onToggle={() => void star.toggle()}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className="size-7"
                aria-label={t("initiatives.detail.menu")}
              >
                <Ellipsis aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onSelect={() => {
                  void navigator.clipboard
                    .writeText(
                      `${window.location.origin}${paths.workspace(data.slug)}/initiatives/${id}`,
                    )
                    .then(() => toast(t("initiatives.detail.linkCopied")));
                }}
              >
                {t("initiatives.detail.copyLink")}
              </DropdownMenuItem>
              {can && (
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => setDeleting(true)}
                >
                  {t("initiatives.detail.delete")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="flex flex-wrap items-center gap-2" data-pills>
          <Select
            label={t("initiatives.detail.status")}
            value={state.status}
            disabled={!can}
            onChange={(status) =>
              void run(
                InitiativeV1.actions.setInitiativeStatus({
                  status: status as (typeof STATUSES)[number],
                  at: at(),
                }),
              )
            }
            options={STATUSES.map((s) => [s, t(`initiatives.status.${s}`)])}
          />
          <Select
            label={t("initiatives.detail.priority")}
            value={state.priority}
            disabled={!can}
            icon={<PriorityIcon priority={state.priority} />}
            onChange={(priority) =>
              void run(
                InitiativeV1.actions.setInitiativePriority({
                  priority: priority as (typeof PRIORITIES)[number],
                  at: at(),
                }),
              )
            }
            options={PRIORITIES.map((p) => [p, t(`priority.${p}`)])}
          />
          <Select
            label={t("initiatives.detail.owner")}
            value={state.ownerAddress?.toLowerCase() ?? ""}
            disabled={!can}
            icon={
              state.ownerAddress ? (
                <OwnerAvatar member={owner} address={state.ownerAddress} />
              ) : undefined
            }
            onChange={(address) =>
              void run(
                InitiativeV1.actions.setInitiativeOwner({
                  ownerAddress: address || null,
                  at: at(),
                }),
              )
            }
            options={[
              ["", t("initiatives.detail.unassigned")],
              ...data.members.map(
                (m) => [m.address, memberLabel(m)] as [string, string],
              ),
            ]}
          />
          <DatesPill
            start={state.startDate ?? null}
            target={state.targetDate ?? null}
            disabled={!can}
            onChange={(patch) =>
              void run(
                InitiativeV1.actions.setInitiativeDates({ ...patch, at: at() }),
              )
            }
          />
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={PILL}
                aria-label={t("initiatives.detail.projects")}
              >
                <FolderKanban aria-hidden className="size-3.5" />
                {linked.length > 0
                  ? linked.map((p) => p.key).join(" ")
                  : t("initiatives.detail.noProjects")}
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              className="flex w-64 flex-col gap-2 p-2"
            >
              {linked.map((project) => (
                <div
                  key={project.id}
                  className="flex items-center gap-2 text-sm"
                  data-linked-project={project.id}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {project.name}
                  </span>
                  {can && (
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={t("initiatives.detail.removeProject", {
                        name: project.name,
                      })}
                      onClick={() => setRemoving(project.id)}
                    >
                      <X aria-hidden />
                    </Button>
                  )}
                </div>
              ))}
              {can && linkable.length > 0 && (
                <select
                  aria-label={t("initiatives.detail.addProject")}
                  className="h-8 w-full rounded-md border bg-transparent px-2 text-sm"
                  value=""
                  onChange={(e) => {
                    if (e.target.value)
                      void run(
                        InitiativeV1.actions.addInitiativeProject({
                          projectId: e.target.value,
                          at: at(),
                        }),
                      );
                  }}
                >
                  <option value="">{t("initiatives.detail.addProject")}</option>
                  {linkable.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
                </select>
              )}
            </PopoverContent>
          </Popover>
          {row && <HealthBadge row={row} />}
        </div>
        <div
          role="tablist"
          aria-label={t("initiatives.detail.tabs")}
          className="flex items-center gap-1"
        >
          {TABS.map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={tab === name}
              onClick={() => select(name)}
              className={cn(
                "inline-flex h-7 items-center rounded-sm px-2 text-xs text-muted-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
                tab === name && "bg-muted text-foreground",
              )}
            >
              {t(`initiatives.detail.${name}`)}
            </button>
          ))}
        </div>
      </header>
      <div className="flex flex-col gap-6 px-6 py-4">
        {tab === "overview" && (
          <div className="flex flex-col gap-8" data-tab="overview">
            <InitiativeDescription
              key={id}
              document={props.document}
              dispatch={props.dispatch}
              editable={can}
              context={context}
            />
            <InitiativeUpdates
              document={props.document}
              dispatch={props.dispatch}
              data={data}
              context={context}
              canPost={can}
              now={props.now}
            />
          </div>
        )}
        {tab === "progress" && (
          <InitiativeProgress
            workspaceId={data.workspaceId}
            initiativeId={id}
            row={row}
            byProject={loaded?.byProject ?? []}
            data={data}
            now={props.now}
          />
        )}
        {tab === "issues" && <InitiativeIssues initiativeId={id} />}
      </div>
      {removingProject && (
        <RemoveProjectDialog
          projectName={removingProject.name}
          linkedIssues={issuesOf(removingProject.id).length}
          onCancel={() => setRemoving(null)}
          onConfirm={(also) => void remove(also)}
        />
      )}
      {deleting && (
        <Dialog open onOpenChange={(open) => !open && setDeleting(false)}>
          <DialogContent className="sm:max-w-[440px]">
            <DialogHeader>
              <DialogTitle>{t("initiatives.detail.deleteTitle")}</DialogTitle>
              <DialogDescription>
                {t("initiatives.detail.deleteBody", {
                  count: row?.progress.total ?? 0,
                })}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setDeleting(false)}>
                {t("initiatives.create.cancel")}
              </Button>
              <Button
                variant="destructive"
                onClick={() => void deleteInitiative()}
              >
                {t("initiatives.detail.deleteConfirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function Select(props: {
  label: string;
  value: string;
  options: [string, string][];
  disabled: boolean;
  icon?: React.ReactNode;
  onChange: (value: string) => void;
}) {
  return (
    <label className={cn(PILL, "relative")}>
      {props.icon}
      <select
        aria-label={props.label}
        value={props.value}
        disabled={props.disabled}
        className="bg-transparent text-xs outline-none disabled:appearance-none"
        onChange={(e) => props.onChange(e.target.value)}
      >
        {props.options.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Holds the typed date until blur or Enter, so one edit is one operation. */
function DateField(props: {
  label: string;
  value: string | null;
  disabled: boolean;
  onCommit: (value: string | null) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed ?? props.value ?? "";
  const commit = () => {
    if (typed !== null && typed !== (props.value ?? ""))
      props.onCommit(typed || null);
    setTyped(null);
  };
  return (
    <Input
      type="date"
      aria-label={props.label}
      value={shown}
      disabled={props.disabled}
      onChange={(e) => setTyped(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
      }}
    />
  );
}

function DatesPill(props: {
  start: string | null;
  target: string | null;
  disabled: boolean;
  onChange: (patch: {
    startDate?: string | null;
    targetDate?: string | null;
  }) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={PILL}
          aria-label={t("initiatives.detail.dates")}
        >
          <CalendarDays aria-hidden className="size-3.5" />
          {props.start || props.target
            ? `${props.start ?? "…"} → ${props.target ?? "…"}`
            : t("initiatives.detail.noDates")}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-60 flex-col gap-2 p-2">
        {(
          [
            ["start", "startDate", props.start],
            ["target", "targetDate", props.target],
          ] as const
        ).map(([label, field, value]) => (
          <div key={field} className="flex items-center gap-2">
            <DateField
              label={t(`initiatives.detail.${label}`)}
              value={value}
              disabled={props.disabled}
              onCommit={(next) => props.onChange({ [field]: next })}
            />
            {value && !props.disabled && (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t("initiatives.detail.clearDate")}
                onClick={() => props.onChange({ [field]: null })}
              >
                <Plus aria-hidden className="rotate-45" />
              </Button>
            )}
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}
