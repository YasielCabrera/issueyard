import {
  Bot,
  ChevronDown,
  Ellipsis,
  Plus,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Button } from "../../../components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu.js";
import { cn } from "../../../lib/utils.js";
import { formatDate, formatRelative, t } from "../../../strings/index.js";
import type {
  AgentGrant,
  GrantableWorkspace,
  GrantState,
  MyAgent,
} from "./api.js";
import { AccessSelect, GitHubSwitch, QUIET } from "./grant-controls.js";
import {
  accessLabel,
  accessSummary,
  grantOf,
  isLive,
  namesList,
  newGrant,
  projectsLabel,
} from "./grants.js";
import { matches, MenuSearch, searches } from "./menu-search.js";
import { ProjectsPicker } from "./projects-picker.js";

const COLUMNS =
  "@[40rem]/agents:grid @[40rem]/agents:grid-cols-[minmax(0,1fr)_7rem_8.75rem_6.5rem_2rem] @[40rem]/agents:items-center @[40rem]/agents:gap-x-3";

const usedText = (lastUsedAt: string | null, now: Date) =>
  lastUsedAt
    ? t("settings.agents.lastUsed", {
        when: formatRelative(new Date(lastUsedAt), now),
      })
    : t("settings.agents.neverUsed");

const latestUse = (grants: GrantState[]) =>
  grants.reduce<string | null>(
    (latest, { lastUsedAt }) =>
      lastUsedAt && (!latest || Date.parse(lastUsedAt) > Date.parse(latest))
        ? lastUsedAt
        : latest,
    null,
  );

/**
 * One paired agent of Your agents: a line that says what it may do, which
 * opens to a row per workspace with its controls.
 */
export function AgentEntry(props: {
  agent: MyAgent;
  workspaces: GrantableWorkspace[];
  now: Date;
  onRenew: () => void;
  onChange: (grant: AgentGrant) => void;
  /** Asks to remove the agent from one workspace, or to revoke it. */
  onRemove: (workspaceId?: string) => void;
}) {
  const { agent, workspaces, now } = props;
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const summaryId = useId();
  const live = agent.grants.filter(isLive);
  const nameOf = (workspaceId: string) =>
    workspaces.find((workspace) => workspace.id === workspaceId)?.name ??
    t("settings.myAgents.unknownWorkspace");
  // Renown signs nothing new for a key while its last approval holds, so a
  // renewal before the expiry would change nothing (docs/spikes/q08).
  const ended =
    agent.expiresAt !== null && Date.parse(agent.expiresAt) <= now.getTime();
  return (
    <div role="group" aria-label={agent.label} className="border-b">
      <div className="relative -mx-2 flex items-center gap-3 rounded-lg px-2 py-3.5 hover:bg-accent">
        <Bot aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <button
            type="button"
            data-agent={agent.id}
            aria-expanded={open}
            aria-controls={open ? detailsId : undefined}
            aria-describedby={summaryId}
            title={agent.label}
            className="truncate text-start text-sm font-medium outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50"
            onClick={() => setOpen(!open)}
          >
            {agent.label}
          </button>
          <span
            id={summaryId}
            className="line-clamp-2 text-xs text-muted-foreground @[40rem]/agents:line-clamp-1"
          >
            {accessSummary(live, workspaces)}
          </span>
        </div>
        {ended ? (
          <>
            <span className="flex shrink-0 items-center gap-1.5 text-xs text-warning">
              <TriangleAlert aria-hidden className="size-3.5" />
              <span className="sr-only @[32rem]/agents:not-sr-only">
                {t("settings.myAgents.keyExpired")}
              </span>
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="relative z-10"
              onClick={props.onRenew}
            >
              {t("settings.agents.renew")}
            </Button>
          </>
        ) : (
          <span className="hidden shrink-0 text-xs text-muted-foreground @[40rem]/agents:inline">
            {usedText(latestUse(live), now)}
          </span>
        )}
        <ChevronDown
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:duration-150",
            open && "rotate-180",
          )}
        />
      </div>
      {open && (
        <div id={detailsId} className="pb-4 @[40rem]/agents:ps-7">
          <div
            aria-hidden
            className={cn(
              "hidden py-1.5 text-xs text-muted-foreground",
              COLUMNS,
            )}
          >
            <span>{t("settings.myAgents.workspace")}</span>
            <span>{t("settings.agents.access")}</span>
            <span>{t("settings.agents.projects")}</span>
            <span>{t("settings.agents.github")}</span>
          </div>
          {live.map((grant) => (
            <GrantRow
              key={grant.workspaceId}
              grant={grant}
              name={nameOf(grant.workspaceId)}
              workspace={workspaces.find(
                (workspace) => workspace.id === grant.workspaceId,
              )}
              now={now}
              onChange={props.onChange}
              onRemove={() => props.onRemove(grant.workspaceId)}
            />
          ))}
          <AgentFooter
            {...props}
            ended={ended}
            removedFrom={agent.grants
              .filter((grant) => !isLive(grant))
              .map((grant) => nameOf(grant.workspaceId))}
          />
        </div>
      )}
    </div>
  );
}

/** A control with its label before it where the columns have no heading. */
function Cell(props: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 min-w-0 items-center justify-between gap-3 @[40rem]/agents:min-h-0 @[40rem]/agents:justify-start">
      <span
        aria-hidden
        className="text-sm text-muted-foreground @[40rem]/agents:hidden"
      >
        {props.label}
      </span>
      {props.children}
    </div>
  );
}

function GrantRow(props: {
  grant: GrantState;
  name: string;
  /** Undefined for a workspace the member can no longer open. */
  workspace: GrantableWorkspace | undefined;
  now: Date;
  onChange: (grant: AgentGrant) => void;
  onRemove: () => void;
}) {
  const { grant, name, workspace } = props;
  const value = grantOf(grant);
  return (
    <div
      role="group"
      aria-label={name}
      className={cn(
        "relative flex flex-col border-t py-3 @[40rem]/agents:min-h-12 @[40rem]/agents:border-t-0 @[40rem]/agents:py-1.5",
        COLUMNS,
      )}
    >
      <span className="flex min-w-0 flex-col pe-10 pb-1 @[40rem]/agents:p-0">
        <span className="truncate text-sm" title={name}>
          {name}
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {usedText(grant.lastUsedAt, props.now)}
        </span>
      </span>
      <Cell label={t("settings.agents.access")}>
        {workspace ? (
          <AccessSelect
            value={value}
            onChange={props.onChange}
            className={cn(
              QUIET,
              "-me-2 @[40rem]/agents:-ms-2 @[40rem]/agents:me-0",
            )}
          />
        ) : (
          <span className="text-sm">{accessLabel(grant.access)}</span>
        )}
      </Cell>
      <Cell label={t("settings.agents.projects")}>
        {workspace ? (
          <ProjectsPicker
            value={grant.projectIds}
            projects={workspace.projects}
            onChange={(projectIds) => props.onChange({ ...value, projectIds })}
            className="-me-2 max-w-48 min-w-0 @[40rem]/agents:-ms-2 @[40rem]/agents:me-0 @[40rem]/agents:max-w-full"
          />
        ) : (
          <span className="text-sm">{projectsLabel(grant.projectIds, [])}</span>
        )}
      </Cell>
      <Cell label={t("settings.agents.github")}>
        <GitHubSwitch
          value={value}
          onChange={props.onChange}
          disabled={!workspace}
        />
      </Cell>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("settings.myAgents.more", { workspace: name })}
            className="absolute end-0 top-3 -me-2 text-muted-foreground @[40rem]/agents:static @[40rem]/agents:justify-self-end"
          >
            <Ellipsis aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem variant="destructive" onSelect={props.onRemove}>
            <Trash2 aria-hidden />
            {t("settings.myAgents.remove")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function AgentFooter(props: {
  agent: MyAgent;
  workspaces: GrantableWorkspace[];
  now: Date;
  ended: boolean;
  removedFrom: string[];
  onChange: (grant: AgentGrant) => void;
  onRemove: (workspaceId?: string) => void;
}) {
  const { agent, removedFrom } = props;
  const fingerprint = agent.appKey.slice(-8);
  const addable = props.workspaces.filter(
    (workspace) =>
      !agent.grants.some((grant) => grant.workspaceId === workspace.id),
  );
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-1 gap-y-2 border-t pt-3">
      <div className="flex min-w-0 flex-1 basis-52 flex-col gap-0.5 text-xs text-muted-foreground">
        <p>
          {agent.expiresAt
            ? t(
                props.ended
                  ? "settings.myAgents.keyEnded"
                  : "settings.myAgents.keyExpires",
                { fingerprint, when: formatDate(agent.expiresAt, props.now) },
              )
            : t("settings.myAgents.key", { fingerprint })}
        </p>
        {removedFrom.length > 0 && (
          <p className="wrap-anywhere">
            {t("settings.myAgents.removedFrom", {
              workspaces: namesList(removedFrom),
            })}
          </p>
        )}
      </div>
      <div className="-ms-2.5 flex flex-wrap items-center gap-1 @[40rem]/agents:ms-0">
        {addable.length > 0 && (
          <AddToWorkspace
            workspaces={addable}
            onAdd={(workspaceId) => props.onChange(newGrant(workspaceId))}
          />
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-destructive-text hover:bg-destructive/10 hover:text-destructive-text dark:hover:bg-destructive/20"
          onClick={() => props.onRemove()}
        >
          {t("settings.myAgents.revoke")}
        </Button>
      </div>
    </div>
  );
}

function AddToWorkspace(props: {
  workspaces: GrantableWorkspace[];
  onAdd: (workspaceId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const listed = props.workspaces.filter((workspace) =>
    matches(query, workspace.name),
  );
  return (
    <DropdownMenu onOpenChange={() => setQuery("")}>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm">
          <Plus aria-hidden />
          {t("settings.myAgents.add")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8} className="w-64">
        {searches(props.workspaces.length) && (
          <MenuSearch
            query={query}
            onChange={setQuery}
            empty={listed.length === 0}
          />
        )}
        {listed.map((workspace) => (
          <DropdownMenuItem
            key={workspace.id}
            onSelect={() => props.onAdd(workspace.id)}
          >
            <span className="truncate" title={workspace.name}>
              {workspace.name}
            </span>
            <span className="ml-auto text-xs text-muted-foreground">
              {t(`role.${workspace.role}`)}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
