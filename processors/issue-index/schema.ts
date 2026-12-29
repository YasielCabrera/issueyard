import type { ColumnType } from "kysely";

export type Generated<T> =
  T extends ColumnType<infer S, infer I, infer U>
    ? ColumnType<S, I | undefined, U>
    : ColumnType<T, T | undefined, T>;

export type Int8 = ColumnType<
  string,
  bigint | number | string,
  bigint | number | string
>;

export type Json = JsonValue;

export type JsonArray = JsonValue[];

export type JsonObject = {
  [K in string]?: JsonValue;
};

export type JsonPrimitive = boolean | number | string | null;

export type JsonValue = JsonArray | JsonObject | JsonPrimitive;

export type Timestamp = ColumnType<Date, Date | string, Date | string>;

export interface ActivityTable {
  actor_address: string | null;
  actor_kind: string;
  actor_label: string | null;
  agent_call_id: string | null;
  agent_id: string | null;
  at: Timestamp;
  drive_id: string;
  id: string;
  operation_id: string;
  plan_id: string | null;
  summary: Json;
  issue_id: string;
  type: string;
}

export interface CyclesTable {
  completed_at: Timestamp | null;
  drive_id: string;
  end_date: string;
  id: string;
  name: string;
  project_id: string;
  start_date: string;
}

export interface DocumentFlagsTable {
  at: Timestamp;
  document_id: string;
  document_type: string;
  drive_id: string;
  operation_id: string;
  reason: string;
  signer_address: string | null;
  signer_app_key: string | null;
}

export interface IndexChangesTable {
  at: Timestamp;
  drive_id: string;
  entity_id: string;
  kind: string;
  project_id: string | null;
  seq: Generated<Int8>;
}

export interface IndexErrorsTable {
  at: Timestamp;
  document_id: string;
  drive_id: string;
  error: string;
  operation_id: string;
}

export interface InitiativeProjectsTable {
  drive_id: string;
  initiative_id: string;
  project_id: string;
}

export interface InitiativesTable {
  created_at: Timestamp;
  drive_id: string;
  head_operation_index: number;
  id: string;
  owner: string | null;
  priority: string;
  start_date: string | null;
  status: string;
  target_date: string | null;
  title: string;
  workspace_id: string;
}

export interface LabelsTable {
  color: string;
  drive_id: string;
  group_id: string | null;
  id: string;
  name: string;
  project_id: string;
}

export interface MembersTable {
  address: string;
  avatar_url: string | null;
  display_name: string | null;
  drive_id: string;
  github_login: string | null;
  handle: string;
  workspace_id: string;
}

export interface ProjectsTable {
  archived_at: Timestamp | null;
  drive_id: string;
  features: Json;
  head_operation_index: number;
  id: string;
  key: string;
  name: string;
  restricted: boolean;
  workspace_id: string;
}

export interface StatusesTable {
  category: string;
  color: string;
  drive_id: string;
  id: string;
  is_default: boolean;
  name: string;
  position: number;
  project_id: string;
}

export interface StatusHistoryTable {
  category: string;
  drive_id: string;
  entered_at: Timestamp;
  left_at: Timestamp | null;
  status_id: string;
  issue_id: string;
}

export interface IssueCyclesTable {
  cycle_id: string;
  drive_id: string;
  entered_at: Timestamp;
  left_at: Timestamp | null;
  issue_id: string;
}

export interface IssueAssigneesTable {
  address: string | null;
  drive_id: string;
  github_login: string | null;
  position: number;
  issue_id: string;
}

export interface IssueKeysTable {
  assigned_at: Timestamp;
  drive_id: string;
  number: number;
  project_id: string;
  state: string;
  issue_id: string;
}

export interface IssueLabelsTable {
  drive_id: string;
  label_id: string;
  issue_id: string;
}

export interface IssueLinksTable {
  drive_id: string;
  key: string;
  kind: string;
  state: string | null;
  issue_id: string;
}

export interface IssueRelationsTable {
  drive_id: string;
  id: string;
  kind: string;
  target_issue_id: string;
  issue_id: string;
}

export interface IssuesTable {
  agent_id: string | null;
  /** The sessions as the last operation left them, for the next one's activity. */
  agent_sessions: Json | null;
  /** When the working session that reported last did so (05 "Agent sessions"). */
  agent_updated_at: Timestamp | null;
  archived_at: Timestamp | null;
  comment_count: number;
  created_at: Timestamp;
  created_by: string | null;
  created_by_kind: string;
  cycle_id: string | null;
  drive_id: string;
  due_date: string | null;
  estimate: number | null;
  github_number: number | null;
  github_repo: string | null;
  github_state: string | null;
  has_conflict: boolean;
  head_operation_index: number;
  id: string;
  initiative_id: string | null;
  key: string | null;
  number: number | null;
  open_plan_comment_count: number;
  parent_id: string | null;
  plan_count: number;
  priority: string;
  project_id: string;
  search: string | null;
  sort_key: string;
  source: string;
  start_date: string | null;
  status_category: string;
  status_id: string;
  title: string;
  updated_at: Timestamp;
}

export interface IssueSearchTextTable {
  comment_text: string;
  description: string;
  drive_id: string;
  issue_id: string;
  title: string;
}

export interface IssueWatchersTable {
  address: string;
  drive_id: string;
  subscribed: boolean;
  issue_id: string;
}

export interface AgentsTable {
  access: string;
  agent_id: string;
  app_key: string;
  drive_id: string;
  label: string;
  on_behalf_of: string;
  revoked_at: Timestamp | null;
  workspace_id: string;
}

export interface PlanAttachmentsTable {
  attachment_id: string;
  drive_id: string;
  plan_id: string;
  issue_id: string;
}

export interface PlanRevisionsTable {
  actor_address: string | null;
  actor_kind: string;
  agent_id: string | null;
  at: Timestamp;
  body: string;
  drive_id: string;
  operation_id: string;
  plan_id: string;
  restored_from: number | null;
  revision: number;
  revision_id: string;
  title: string;
}

export interface PlansTable {
  drive_id: string;
  head_operation_index: number;
  id: string;
  number: number | null;
  open_comment_count: number;
  review_status: string;
  revision: number;
  status: string;
  issue_id: string;
  title: string;
  updated_at: Timestamp;
}

export interface WorkspacesTable {
  bot_addresses: Json;
  bot_app_key: string;
  drive_id: string;
  former_bot_keys: Json;
  head_operation_index: number;
  id: string;
  name: string;
  rosters: Json;
  slug: string;
}

export interface DB {
  activity: ActivityTable;
  agents: AgentsTable;
  cycles: CyclesTable;
  document_flags: DocumentFlagsTable;
  index_changes: IndexChangesTable;
  index_errors: IndexErrorsTable;
  index_waiting: {
    drive_id: string;
    document_id: string;
    operation_index: number;
    entry: string;
  };
  initiative_projects: InitiativeProjectsTable;
  initiatives: InitiativesTable;
  labels: LabelsTable;
  members: MembersTable;
  plan_attachments: PlanAttachmentsTable;
  plan_revisions: PlanRevisionsTable;
  plans: PlansTable;
  projects: ProjectsTable;
  status_history: StatusHistoryTable;
  statuses: StatusesTable;
  issue_assignees: IssueAssigneesTable;
  issue_cycles: IssueCyclesTable;
  issue_keys: IssueKeysTable;
  issue_labels: IssueLabelsTable;
  issue_links: IssueLinksTable;
  issue_relations: IssueRelationsTable;
  issue_search_text: IssueSearchTextTable;
  issue_watchers: IssueWatchersTable;
  issues: IssuesTable;
  workspaces: WorkspacesTable;
}
