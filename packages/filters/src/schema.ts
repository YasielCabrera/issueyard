/**
 * The filter schema of 06 "Filter schema": one filter set, as stored in
 * `view.filters`, sent in `TicketQuery.filters`, kept in a dashboard
 * widget's `filters`, and matched by the client for local overlays.
 */

export const FILTER_VERSION = 1;

/** The kind of a field decides its operators and the shape of its values. */
export type FieldKind = "set" | "boolean" | "number" | "date" | "text";

export const OPERATORS = {
  set: ["is", "is_not"],
  boolean: ["is"],
  number: ["is", "is_not", "gte", "lte", "is_set", "is_not_set"],
  date: ["before", "after", "on", "is_set", "is_not_set"],
  text: ["contains", "not_contains"],
} as const satisfies Record<FieldKind, readonly string[]>;

export type Operator<K extends FieldKind = FieldKind> =
  (typeof OPERATORS)[K][number];

/** Where a field is offered: always, in one scope, or with a project feature on. */
export type Availability =
  | "always"
  | "workspace-scope"
  | "cycles"
  | "initiatives"
  | "sub-tickets"
  | "estimates";

export const FIELDS = {
  project: { kind: "set", available: "workspace-scope" },
  status: { kind: "set", available: "always" },
  statusCategory: { kind: "set", available: "always" },
  priority: { kind: "set", available: "always" },
  assignee: { kind: "set", available: "always" },
  agent: { kind: "set", available: "always" },
  creator: { kind: "set", available: "always" },
  labels: { kind: "set", available: "always" },
  cycle: { kind: "set", available: "cycles" },
  initiative: { kind: "set", available: "initiatives" },
  parent: { kind: "set", available: "sub-tickets" },
  blocked: { kind: "boolean", available: "always" },
  source: { kind: "set", available: "always" },
  githubRepo: { kind: "set", available: "always" },
  githubState: { kind: "set", available: "always" },
  syncConflict: { kind: "boolean", available: "always" },
  link: { kind: "set", available: "always" },
  prState: { kind: "set", available: "always" },
  plan: { kind: "set", available: "always" },
  estimate: { kind: "number", available: "estimates" },
  startDate: { kind: "date", available: "always" },
  dueDate: { kind: "date", available: "always" },
  created: { kind: "date", available: "always" },
  updated: { kind: "date", available: "always" },
  completed: { kind: "date", available: "always" },
  title: { kind: "text", available: "always" },
} as const satisfies Record<
  string,
  { kind: FieldKind; available: Availability }
>;

export type FilterField = keyof typeof FIELDS;
export type KindOf<F extends FilterField> = (typeof FIELDS)[F]["kind"];

/** Fields whose ticket can hold several values; "has" means at least one. */
export const MULTI_VALUED: readonly FilterField[] = [
  "assignee",
  "labels",
  "link",
  "prState",
];

type StatusCategory =
  | "BACKLOG"
  | "UNSTARTED"
  | "STARTED"
  | "COMPLETED"
  | "CANCELED";
type Priority = "URGENT" | "HIGH" | "MEDIUM" | "LOW" | "NONE";

/**
 * `YYYY-MM-DD`, or a day relative to the viewer's local date: `today`,
 * `today+N`, `today-N`.
 */
export type DateValue = string;

/**
 * The values each field accepts. `null` stands for "no value" and combines
 * with other values. A string the type can't narrow, such as an id or an
 * address, is `string`.
 */
export type FieldValues = {
  /** Project PHID. */
  project: string;
  /** Project scope: a status id. Workspace scope: a merge key, `"STARTED:in review"`. */
  status: string | null;
  statusCategory: StatusCategory;
  priority: Priority;
  /** An address, `"gh:<login>"`, `"me"`, or `null` for no assignee. */
  assignee: string | null;
  /** An agent `OID`, `"mine"`, or `null`. */
  agent: string | null;
  /** An address, `"me"`, `"agent"` or `"github"`. */
  creator: string;
  /** Project scope: a label id. Workspace scope: `"name:<lowercased name>"`. `null` = no labels. */
  labels: string | null;
  /** A cycle id, `"status:ACTIVE"`, `"status:UPCOMING"`, or `null`. */
  cycle: string | null;
  /** An initiative PHID, `"status:ACTIVE"`, `"status:PLANNED"`, `"status:PROPOSED"`, or `null`. */
  initiative: string | null;
  /** A ticket PHID, or `null` for top-level tickets only. */
  parent: string | null;
  blocked: boolean;
  source: "NATIVE" | "GITHUB";
  /** `"owner/name"`, lowercase. */
  githubRepo: string;
  githubState: "OPEN" | "CLOSED";
  syncConflict: boolean;
  link: "PULL_REQUEST" | "BRANCH" | "GITHUB_ISSUE" | "URL";
  prState: "open" | "draft" | "merged" | "closed";
  plan: "none" | "DRAFT" | "READY";
  estimate: number;
  startDate: DateValue;
  dueDate: DateValue;
  created: DateValue;
  updated: DateValue;
  completed: DateValue;
  title: string;
};

/** One condition. `id` is client-generated and unique within its set. */
export type FilterCondition = {
  [F in FilterField]: {
    id: string;
    field: F;
    op: Operator<KindOf<F>>;
    values: FieldValues[F][];
  };
}[FilterField];

export type FilterSet = {
  version: typeof FILTER_VERSION;
  match: "all" | "any";
  conditions: FilterCondition[];
};

export const EMPTY_FILTER_SET: FilterSet = {
  version: FILTER_VERSION,
  match: "all",
  conditions: [],
};
