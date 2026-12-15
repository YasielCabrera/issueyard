import { useDocumentOperations } from "@powerhousedao/reactor-browser";
import { ArrowDownUp } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ShortValue } from "../../components/short-value.js";
import { Button } from "../../components/ui/button.js";
import { Tabs, TabsList, TabsTrigger } from "../../components/ui/tabs.js";
import type { Priority } from "../../lib/index-api.js";
import { shownStatus } from "../../lib/statuses.js";
import {
  formatDate,
  formatRelative,
  t,
  type MessageKey,
} from "../../strings/index.js";
import {
  AGENT_VERBS,
  activityEntries,
  foldRows,
  groupEntries,
  type Entry,
  type Family,
  type Names,
  type Operation,
  type Row,
} from "./activity.js";
import { CommentComposer, CommentThread } from "./comments.js";
import { usePlanRead } from "../plan/index-reads.js";
import { planTimelineEntries } from "../plan/timeline.js";
import { linkText } from "./link-input.js";
import { journal, matchFailures } from "./journal.js";
import type { MarkdownContext } from "./markdown.js";
import { PRIORITY_LABEL, personName } from "./properties.js";
import type { useIssueEdit } from "./scope.js";
import { keyOf, type IssueScope } from "./scope.js";

type Tab = "all" | "comments" | "history";
type Order = "oldest" | "newest";
type Edit = ReturnType<typeof useIssueEdit>;

/** Every operation of the issue's global scope, all pages loaded (05 "Activity timeline"). */
export function useIssueOperations(issueId: string): Operation[] {
  const { operations, hasNextPage, fetchNextPage, isLoading } =
    useDocumentOperations(issueId, "global");
  useEffect(() => {
    if (hasNextPage && !isLoading) fetchNextPage();
  }, [hasNextPage, isLoading, fetchNextPage]);
  return operations as unknown as Operation[];
}

/** Matches the issue's stored failures against the journal (05 "Changes that didn't apply"). */
export function useFailureMatching(operations: readonly Operation[]) {
  useEffect(() => {
    for (const { actionId, code } of matchFailures(operations))
      journal.fail(actionId, code);
  }, [operations]);
}

export function namesFor(scope: IssueScope, now: Date): Names {
  const project = scope.project?.state.global;
  return {
    status: (id) =>
      project ? (shownStatus(project, id)?.name ?? t("issue.status.none")) : id,
    label: (id) =>
      project?.labels.find((l) => l.id === id)?.name ??
      t("issue.labels.unknown"),
    person: (a) =>
      a.address ? personName(scope, a.address) : `@${a.githubLogin ?? ""}`,
    issue: (id) => {
      const issue = scope.issues.find((x) => x.header.id === id);
      return issue ? keyOf(scope, issue) : t("issue.unknown");
    },
    project: (id) =>
      scope.projects.find((p) => p.header.id === id)?.state.global.key ?? id,
    priority: (value) =>
      value in PRIORITY_LABEL ? t(PRIORITY_LABEL[value as Priority]) : value,
    date: (value) => formatDate(value, now),
    isBot: (signer) =>
      !!signer.appKey &&
      signer.appKey === scope.workspace.state.global.switchboard.appKey,
    autoArchiveDays: (id) => {
      if (!project) return 0;
      const category = shownStatus(project, id)?.category;
      return category === "COMPLETED"
        ? project.automation.autoArchive.completedDays
        : category === "CANCELED"
          ? project.automation.autoArchive.canceledDays
          : 0;
    },
    list: (fields) =>
      fields
        .map((field) => t(`github.field.${field}` as MessageKey))
        .join(t("issue.activity.and")),
  };
}

/** Who made a change (04 "Who did what"): the bot, an agent for its member, or the member. */
export function actorLabel(scope: IssueScope, signer: Entry["signer"]) {
  const ws = scope.workspace.state.global;
  if (signer.appKey && signer.appKey === ws.switchboard.appKey)
    return t("issue.actor.system");
  const agent = ws.agents.find((a) => a.appKey === signer.appKey);
  if (agent)
    return t("issue.agent.label", {
      agent: agent.label,
      person: personName(scope, agent.onBehalfOf),
    });
  return personName(scope, signer.address) || t("issue.actor.system");
}

/**
 * What an entry says after its actor, such as "finished working on this ·
 * 0f3c91ab: Fixed the redirect": an agent entry adds its short session id
 * and its note, as packages/activity's `agentLine` writes them.
 */
export function entryText(entry: Entry): string {
  const text = t(
    `${entry.family === "plan" ? "plan" : "issue"}.activity.${entry.verb}` as MessageKey,
    entry.values,
  );
  if (!AGENT_VERBS.has(entry.verb)) return text;
  const { session, note } = entry.values;
  return `${text}${session ? ` · ${session}` : ""}${note ? `: ${note}` : ""}`;
}

/** Where a link's name goes in the text of its entry. */
const LINK_SLOT = "\u0000";

/**
 * `entryText`, with an added link by its short name, as its row in Links
 * leads with when it has no title, and the full link in a tooltip (12 §4.7).
 */
export function EntryText({ entry }: { entry: Entry }) {
  if (entry.verb !== "linked") return entryText(entry);
  const { link, kind, url } = entry.values;
  const { name, detail } = linkText({ kind, key: link });
  const [before, after] = t("issue.activity.linked", { link: LINK_SLOT }).split(
    LINK_SLOT,
  );
  return (
    <>
      {before}
      <ShortValue
        short={name}
        full={url || link}
        className="inline-block max-w-full align-bottom text-foreground"
      />
      {detail && (
        <>
          {" "}
          <span className="inline-block max-w-[min(100%,16rem)] truncate align-bottom">
            {detail}
          </span>
        </>
      )}
      {after}
    </>
  );
}

const FAMILY_LABEL: Record<Family, MessageKey> = {
  created: "issue.family.created",
  comment: "issue.family.comment",
  fields: "issue.family.fields",
  status: "issue.family.status",
  people: "issue.family.people",
  agents: "issue.family.agents",
  labels: "issue.family.labels",
  relations: "issue.family.relations",
  links: "issue.family.links",
  attachments: "issue.family.attachments",
  archive: "issue.family.archive",
  move: "issue.family.move",
  plan: "plan.family",
  github: "issue.family.github",
};

export function ActivityView(props: {
  scope: IssueScope;
  edit: Edit;
  context: MarkdownContext;
  operations: Operation[];
  order: Order;
  onOrderChange?: (order: Order) => void;
  now?: Date;
}) {
  const { scope } = props;
  const now = props.now ?? new Date();
  const [tab, setTab] = useState<Tab>("all");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [unfolded, setUnfolded] = useState(false);
  const issueId = scope.issue.header.id;
  const workspaceId = scope.workspace.header.id;
  const planRows = usePlanRead(scope.api, workspaceId, issueId, (api) =>
    api.planActivity({ workspaceId, issueId }),
  )?.rows;
  const issueKey = keyOf(scope, scope.issue);
  const entries = useMemo(
    () =>
      [
        ...activityEntries(props.operations, namesFor(scope, now)),
        ...planTimelineEntries(planRows ?? [], issueKey, scope.workspace),
      ].sort((a, b) => a.at - b.at),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.operations, scope.project, scope.issues, scope.workspace, planRows],
  );
  const comments = scope.issue.state.global.comments;
  const visible = entries.filter((e) => {
    if (e.family === "comment") {
      const comment = comments.find((c) => c.id === e.commentId);
      if (!comment || comment.parentId) return false;
      return tab !== "history";
    }
    return tab !== "comments";
  });
  const rows = groupEntries(visible);
  const folded = foldRows(rows);
  let shown = unfolded || folded.hidden.length === 0 ? rows : folded.shown;
  if (props.order === "newest") shown = [...shown].reverse();
  const foldAt = props.order === "newest" ? shown.length - 1 : 0;

  const line = (entry: Entry) => (
    <p className="text-xs text-muted-foreground">
      {entry.family === "github" ? null : (
        <>
          <span className="text-foreground">
            {actorLabel(scope, entry.signer)}
          </span>{" "}
        </>
      )}
      <EntryText entry={entry} />{" "}
      <time
        title={formatDate(new Date(entry.at), now)}
        dateTime={new Date(entry.at).toISOString()}
      >
        {`· ${formatRelative(new Date(entry.at), now)}`}
      </time>
    </p>
  );
  const renderRow = (row: Row) => {
    if (row.kind === "single") {
      const entry = row.entry;
      if (entry.family === "comment") {
        const comment = comments.find((c) => c.id === entry.commentId);
        return comment ? (
          <CommentThread
            scope={scope}
            edit={props.edit}
            comment={comment}
            context={props.context}
            now={now}
          />
        ) : null;
      }
      return line(entry);
    }
    const id = row.entries[0].id;
    const open = expanded.has(id);
    return (
      <div className="flex flex-col gap-1">
        <button
          type="button"
          aria-expanded={open}
          className="text-start text-xs text-muted-foreground hover:text-foreground"
          onClick={() =>
            setExpanded((s) => {
              const next = new Set(s);
              if (open) next.delete(id);
              else next.add(id);
              return next;
            })
          }
        >
          <span className="text-foreground">
            {actorLabel(scope, row.entries[0].signer)}
          </span>{" "}
          {t("issue.activity.group", {
            families: row.families
              .map((f) => t(FAMILY_LABEL[f]))
              .join(t("issue.activity.and")),
            count: row.entries.length,
          })}
        </button>
        {open && (
          <div className="ms-3 flex flex-col gap-1">
            {row.entries.map((e) => (
              <div key={e.id}>{line(e)}</div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <section
      aria-label={t("issue.activity.title")}
      className="flex flex-col gap-4"
    >
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-medium">{t("issue.activity.title")}</h2>
        <Tabs
          value={tab}
          onValueChange={(v) => setTab(v as Tab)}
          className="ms-auto"
        >
          <TabsList className="h-8">
            <TabsTrigger value="all" className="text-xs">
              {t("issue.activity.all")}
            </TabsTrigger>
            <TabsTrigger value="comments" className="text-xs">
              {t("issue.activity.comments")}
            </TabsTrigger>
            <TabsTrigger value="history" className="text-xs">
              {t("issue.activity.history")}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          aria-pressed={props.order === "newest"}
          aria-label={t("issue.activity.newestFirst")}
          onClick={() =>
            props.onOrderChange?.(
              props.order === "newest" ? "oldest" : "newest",
            )
          }
        >
          <ArrowDownUp aria-hidden />
        </Button>
      </div>
      {props.order === "newest" && (
        <CommentComposer scope={scope} edit={props.edit} />
      )}
      <ol className="flex flex-col gap-3">
        {shown.map((row, index) => (
          <li
            key={row.kind === "single" ? row.entry.id : row.entries[0].id}
            data-activity-row
          >
            {renderRow(row)}
            {!unfolded && folded.hidden.length > 0 && index === foldAt && (
              <Button
                variant="ghost"
                size="sm"
                className="mt-2 h-7 text-xs"
                onClick={() => setUnfolded(true)}
              >
                {t("issue.activity.showEarlier", {
                  count: folded.hidden.length,
                  comments: folded.hiddenComments,
                })}
              </Button>
            )}
          </li>
        ))}
      </ol>
      {props.order === "oldest" && (
        <CommentComposer scope={scope} edit={props.edit} />
      )}
    </section>
  );
}
