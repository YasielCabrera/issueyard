/**
 * The shared types of 03 "Shared types": enums and value types that more than
 * one model, the index or the UI names. Each model references the ones it
 * uses; a descriptor here is one GraphQL type in every model that uses it.
 */
import { ph } from "document-model";
import { CalendarDate, JSONText } from "../../scalars/index.js";

export const jsonText = (options?: { required?: boolean }) =>
  ph.scalar(JSONText, options);
export const calendarDate = (options?: { required?: boolean }) =>
  ph.scalar(CalendarDate, options);

export const StatusCategory = ph.enum("StatusCategory", {
  values: ["BACKLOG", "UNSTARTED", "STARTED", "COMPLETED", "CANCELED"],
});
export const CloseReason = ph.enum("CloseReason", {
  description: "Only on CANCELED statuses.",
  values: ["NOT_PLANNED", "DUPLICATE"],
});
export const Priority = ph.enum("Priority", {
  values: ["URGENT", "HIGH", "MEDIUM", "LOW", "NONE"],
});
export const RelationKind = ph.enum("RelationKind", {
  description: "Stored on the source ticket.",
  values: ["BLOCKS", "RELATES", "DUPLICATES"],
});
export const LinkKind = ph.enum("LinkKind", {
  values: ["PULL_REQUEST", "BRANCH", "ISSUE", "URL"],
});
export const LinkSource = ph.enum("LinkSource", {
  values: ["USER", "AGENT", "AUTOMATION"],
});
export const SyncMode = ph.enum("SyncMode", {
  values: ["OFF", "IMPORT", "TWO_WAY"],
});
export const IssueState = ph.enum("IssueState", { values: ["OPEN", "CLOSED"] });
export const Role = ph.enum("Role", {
  values: ["OWNER", "ADMIN", "MEMBER", "GUEST"],
});
export const ActorKind = ph.enum("ActorKind", {
  values: ["HUMAN", "AGENT", "BOT", "GITHUB"],
});
export const TicketSource = ph.enum("TicketSource", {
  values: ["NATIVE", "GITHUB"],
});
export const Tracking = ph.enum("Tracking", { values: ["TRACKED", "STOPPED"] });
export const StopReason = ph.enum("StopReason", {
  values: [
    "USER",
    "DELETED",
    "TRANSFERRED",
    "MISSING",
    "REPOSITORY_REMOVED",
    "DUPLICATE_LINK",
  ],
});
export const NumberState = ph.enum("NumberState", {
  description: "Allocator table and index rows (02 Allocator protocol).",
  values: ["ACTIVE", "MOVED_OUT", "DELETED"],
});
export const FormerNumberReason = ph.enum("FormerNumberReason", {
  values: ["MOVED", "DUPLICATE"],
});
export const AutomationReason = ph.enum("AutomationReason", {
  description: "Why the bot made a change (05 Operation inputs).",
  values: [
    "LOOP",
    "DEPTH",
    "PARENT_DELETED",
    "STATUS_DELETED",
    "CHILDREN_DONE",
    "PARENT_CLOSED",
    "PR_OPENED",
    "PR_MERGED",
    "AGENT_STARTED",
    "AUTO_ARCHIVE",
  ],
});
export const AgentAccess = ph.enum("AgentAccess", {
  values: ["READ_ONLY", "TICKETS"],
});
export const GitHubAuthKind = ph.enum("GitHubAuthKind", {
  values: ["APP_USER", "APP_INSTALLATION", "PERSONAL_TOKEN", "GH_CLI"],
});
export const ReviewStatus = ph.enum("ReviewStatus", {
  values: ["DRAFT", "READY"],
});
export const PlanStatus = ph.enum("PlanStatus", {
  values: ["ACTIVE", "ARCHIVED"],
});
export const InitiativeStatus = ph.enum("InitiativeStatus", {
  values: ["PROPOSED", "PLANNED", "ACTIVE", "COMPLETED", "CANCELED"],
});
export const Layout = ph.enum("Layout", {
  values: ["BOARD", "TABLE", "TIMELINE", "CALENDAR"],
});
export const ScopeKind = ph.enum("ScopeKind", {
  values: ["WORKSPACE", "PROJECT"],
});

export const Scope = ph.object("Scope", {
  fields: {
    kind: ph.ref(ScopeKind, { required: true }),
    projectId: ph.PHID(),
  },
});
export const ScopeInput = ph.input("ScopeInput", {
  fields: {
    kind: ph.ref(ScopeKind, { required: true }),
    projectId: ph.PHID(),
  },
});

/**
 * Who did something. Reducers copy `address` and `appKey` from the signer;
 * `ActorKind` is derived when reading (03 "Deriving ActorKind").
 */
export const Actor = ph.object("Actor", {
  fields: {
    address: ph.EthereumAddress(),
    appKey: ph.String(),
    label: ph.String(),
    githubLogin: ph.String(),
  },
});
export const ActorInput = ph.input("ActorInput", {
  fields: {
    address: ph.EthereumAddress(),
    appKey: ph.String(),
    label: ph.String(),
    githubLogin: ph.String(),
  },
});

export const Assignee = ph.object("Assignee", {
  fields: {
    address: ph.EthereumAddress(),
    githubLogin: ph.String(),
  },
});
export const AssigneeInput = ph.input("AssigneeInput", {
  fields: {
    address: ph.EthereumAddress(),
    githubLogin: ph.String(),
  },
});

/** Every operation input carries the operation time (03 "Operation catalog"). */
export const at = () => ph.DateTime({ required: true });

/** The placeholder `DateTime` that only an `INIT_*` replaces (03 Conventions). */
export const EPOCH = "1970-01-01T00:00:00.000Z";

/** The reducer of a declared operation that the Models lane has not written yet. */
export function notImplemented(): never {
  throw new Error("Not implemented");
}
