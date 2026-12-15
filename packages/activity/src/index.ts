/**
 * The mapping of 05 "Activity timeline": which issue operations make an
 * entry, its family, and the summary that carries the previous value of a
 * changed field. The `issue-index` processor writes the rows from it, and
 * the client's local overlay maps its own operations with the same module.
 */
import {
  isSession,
  shortSessionId,
  type AgentSessionRow,
} from "../../agent-sessions/src/index.js";

export type ActivityFamily =
  | "CREATED"
  | "COMMENT"
  | "STATUS"
  | "FIELDS"
  | "PEOPLE"
  | "LABELS"
  | "RELATIONS"
  | "LINKS"
  | "ATTACHMENTS"
  | "GITHUB"
  | "PLAN"
  | "ARCHIVE"
  | "MOVE";

/** What a SET_AGENT that only refreshes a working session leaves as it was. */
const KEPT = ["note", "tool", "host", "cwd", "url"] as const;

/** The fields of an issue an entry compares, before and after the operation. */
export type IssueFields = {
  projectId: string;
  number: number | null;
  title: string;
  statusId: string;
  priority: string;
  estimate: number | null;
  startDate: string | null;
  dueDate: string | null;
  cycleId: string | null;
  initiativeId: string | null;
  parentId: string | null;
  links?: readonly { key: string; kind: string; state?: string | null }[];
  attachments?: readonly { id: string; name: string }[];
  /** For the fields an `APPLY_REMOTE` changed (08 "Activity entries"). */
  descriptionRevision?: number;
  labelIds?: readonly string[];
  assignees?: readonly unknown[];
  /**
   * The agent sessions: after the operation, whether a SET_AGENT started
   * one; before it, whether it changed a session at all.
   */
  agents?: readonly (Pick<
    AgentSessionRow,
    "agentId" | "sessionId" | "state" | "startedAt"
  > &
    Partial<Pick<AgentSessionRow, (typeof KEPT)[number]>>)[];
};

export type ActivityEntry = {
  /** `activity.type`: the operation in snake case, `issue_created` for `INIT_ISSUE`. */
  type: string;
  family: ActivityFamily;
  summary: Record<string, unknown>;
};

export type ActivityOperation = {
  type: string;
  input: Record<string, unknown>;
  /** The signer's address, for the watcher rule. */
  signerAddress: string | null;
  /**
   * The operation's `reason` (05 "Operation inputs"), passed only when the
   * workspace's bot signed it; the entry names the rule from it, such as
   * "Parent removed: it would have made a loop".
   */
  reason?: string | null;
};

const FIELD_OPERATIONS: Record<string, (keyof IssueFields)[]> = {
  SET_TITLE: ["title"],
  SET_DESCRIPTION: [],
  SET_PRIORITY: ["priority"],
  SET_ESTIMATE: ["estimate"],
  SET_DATES: ["startDate", "dueDate"],
  SET_CYCLE: ["cycleId"],
  SET_INITIATIVE: ["initiativeId"],
  SET_PARENT: ["parentId"],
};

const FAMILY: Record<string, ActivityFamily> = {
  ADD_ASSIGNEE: "PEOPLE",
  REMOVE_ASSIGNEE: "PEOPLE",
  SET_AGENT: "PEOPLE",
  CLEAR_AGENT: "PEOPLE",
  ADD_LABEL: "LABELS",
  REMOVE_LABEL: "LABELS",
  ADD_RELATION: "RELATIONS",
  REMOVE_RELATION: "RELATIONS",
  ADD_LINK: "LINKS",
  REMOVE_LINK: "LINKS",
  ADD_COMMENT: "COMMENT",
  IMPORT_REMOTE_COMMENT: "COMMENT",
  ARCHIVE: "ARCHIVE",
  RESTORE: "ARCHIVE",
};

const snake = (type: string) => type.toLowerCase();
const text = (value: unknown) => (typeof value === "string" ? value : "");

const EXCERPT_MAX = 140;

/** The first line of a comment, at most 140 characters (11 "Excerpt"). */
function excerptOf(body: unknown): string {
  const line = text(body)
    .split(/\r?\n/)
    .find((candidate) => candidate.trim() !== "");
  const cut = (line ?? "").trim().slice(0, EXCERPT_MAX);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/**
 * The entry an operation adds to the timeline, or null when the timeline
 * hides it. `before` is null for the issue's first indexed operation.
 * Operations stored with an error never reach this function.
 */
export function activityFor(
  operation: ActivityOperation,
  before: IssueFields | null,
  after: IssueFields,
): ActivityEntry | null {
  const { type, input } = operation;
  if (type === "INIT_ISSUE")
    return {
      type: "issue_created",
      family: "CREATED",
      summary: { projectId: after.projectId },
    };

  const fields = FIELD_OPERATIONS[type];
  if (fields) {
    const changes = fields
      .filter((field) => before === null || before[field] !== after[field])
      .map((field) => ({
        field,
        from: before?.[field] ?? null,
        to: after[field],
      }));
    if (type !== "SET_DESCRIPTION" && changes.length === 0) return null;
    return {
      type: snake(type),
      family: "FIELDS",
      summary: withReason(
        type === "SET_DESCRIPTION" ? { field: "description" } : { changes },
        operation,
      ),
    };
  }

  switch (type) {
    case "SET_STATUS":
      if (before !== null && before.statusId === after.statusId) return null;
      return {
        type: "set_status",
        family: "STATUS",
        summary: withReason(
          { from: before?.statusId ?? null, to: after.statusId },
          operation,
        ),
      };
    case "MOVE_TO_PROJECT":
      return {
        type: "move_to_project",
        family: "MOVE",
        summary: {
          fromProjectId: before?.projectId ?? null,
          fromNumber: before?.number ?? null,
          toProjectId: after.projectId,
        },
      };
    case "RENUMBER":
      return {
        type: "renumber",
        family: "MOVE",
        summary: {
          projectId: after.projectId,
          from: input.replaces,
          to: input.number,
          reason: "DUPLICATE",
        },
      };
    case "WATCH":
    case "UNWATCH": {
      const address = text(input.address).toLowerCase();
      if (address === operation.signerAddress) return null;
      return { type: snake(type), family: "PEOPLE", summary: { address } };
    }
    case "UPDATE_LINK_SNAPSHOT": {
      const key = text(input.key);
      const link = after.links?.find(
        (entry) => entry.key === key || entry.key === input.id,
      );
      const previous = before?.links?.find((entry) => entry.key === link?.key);
      const state = link?.state ?? null;
      if (
        link?.kind !== "PULL_REQUEST" ||
        (state !== "merged" && state !== "closed") ||
        previous?.state === state
      )
        return null;
      return {
        type: "pull_request_" + state,
        family: "LINKS",
        summary: { key: link.key, state },
      };
    }
    case "UNREGISTER_PLAN":
      return {
        type: "plan_deleted",
        family: "PLAN",
        summary: { planId: input.planId, number: input.number },
      };
    case "APPLY_REMOTE": {
      // 08 "Activity entries": the fields GitHub changed, naming no GitHub user.
      if (before === null) return null;
      const same = (a: unknown, b: unknown) =>
        JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
      const fields = [
        ["title", before.title !== after.title],
        [
          "description",
          (before.descriptionRevision ?? 0) !==
            (after.descriptionRevision ?? 0),
        ],
        ["status", before.statusId !== after.statusId],
        ["labels", !same(before.labelIds, after.labelIds)],
        ["assignees", !same(before.assignees, after.assignees)],
      ]
        .filter(([, changed]) => changed)
        .map(([field]) => field as string);
      if (!fields.length) return null;
      return { type: "apply_remote", family: "GITHUB", summary: { fields } };
    }
    case "SET_AGENT": {
      // 05 "Agent sessions": a session starts, gets an update while it
      // works, or finishes with state FINISHED. A session that worked
      // before keeps its startedAt; one that starts works since `at`.
      const sessionId = shortSessionId(text(input.sessionId) || null);
      const note = text(input.note);
      const tool = text(input.tool);
      const row = after.agents?.find((entry) =>
        isSession(entry, input.agentId, input.sessionId),
      );
      // With the sessions before it known, a finish of no working session
      // and a report that changes nothing on a working one, such as the
      // bridge's keepalive, add no entry.
      const was = before?.agents?.find((entry) =>
        isSession(entry, input.agentId, input.sessionId),
      );
      if (
        before?.agents &&
        was?.state !== "WORKING" &&
        input.state === "FINISHED"
      )
        return null;
      if (
        input.state !== "FINISHED" &&
        was?.state === "WORKING" &&
        row?.state === "WORKING" &&
        KEPT.every((field) => (was[field] ?? null) === (row[field] ?? null))
      )
        return null;
      const updated =
        row?.state === "WORKING" && row.startedAt !== text(input.at);
      return {
        type:
          input.state === "FINISHED"
            ? "agent_finished"
            : updated
              ? "agent_working"
              : "set_agent",
        family: "PEOPLE",
        summary: {
          agentId: text(input.agentId),
          ...(sessionId ? { sessionId } : {}),
          ...(note ? { note } : {}),
          ...(tool ? { tool } : {}),
        },
      };
    }
    case "ADD_ATTACHMENT":
    case "REMOVE_ATTACHMENT": {
      const id = text(input.id);
      const name =
        (input.name as string | undefined) ??
        before?.attachments?.find((entry) => entry.id === id)?.name ??
        null;
      return {
        type: snake(type),
        family: "ATTACHMENTS",
        summary: { id, name },
      };
    }
  }

  const family = FAMILY[type];
  if (!family) return null;
  // A `reason` in the input counts only from the bot (`operation.reason`).
  const omitted =
    type === "IMPORT_REMOTE_COMMENT"
      ? ["at", "body", "reason", "github"]
      : ["at", "body", "reason"];
  const summary: Record<string, unknown> = Object.fromEntries(
    Object.entries(input).filter(([key]) => !omitted.includes(key)),
  );
  if (family === "COMMENT") summary.excerpt = excerptOf(input.body);
  return { type: snake(type), family, summary: withReason(summary, operation) };
}

function withReason(
  summary: Record<string, unknown>,
  operation: ActivityOperation,
): Record<string, unknown> {
  return operation.reason ? { ...summary, reason: operation.reason } : summary;
}

/**
 * The sentence 05 "Sub-issues" gives an entry for a parent the bot cleared,
 * by the operation's `reason`.
 */
const PARENT_REMOVED: Record<string, string> = {
  LOOP: "Parent removed: it would have made a loop",
  DEPTH: "Parent removed: more than 8 levels",
};

/**
 * The sentence an entry shows for the bot rule that made it, or null when
 * the entry names no rule this module words. 05 words three: a parent
 * cleared for a loop or for depth ("Sub-issues"), and the automatic archive
 * ("Activity timeline"), which names the days and the status when the
 * summary carries them. The other reasons, such as `STATUS_DELETED`, have no
 * sentence in 05, so their entries read like a member's change.
 */
export function ruleText(entry: ActivityEntry): string | null {
  const reason = entry.summary.reason;
  if (typeof reason !== "string") return null;
  if (entry.type === "set_parent") return PARENT_REMOVED[reason] ?? null;
  if (entry.type === "archive" && reason === "AUTO_ARCHIVE") {
    const { days, status } = entry.summary;
    return typeof days === "number" && days > 0 && typeof status === "string"
      ? `Archived automatically after ${days} ${days === 1 ? "day" : "days"} in ${status}`
      : "Archived automatically";
  }
  return null;
}

/** Operations whose entry is visible move `issues.updated_at` (03 "Index tables"). */
export function movesUpdatedAt(entry: ActivityEntry | null): boolean {
  return entry !== null;
}

/** Content edits by one actor to one plan within this window show as one entry (07). */
export const PLAN_EDIT_WINDOW_MS = 5 * 60 * 1000;

export type PlanActivityOperation = {
  type: string;
  input: Record<string, unknown>;
  /** The operation changed the plan's title or body. */
  contentChanged: boolean;
  /** The operation is stored with an error, as an edit that lost after sync is. */
  failed?: boolean;
};

const PLAN_CONTENT_INPUTS = ["title", "body", "edits"] as const;

/**
 * The entries a plan operation adds to its issue's timeline (07 "Activity
 * on the issue"), in the order the reducer applies its parts. Comments and
 * replies add none. `plan_deleted` comes from the issue's `UNREGISTER_PLAN`
 * through `activityFor`.
 */
export function planActivityFor(
  operation: PlanActivityOperation,
): ActivityEntry[] {
  const { type, input } = operation;
  const entry = (
    type: string,
    summary: Record<string, unknown> = {},
  ): ActivityEntry => ({ type, family: "PLAN", summary });
  if (type === "INIT_PLAN")
    return operation.failed
      ? []
      : [entry("plan_created", { title: input.title })];
  if (type !== "UPDATE_PLAN") return [];
  if (operation.failed)
    return PLAN_CONTENT_INPUTS.some((key) => input[key] !== undefined)
      ? [entry("plan_edit_failed")]
      : [];
  const entries: ActivityEntry[] = [];
  const restoredFrom = input.restoredFromRevision;
  if (operation.contentChanged)
    entries.push(
      typeof restoredFrom === "number"
        ? entry("plan_revision_restored", { revision: restoredFrom })
        : entry("plan_edited"),
    );
  const resolved = Array.isArray(input.resolveCommentIds)
    ? input.resolveCommentIds.length
    : 0;
  if (resolved > 0)
    entries.push(entry("plan_comments_resolved", { count: resolved }));
  if (input.status === "ARCHIVED") entries.push(entry("plan_archived"));
  if (input.status === "ACTIVE") entries.push(entry("plan_restored"));
  if (input.reviewStatus === "READY" || input.reviewStatus === "DRAFT")
    entries.push(
      entry("plan_review_status_changed", { reviewStatus: input.reviewStatus }),
    );
  return entries;
}

/** The stored `activity.type` values whose family is not `FIELDS`, and prefixes that name one. */
export const ACTIVITY_TYPE_FAMILIES: Readonly<Record<string, ActivityFamily>> =
  {
    ...Object.fromEntries(
      Object.entries(FAMILY).map(([type, family]) => [snake(type), family]),
    ),
    issue_created: "CREATED",
    set_status: "STATUS",
    move_to_project: "MOVE",
    renumber: "MOVE",
    watch: "PEOPLE",
    unwatch: "PEOPLE",
    add_attachment: "ATTACHMENTS",
    remove_attachment: "ATTACHMENTS",
    apply_remote: "GITHUB",
    agent_finished: "PEOPLE",
    agent_working: "PEOPLE",
  };

const AGENT_VERBS: Record<string, string> = {
  set_agent: "started working on this",
  agent_working: "is working on this",
  agent_finished: "finished working on this",
  clear_agent: "cleared an agent session",
};

/**
 * The line of an agent entry (05 "Activity timeline"), such as "Claude Code
 * (for Alice) finished working on this · 0f3c91ab: Fixed the redirect" or
 * "… is working on this · 0f3c91ab: Writing tests" for an update, with
 * the short session id and the note when the entry has them. Null for an
 * entry that isn't an agent's.
 */
export function agentLine(entry: ActivityEntry, label: string): string | null {
  const verb = AGENT_VERBS[entry.type];
  if (!verb) return null;
  const { sessionId, note } = entry.summary;
  const session =
    typeof sessionId === "string" && sessionId ? ` · ${sessionId}` : "";
  const said = typeof note === "string" && note ? `: ${note}` : "";
  return `${label} ${verb}${session}${said}`;
}

export const ACTIVITY_TYPE_PREFIXES: readonly (readonly [
  string,
  ActivityFamily,
])[] = [
  ["plan_", "PLAN"],
  ["pull_request_", "LINKS"],
];

/** The family of a stored `activity.type`, for readers of the `activity` rows. */
export function familyOfType(type: string): ActivityFamily {
  const prefixed = ACTIVITY_TYPE_PREFIXES.find(([prefix]) =>
    type.startsWith(prefix),
  );
  return prefixed?.[1] ?? ACTIVITY_TYPE_FAMILIES[type] ?? "FIELDS";
}
