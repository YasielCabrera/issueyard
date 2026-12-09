/**
 * The three-way merge of one GitHub issue version against `SyncBase` (08 "Three-way
 * merge", "Applying a GitHub issue"). Pure: it reads the ticket, the GitHub issue and the
 * project and answers what to dispatch. The inbound run and the outbound
 * push's pre-read both call it.
 */
import { generateId } from "document-model";
import {
  descriptionHash,
  parse,
  remoteBodyHash,
  type BodyContext,
} from "./body.js";

export type GitHubIssueState = "OPEN" | "CLOSED";
export type SyncMode = "OFF" | "IMPORT" | "TWO_WAY";

export type SyncBase = {
  title: string;
  bodyHash: string;
  labels: string[];
  assignees: string[];
  state: GitHubIssueState;
};

export type Assignee = {
  address?: string | null;
  githubLogin?: string | null;
};

export type ConflictRemote = {
  title?: string;
  description?: string;
  bodyHash?: string;
};

export type StatusInfo = {
  id: string;
  category: string;
  isDefault: boolean;
  closeReason?: string | null;
};

export type ProjectLabel = { id: string; name: string };

/** A member's GitHub identity, as `SET_MEMBER_GITHUB` recorded it. */
export type MemberLogin = {
  address: string;
  githubLogin: string | null;
  githubUserId: number | null;
};

/** One version of a GitHub issue, as the GitHub issues list or `GET` returns it. */
export type RemoteGitHubIssue = {
  title: string;
  body: string | null;
  labels: { name: string; color?: string | null }[];
  assignees: { login: string; id?: number | null }[];
  state: "open" | "closed";
  stateReason: string | null;
  updatedAt: string;
};

export type LocalTicket = {
  title: string;
  description: string;
  descriptionRevisionId: string;
  statusId: string;
  labelIds: string[];
  assignees: Assignee[];
  github: {
    base: SyncBase;
    conflict: { fields: string[]; remote: ConflictRemote } | null;
    remoteUpdatedAt: string;
    state: GitHubIssueState;
    stateReason: string | null;
  };
};

export type MergeContext = {
  mode: SyncMode;
  labels: ProjectLabel[];
  statuses: StatusInfo[];
  members: MemberLogin[];
  body: BodyContext;
  /** `seenUpdatedAt` from the cursor table. */
  seenUpdatedAt: string | null;
};

export type SetConflict = {
  fields: string[];
  remote: ConflictRemote;
};

/** `APPLY_REMOTE` without `at`, `remoteUpdatedAt` and the status sort key, which the caller adds. */
export type ApplyRemote = {
  state: GitHubIssueState;
  stateReason: string | null;
  title?: { value: string; ifLocal: string };
  description?: { value: string; ifRevisionId: string; revisionId: string };
  status?: { statusId: string; ifStatusId: string };
  addLabelIds: string[];
  removeLabelIds: string[];
  addAssignees: Assignee[];
  removeAssignees: Assignee[];
  base: SyncBase;
};

export type MergeOutcome =
  /** An overlap read, our own push echoed, or a version already merged. */
  | { kind: "skip" }
  /** GitHub carries labels the project lacks; create them, then merge again. */
  | { kind: "labels"; create: { name: string; color: string }[] }
  /** Nothing to dispatch: only `seenUpdatedAt` moves. */
  | { kind: "seen" }
  | { kind: "dispatch"; setConflict?: SetConflict; applyRemote?: ApplyRemote };

const ASSIGNEE_MAX = 10;
const CLOSED = new Set(["COMPLETED", "CANCELED"]);
const lower = (value: string) => value.toLowerCase();

export function githubIssueStateOf(remote: {
  state: string;
}): GitHubIssueState {
  return remote.state === "closed" ? "CLOSED" : "OPEN";
}

/** The later of the ticket's `remoteUpdatedAt` and the cursor's `seenUpdatedAt` (08). */
export function knownAt(
  remoteUpdatedAt: string | null,
  seenUpdatedAt: string | null,
): string | null {
  if (!remoteUpdatedAt) return seenUpdatedAt;
  if (!seenUpdatedAt) return remoteUpdatedAt;
  return Date.parse(seenUpdatedAt) > Date.parse(remoteUpdatedAt)
    ? seenUpdatedAt
    : remoteUpdatedAt;
}

/** Where a closed or reopened GitHub issue lands (08 "GitHub state to status"). */
export function statusForRemote(
  remote: { state: string; stateReason: string | null },
  statuses: StatusInfo[],
  currentStatusId: string | null,
): string | null {
  const current = statuses.find((status) => status.id === currentStatusId);
  const open = !current || !CLOSED.has(current.category);
  const defaultOf = (category: string) =>
    statuses.find((s) => s.category === category && s.isDefault)?.id ??
    statuses.find((s) => s.category === category)?.id ??
    null;
  if (remote.state === "open")
    return open ? currentStatusId : defaultOf("UNSTARTED");
  if (!open) return currentStatusId;
  const canceled = statuses.filter((s) => s.category === "CANCELED");
  const notPlanned = () => {
    const fallback = defaultOf("CANCELED");
    const chosen = canceled.find((s) => s.id === fallback);
    if (chosen && (!chosen.closeReason || chosen.closeReason === "NOT_PLANNED"))
      return chosen.id;
    return (
      canceled.find((s) => s.closeReason === "NOT_PLANNED")?.id ?? fallback
    );
  };
  if (remote.stateReason === "not_planned") return notPlanned();
  if (remote.stateReason === "duplicate")
    return (
      canceled.find((s) => s.closeReason === "DUPLICATE")?.id ?? notPlanned()
    );
  return defaultOf("COMPLETED");
}

/** The GitHub issue state a status stands for: closed categories are `CLOSED`. */
export function stateOfStatus(
  statusId: string,
  statuses: StatusInfo[],
): GitHubIssueState {
  const status = statuses.find((s) => s.id === statusId);
  return status && CLOSED.has(status.category) ? "CLOSED" : "OPEN";
}

/** A GitHub assignee as the ticket stores it: the mapped member, else the login (08). */
export function assigneeFor(
  login: { login: string; id?: number | null },
  members: MemberLogin[],
): Assignee {
  const member =
    (login.id != null &&
      members.find(
        (m) => m.githubUserId != null && m.githubUserId === login.id,
      )) ||
    members.find(
      (m) => m.githubLogin && lower(m.githubLogin) === lower(login.login),
    );
  return member ? { address: member.address } : { githubLogin: login.login };
}

/** The GitHub login a local assignee pushes as, or null for a local-only one. */
export function loginOfAssignee(
  assignee: Assignee,
  members: MemberLogin[],
): string | null {
  if (assignee.githubLogin) return assignee.githubLogin;
  if (!assignee.address) return null;
  return (
    members.find((m) => lower(m.address) === lower(assignee.address!))
      ?.githubLogin ?? null
  );
}

/**
 * Set merge: (B ∪ added in L ∪ added in R) − removed in L − removed in R,
 * comparing names without case. Order: base, then local additions, then
 * remote additions.
 */
export function setMerge(
  base: readonly string[],
  local: readonly string[],
  remote: readonly string[],
): string[] {
  const has = (list: readonly string[], value: string) =>
    list.some((item) => lower(item) === lower(value));
  const removed = (value: string) =>
    (has(base, value) && !has(local, value)) ||
    (has(base, value) && !has(remote, value));
  const out: string[] = [];
  for (const value of [...base, ...local, ...remote])
    if (!has(out, value) && !removed(value)) out.push(value);
  return out;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return (
    a.length === b.length &&
    a.every((item) => b.some((other) => lower(other) === lower(item)))
  );
}

type TextResult = "same" | "apply" | "push" | "base" | "conflict";

function mergeText(local: string, base: string, remote: string): TextResult {
  if (local === base && remote === base) return "same";
  if (local === base) return "apply";
  if (remote === base) return "push";
  if (local === remote) return "base";
  return "conflict";
}

/**
 * Merges one GitHub issue version into the ticket. The skip rule comes first:
 * an older `updated_at` than the ticket has accounted for is an overlap
 * read, and an equal one whose values match `base` (and any conflicted
 * field's `conflict.remote`) is our own push or a version already merged.
 */
export function merge(
  ticket: LocalTicket,
  remote: RemoteGitHubIssue,
  context: MergeContext,
): MergeOutcome {
  const { github } = ticket;
  const conflict = github.conflict;
  const conflicted = new Set(conflict?.fields ?? []);
  const remoteHash = remoteBodyHash(remote.body, context.body);
  const remoteState = githubIssueStateOf(remote);
  const remoteLabels = remote.labels.map((label) => label.name);
  const remoteLogins = remote.assignees.map((assignee) => assignee.login);

  const known = knownAt(github.remoteUpdatedAt, context.seenUpdatedAt);
  if (known) {
    const updated = Date.parse(remote.updatedAt);
    if (updated < Date.parse(known)) return { kind: "skip" };
    if (updated === Date.parse(known)) {
      const titleSeen = conflicted.has("title")
        ? conflict!.remote.title === remote.title
        : github.base.title === remote.title;
      const bodySeen = conflicted.has("description")
        ? conflict!.remote.bodyHash === remoteHash
        : github.base.bodyHash === remoteHash;
      if (
        titleSeen &&
        bodySeen &&
        sameSet(github.base.labels, remoteLabels) &&
        sameSet(github.base.assignees, remoteLogins) &&
        github.base.state === remoteState &&
        github.stateReason === remote.stateReason
      )
        return { kind: "skip" };
    }
  }

  const missing = remote.labels.filter(
    (label) =>
      !context.labels.some((known) => lower(known.name) === lower(label.name)),
  );
  if (missing.length)
    return {
      kind: "labels",
      create: missing.map((label) => ({
        name: label.name,
        color: `#${(label.color || "ededed").replace(/^#/, "")}`,
      })),
    };

  const importMode = context.mode === "IMPORT";
  const nextConflict: SetConflict = { fields: [], remote: {} };
  const apply: ApplyRemote = {
    state: remoteState,
    stateReason: remote.stateReason,
    addLabelIds: [],
    removeLabelIds: [],
    addAssignees: [],
    removeAssignees: [],
    base: { ...github.base },
  };

  // Title.
  if (conflicted.has("title")) {
    nextConflict.fields.push("title");
    nextConflict.remote.title = remote.title;
  } else {
    const result = mergeText(ticket.title, github.base.title, remote.title);
    if (result === "conflict" && !importMode) {
      nextConflict.fields.push("title");
      nextConflict.remote.title = remote.title;
    } else {
      apply.base.title = remote.title;
      if (result === "apply" || result === "conflict")
        apply.title = { value: remote.title, ifLocal: ticket.title };
    }
  }

  // Description, compared through the hash form.
  const localHash = descriptionHash(ticket.description, context.body);
  const remoteDescription = () => parse(remote.body, context.body);
  if (conflicted.has("description")) {
    nextConflict.fields.push("description");
    nextConflict.remote.description =
      conflict!.remote.bodyHash === remoteHash
        ? conflict!.remote.description
        : remoteDescription();
    nextConflict.remote.bodyHash = remoteHash;
  } else {
    const result = mergeText(localHash, github.base.bodyHash, remoteHash);
    if (result === "conflict" && !importMode) {
      nextConflict.fields.push("description");
      nextConflict.remote.description = remoteDescription();
      nextConflict.remote.bodyHash = remoteHash;
    } else {
      apply.base.bodyHash = remoteHash;
      if (result === "apply" || result === "conflict")
        apply.description = {
          value: remoteDescription(),
          ifRevisionId: ticket.descriptionRevisionId,
          revisionId: generateId(),
        };
    }
  }

  // Labels, by name.
  const localLabels = ticket.labelIds.flatMap((id) => {
    const label = context.labels.find((item) => item.id === id);
    return label ? [label.name] : [];
  });
  const labels = setMerge(github.base.labels, localLabels, remoteLabels);
  const idOf = (name: string) =>
    context.labels.find((label) => lower(label.name) === lower(name))?.id;
  const resultIds = labels.flatMap((name) => idOf(name) ?? []);
  apply.addLabelIds = resultIds.filter((id) => !ticket.labelIds.includes(id));
  apply.removeLabelIds = ticket.labelIds.filter(
    (id) =>
      !resultIds.includes(id) &&
      context.labels.some((label) => label.id === id),
  );
  apply.base.labels = remoteLabels;

  // Assignees, by login; local ones without a login stay out of the merge.
  const localWithLogin = ticket.assignees.flatMap((assignee) => {
    const login = loginOfAssignee(assignee, context.members);
    return login ? [{ assignee, login }] : [];
  });
  const localOnly = ticket.assignees.length - localWithLogin.length;
  const localLogins = localWithLogin.map((item) => item.login);
  let logins = setMerge(github.base.assignees, localLogins, remoteLogins);
  const remoteOnly = remoteLogins.filter(
    (login) => !localLogins.some((item) => lower(item) === lower(login)),
  );
  for (const login of [...remoteOnly].reverse()) {
    if (logins.length + localOnly <= ASSIGNEE_MAX) break;
    logins = logins.filter((item) => lower(item) !== lower(login));
  }
  apply.addAssignees = logins
    .filter(
      (login) => !localLogins.some((item) => lower(item) === lower(login)),
    )
    .map((login) =>
      assigneeFor(
        remote.assignees.find((item) => lower(item.login) === lower(login)) ?? {
          login,
        },
        context.members,
      ),
    );
  apply.removeAssignees = localWithLogin
    .filter(
      (item) => !logins.some((login) => lower(login) === lower(item.login)),
    )
    .map((item) => item.assignee);
  apply.base.assignees = remoteLogins;

  // State: apply GitHub's side when the ticket hasn't moved across the line.
  const localState = stateOfStatus(ticket.statusId, context.statuses);
  if (localState === github.base.state && remoteState !== github.base.state) {
    const statusId = statusForRemote(remote, context.statuses, ticket.statusId);
    if (statusId && statusId !== ticket.statusId)
      apply.status = { statusId, ifStatusId: ticket.statusId };
  }
  apply.base.state = remoteState;

  const conflictChanged =
    nextConflict.fields.length > 0 && !sameConflict(conflict, nextConflict);
  const baseChanged =
    apply.base.title !== github.base.title ||
    apply.base.bodyHash !== github.base.bodyHash ||
    !sameList(apply.base.labels, github.base.labels) ||
    !sameList(apply.base.assignees, github.base.assignees) ||
    apply.base.state !== github.base.state;
  const applies =
    !!apply.title ||
    !!apply.description ||
    !!apply.status ||
    apply.addLabelIds.length > 0 ||
    apply.removeLabelIds.length > 0 ||
    apply.addAssignees.length > 0 ||
    apply.removeAssignees.length > 0 ||
    baseChanged ||
    github.state !== remoteState ||
    github.stateReason !== remote.stateReason;
  if (!conflictChanged && !applies) return { kind: "seen" };
  return {
    kind: "dispatch",
    ...(conflictChanged ? { setConflict: nextConflict } : {}),
    ...(applies ? { applyRemote: apply } : {}),
  };
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

function sameConflict(
  current: { fields: string[]; remote: ConflictRemote } | null,
  next: SetConflict,
): boolean {
  if (!current) return false;
  return (
    sameSet(current.fields, next.fields) &&
    (current.remote.title ?? null) === (next.remote.title ?? null) &&
    (current.remote.bodyHash ?? null) === (next.remote.bodyHash ?? null)
  );
}
