import type { ColumnType } from "kysely";

export type Json = Record<string, unknown>;
export type Timestamp = ColumnType<Date, Date | string, Date | string>;

/** The `notifications` row of 03 "Index tables", plus the `drive_id` of its source document. */
export interface NotificationsTable {
  id: string;
  workspace_id: string;
  drive_id: string;
  address: string;
  project_id: string | null;
  issue_id: string | null;
  plan_id: string | null;
  comment_id: string | null;
  type: string;
  actor_kind: string;
  actor_address: string | null;
  agent_id: string | null;
  actor_label: string | null;
  source_operation_id: string;
  payload: Json;
  read_at: Timestamp | null;
  snoozed_until: Timestamp | null;
  deleted_at: Timestamp | null;
  created_at: Timestamp;
}

/** What the notifier last saw of an issue, to tell what an operation changed (11 "How the notifier works"). */
export interface NotifierIssueTable {
  issue_id: string;
  workspace_id: string;
  project_id: string;
  status_id: string;
  assignees: ColumnType<string[], string, string>;
  agent_id: string | null;
  watchers: ColumnType<string[], string, string>;
  /** The index of the newest operation folded in; an older one is a redelivery. */
  head_index: number;
}

export interface NotifierPlanTable {
  plan_id: string;
  issue_id: string;
  review_status: string;
  author_address: string | null;
  head_index: number;
}

/** The members each text has already notified (once per member per text). */
export interface NotifierMentionsTable {
  document_id: string;
  text_key: string;
  address: string;
}

/**
 * A workspace, project or roster document as the notifier last read it:
 * `kind` is `workspace`, `project` or `roster`, `data` its small projection.
 */
export interface NotifierAccessTable {
  kind: string;
  id: string;
  data: Json;
  loaded_at: Timestamp;
}

/** A job the notifier failed on; `entry` is the operation to reprocess on Retry (null for the sync watch). */
export interface NotifierErrorsTable {
  document_id: string;
  workspace_id: string | null;
  operation_id: string | null;
  entry: Json | null;
  error: string;
  at: Timestamp;
}

/** Repository errors already notified, for `sync_error`'s transition and 24-hour rule. */
export interface NotifierRepositoryTable {
  repository_id: string;
  last_error: string | null;
  notified_at: Timestamp | null;
}

/** When a document was first seen in sync ERROR (the platform gives no timestamp, R5). */
export interface NotifierSyncErrorsTable {
  document_id: string;
  first_seen_at: Timestamp;
}

export interface DB {
  notifications: NotificationsTable;
  notifier_issue: NotifierIssueTable;
  notifier_plan: NotifierPlanTable;
  notifier_mentions: NotifierMentionsTable;
  notifier_access: NotifierAccessTable;
  notifier_errors: NotifierErrorsTable;
  notifier_repository: NotifierRepositoryTable;
  notifier_sync_errors: NotifierSyncErrorsTable;
}
