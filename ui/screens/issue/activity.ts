// The activity timeline of 05, from the issue's own operations. The index
// subgraph has no issue activity field before M5 (`activityFeed`), so the
// client replays the operations from INIT_ISSUE: each entry knows the value
// a field had before, which 05 says the history alone can't give, because
// the replay starts from the creation input.
import { ruleText } from "../../../packages/activity/src/index.js";
import {
  V1_AGENT_ROW_ID,
  applySetAgent,
  isSession,
  shortSessionId,
  type AgentSessionRow,
} from "../../../packages/agent-sessions/src/index.js";

/** A report that changes none of these on a working session adds no entry. */
const SESSION_FIELDS = ["note", "tool", "host", "cwd", "url"] as const;

export type Signer = { address?: string | null; appKey?: string | null };

export type Operation = {
  index: number;
  timestampUtcMs: string | number;
  error?: string | null;
  action: {
    id?: string;
    type: string;
    input: unknown;
    context?: {
      signer?: { user?: { address?: string }; app?: { key?: string } };
    };
  };
};

export type Family =
  | "created"
  | "comment"
  | "fields"
  | "status"
  | "people"
  | "agents"
  | "labels"
  | "relations"
  | "links"
  | "attachments"
  | "archive"
  | "move"
  | "plan"
  | "github";

/** One change, as words the timeline formats: `verb` is a string key suffix. */
export type Entry = {
  id: string;
  family: Family;
  /** For links, grouping is per kind. */
  groupKey: string;
  at: number;
  signer: Signer;
  verb: string;
  values: Record<string, string>;
  commentId?: string;
};

export type Names = {
  status: (id: string) => string;
  label: (id: string) => string;
  person: (assignee: {
    address?: string | null;
    githubLogin?: string | null;
  }) => string;
  issue: (id: string) => string;
  project: (id: string) => string;
  priority: (value: string) => string;
  date: (value: string) => string;
  /**
   * Whether the workspace's bot signed an operation. 05 reads a `reason` only
   * from the bot's operations; on anyone else's it is ignored.
   */
  isBot?: (signer: Signer) => boolean;
  /** The project's auto-archive days for a status, 0 when the rule is off. */
  autoArchiveDays?: (statusId: string) => number;
  /** Synced field names as words, joined: "title and labels". */
  list?: (fields: string[]) => string;
};

type Input = Record<string, unknown>;
const str = (value: unknown): string =>
  value == null
    ? ""
    : typeof value === "string"
      ? value
      : typeof value === "number" || typeof value === "boolean"
        ? String(value)
        : JSON.stringify(value);

/** An agent entry's session: its agent, its full id and the 8 characters the timeline shows. */
const agentValues = (session: {
  agentId: string;
  sessionId?: string | null;
}) => ({
  agentId: session.agentId,
  sessionId: session.sessionId ?? "",
  session: shortSessionId(session.sessionId) ?? "",
});

/** The verbs of agent entries (05 "Activity timeline"). */
export const AGENT_VERBS: ReadonlySet<string> = new Set([
  "agentStarted",
  "agentWorking",
  "agentFinished",
  "agentStopped",
]);

function signerOf(operation: Operation): Signer {
  const signer = operation.action.context?.signer;
  return {
    address: signer?.user?.address?.toLowerCase() ?? null,
    appKey: signer?.app?.key ?? null,
  };
}

const timeOf = (operation: Operation) =>
  typeof operation.timestampUtcMs === "number"
    ? operation.timestampUtcMs
    : Date.parse(operation.timestampUtcMs) || Number(operation.timestampUtcMs);

/**
 * The entries of an issue's operations, oldest first. Operations stored with
 * an error are left out (05: they show to their author under "changes that
 * didn't apply"), and so are the hidden types of 05's table.
 */
export function activityEntries(
  operations: readonly Operation[],
  names: Names,
): Entry[] {
  const entries: Entry[] = [];
  const fields: Input = {};
  let assignees: string[] = [];
  const relations = new Map<string, Input>();
  const attachments = new Map<string, string>();
  // The issue's sessions, replayed as the reducer keeps them, and the last
  // session of every row id, for a Clear of a row the cap dropped.
  let rows: AgentSessionRow[] = [];
  const named = new Map<string, AgentSessionRow>();
  let v1Agent: string | null = null;
  for (const operation of operations) {
    if (operation.error) continue;
    const input = (operation.action.input ?? {}) as Input;
    const base = {
      id: operation.action.id ?? `op-${operation.index}`,
      at: timeOf(operation),
      signer: signerOf(operation),
    };
    const push = (
      family: Family,
      verb: string,
      values: Record<string, string> = {},
      groupKey: string = family,
    ) => entries.push({ ...base, family, groupKey, verb, values });
    const field = (
      key: string,
      label: string,
      format: (v: unknown) => string,
    ) => {
      const before = fields[key];
      const after = input[key];
      fields[key] = after;
      if (str(before) === str(after)) return;
      if (after == null || after === "")
        push("fields", "cleared", { field: label });
      else push("fields", "set", { field: label, value: format(after) });
    };
    switch (operation.action.type) {
      case "INIT_ISSUE":
        Object.assign(fields, input);
        assignees = ((input.assignees as Input[] | undefined) ?? []).map((a) =>
          names.person(a),
        );
        push("created", "created");
        break;
      case "SET_TITLE":
        if (str(fields.title) !== str(input.title))
          push("fields", "renamed", {
            old: str(fields.title),
            new: str(input.title),
          });
        fields.title = input.title;
        break;
      case "SET_DESCRIPTION":
        push("fields", "description");
        break;
      case "SET_STATUS":
        if (str(fields.statusId) !== str(input.statusId))
          push("status", "moved", {
            from: names.status(str(fields.statusId)),
            to: names.status(str(input.statusId)),
          });
        fields.statusId = input.statusId;
        break;
      case "SET_PRIORITY":
        field("priority", "priority", (v) => names.priority(str(v)));
        break;
      case "SET_ESTIMATE":
        field("estimate", "estimate", str);
        break;
      case "SET_DATES":
        field("startDate", "start date", (v) => names.date(str(v)));
        field("dueDate", "due date", (v) => names.date(str(v)));
        break;
      case "SET_CYCLE":
        field("cycleId", "cycle", str);
        break;
      case "SET_INITIATIVE":
        field("initiativeId", "initiative", str);
        break;
      case "SET_PARENT": {
        const sentence = botReason(operation, names)
          ? ruleText({
              type: "set_parent",
              family: "FIELDS",
              summary: { reason: input.reason },
            })
          : null;
        if (sentence && str(fields.parentId) !== str(input.parentId)) {
          fields.parentId = input.parentId;
          push("fields", "rule", { text: sentence });
        } else field("parentId", "parent", (v) => names.issue(str(v)));
        break;
      }
      case "ADD_ASSIGNEE": {
        const who = names.person(input);
        if (assignees.includes(who)) break;
        assignees.push(who);
        const self =
          base.signer.address &&
          str(input.address).toLowerCase() === base.signer.address;
        push("people", self ? "selfAssigned" : "assigned", { who });
        break;
      }
      case "REMOVE_ASSIGNEE": {
        const who = names.person(input);
        if (!assignees.includes(who)) break;
        assignees = assignees.filter((a) => a !== who);
        push("people", "unassigned", { who });
        break;
      }
      case "SET_AGENT": {
        const agentId = str(input.agentId);
        const sessionId = str(input.sessionId) || null;
        const finish = input.state === "FINISHED";
        const before = rows.find((entry) =>
          isSession(entry, agentId, sessionId),
        );
        const was = before && { ...before };
        const result = applySetAgent(rows, {
          // Issue v1's SET_AGENT may have no id.
          id: str(input.id) || base.id,
          agentId,
          sessionId,
          state: finish ? "FINISHED" : null,
          note: str(input.note) || null,
          tool: str(input.tool) || null,
          host: str(input.host) || null,
          cwd: str(input.cwd) || null,
          url: str(input.url) || null,
          at: str(input.at),
        });
        if ("duplicateId" in result) break;
        rows = result.agents;
        const { row } = result;
        // As packages/activity: a finish that finished nothing, and a report
        // that changed nothing on a working session (the bridge's
        // keepalive), add no entry.
        const quiet = finish
          ? was?.state !== "WORKING"
          : was?.state === "WORKING" &&
            row?.state === "WORKING" &&
            SESSION_FIELDS.every(
              (field) => (was[field] ?? null) === (row[field] ?? null),
            );
        if (row) {
          named.set(row.id, { ...row });
          // Issue v1 keeps the agent of its latest SET_AGENT, which has no
          // session id; Issue v2 reads it as the session agent-v1.
          if (result.change !== "finished" && sessionId === null)
            v1Agent = row.id;
        }
        if (quiet) break;
        push(
          "agents",
          finish
            ? "agentFinished"
            : result.change === "working"
              ? "agentWorking"
              : "agentStarted",
          {
            ...agentValues(row ?? { agentId, sessionId }),
            note: str(input.note),
          },
        );
        break;
      }
      case "CLEAR_AGENT": {
        // Issue v1 clears its one agent, with no id or as agent-v1.
        const asked = str(input.id) || V1_AGENT_ROW_ID;
        const id =
          asked === V1_AGENT_ROW_ID && !named.has(asked)
            ? (v1Agent ?? asked)
            : asked;
        const session = named.get(id);
        rows = rows.filter((entry) => entry.id !== id);
        push("agents", "agentStopped", session ? agentValues(session) : {});
        break;
      }
      case "ADD_LABEL":
        push("labels", "labelAdded", {
          label: names.label(str(input.labelId)),
        });
        break;
      case "REMOVE_LABEL":
        push("labels", "labelRemoved", {
          label: names.label(str(input.labelId)),
        });
        break;
      case "ADD_RELATION":
        relations.set(str(input.id), input);
        push("relations", `relation.${str(input.kind)}`, {
          issue: names.issue(str(input.targetIssueId)),
        });
        break;
      case "REMOVE_RELATION": {
        const relation = relations.get(str(input.id));
        if (!relation) break;
        relations.delete(str(input.id));
        push("relations", "relationRemoved", {
          issue: names.issue(str(relation.targetIssueId)),
        });
        break;
      }
      case "ADD_LINK":
        push(
          "links",
          "linked",
          {
            link: str(input.key),
            kind: str(input.kind),
            url: str(input.url),
          },
          `links:${str(input.kind)}`,
        );
        break;
      case "REMOVE_LINK":
        push("links", "unlinked", {}, "links");
        break;
      case "ADD_COMMENT":
        entries.push({
          ...base,
          family: "comment",
          groupKey: "comment",
          verb: "comment",
          values: {},
          commentId: str(input.id),
        });
        break;
      case "ADD_ATTACHMENT":
        attachments.set(str(input.id), str(input.name));
        push("attachments", "attached", { name: str(input.name) });
        break;
      case "REMOVE_ATTACHMENT": {
        const name = attachments.get(str(input.id));
        if (name === undefined) break;
        push("attachments", "removedAttachment", { name });
        break;
      }
      case "ARCHIVE": {
        const statusId = str(fields.statusId);
        const sentence = botReason(operation, names)
          ? ruleText({
              type: "archive",
              family: "ARCHIVE",
              summary: {
                reason: input.reason,
                days: names.autoArchiveDays?.(statusId) ?? 0,
                status: names.status(statusId),
              },
            })
          : null;
        if (sentence) push("archive", "rule", { text: sentence });
        else push("archive", "archived");
        break;
      }
      case "RESTORE":
        push("archive", "restored");
        break;
      case "APPLY_REMOTE": {
        // 08 "Activity entries": "GitHub: title and labels changed", naming
        // no GitHub user. A guarded field counts when its guard held.
        const guard = (key: string, field: string, value: string) => {
          const change = input[key] as Input | undefined;
          if (!change || str(fields[field]) !== str(change[value]))
            return false;
          fields[field] = key === "title" ? change.value : change.statusId;
          return true;
        };
        const changed = [
          guard("title", "title", "ifLocal") ? "title" : null,
          input.description ? "description" : null,
          guard("status", "statusId", "ifStatusId") ? "status" : null,
          (input.addLabelIds as unknown[] | undefined)?.length ||
          (input.removeLabelIds as unknown[] | undefined)?.length
            ? "labels"
            : null,
          (input.addAssignees as unknown[] | undefined)?.length ||
          (input.removeAssignees as unknown[] | undefined)?.length
            ? "assignees"
            : null,
        ].filter((field): field is string => field !== null);
        if (changed.length)
          push("github", "githubChanged", {
            fields: names.list?.(changed) ?? changed.join(", "),
          });
        break;
      }
      case "MOVE_TO_PROJECT":
        push("move", "movedProject", {
          project: names.project(str(input.projectId)),
        });
        fields.statusId = input.statusId;
        break;
      default:
        break;
    }
  }
  return entries;
}

/** The operation's `reason` when the workspace's bot signed it, else null. */
function botReason(operation: Operation, names: Names): string | null {
  const reason = (operation.action.input as Input | null)?.reason;
  if (typeof reason !== "string" || !names.isBot?.(signerOf(operation)))
    return null;
  return reason;
}

export type Row =
  | { kind: "single"; entry: Entry }
  | { kind: "group"; entries: Entry[]; families: Family[] };

const FIVE_MINUTES = 5 * 60_000;
const THIRTY_MINUTES = 30 * 60_000;
const sameActor = (a: Signer, b: Signer) =>
  a.address === b.address && a.appKey === b.appKey;

/**
 * 05 "Grouping": consecutive entries of one family by one actor merge while
 * each gap is at most 5 minutes and the run spans at most 30. Creation and
 * comments never merge.
 */
export function groupEntries(entries: readonly Entry[]): Row[] {
  const rows: Row[] = [];
  let run: Entry[] = [];
  const flush = () => {
    if (run.length === 1) rows.push({ kind: "single", entry: run[0] });
    else if (run.length > 1)
      rows.push({
        kind: "group",
        entries: run,
        families: [...new Set(run.map((e) => e.family))],
      });
    run = [];
  };
  for (const entry of entries) {
    const last = run.at(-1);
    const merges =
      last !== undefined &&
      entry.family !== "comment" &&
      entry.family !== "created" &&
      entry.groupKey === last.groupKey &&
      sameActor(entry.signer, last.signer) &&
      entry.at - last.at <= FIVE_MINUTES &&
      entry.at - run[0].at <= THIRTY_MINUTES;
    if (!merges) flush();
    run.push(entry);
  }
  flush();
  return rows;
}

export type Folded = {
  shown: Row[];
  hidden: Row[];
  hiddenComments: number;
  foldAfter: number;
};

/** 05 "Folding": the first row and the 8 newest; at least 4 hidden rows fold. */
export function foldRows(rows: readonly Row[]): Folded {
  const hiddenCount = rows.length - 9;
  if (hiddenCount < 4)
    return { shown: [...rows], hidden: [], hiddenComments: 0, foldAfter: -1 };
  const hidden = rows.slice(1, rows.length - 8);
  const hiddenComments = hidden.filter(
    (r) => r.kind === "single" && r.entry.family === "comment",
  ).length;
  return {
    shown: [rows[0], ...rows.slice(rows.length - 8)],
    hidden,
    hiddenComments,
    foldAfter: 0,
  };
}
