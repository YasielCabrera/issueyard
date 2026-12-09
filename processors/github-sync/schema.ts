/**
 * github-sync's Switchboard-private tables (03 "Switchboard-private tables",
 * 08 "Grants", "Tokens and refresh", "Binding", "One run", "Push queue").
 * Tokens are the store's contents; the lane encrypts them with the token-store key.
 */
export interface GitHubIssueLinksTable {
  workspace_id: string;
  github_repo_id: number;
  number: number;
  ticket_id: string;
  project_id: string;
  tracking: string;
  stopped_reason: string | null;
}

export interface RepositoryBindingsTable {
  workspace_id: string;
  github_repo_id: number;
  project_id: string;
  repository_id: string;
  bound_at: Date;
  /** LOCAL or REMOTE once an admin answers the mode-switch question. */
  mode_switch_keep: string | null;
  default_branch: string | null;
}

/** One hold per status a category change left unsynced (08 "Status configuration"). */
export interface RepositoryStatusHoldsTable {
  project_id: string;
  status_id: string;
  previous_category: string;
  ticket_ids: string;
}

export interface RepositoryCursorsTable {
  repository_id: string;
  issues_watermark: Date | null;
  comments_watermark: Date | null;
  pr_watermark: Date | null;
  pr_pass_start: Date | null;
  pr_pass_page: number | null;
  pr_page1_etag: string | null;
  next_run_at: Date | null;
}

export interface RequestEtagsTable {
  repository_id: string;
  url: string;
  etag: string;
}

export interface GitHubIssueCursorsTable {
  workspace_id: string;
  github_repo_id: number;
  number: number;
  seen_updated_at: Date;
}

/** Pull requests collected for one pass, keyed by number so a PR read twice is kept once. */
export interface PrPassBufferTable {
  repository_id: string;
  pr_number: number;
  updated_at: Date;
  payload: string;
}

/**
 * One row per ticket (`comment_id` empty), per comment, or per publish
 * request (`comment_id` `#publish`). `queued_at` is the first queue time,
 * which the 60 s cap is measured from. `attempts` counts the failed tries
 * that the retry steps count from.
 */
export interface PushQueueTable {
  ticket_id: string;
  comment_id: string;
  due_at: Date;
  queued_at: Date;
  held_fields: string;
  /** `AGENT` or `AGENT_AUTOMATION` while `held_fields` isn't empty (08 "Agents and GitHub"). */
  hold_reason: string | null;
  rejected: string;
  error: string | null;
  attempt_at: Date | null;
  attempts: number;
}

export interface CommentMapTable {
  workspace_id: string;
  github_repo_id: number;
  github_comment_id: number;
  ticket_id: string;
  comment_id: string;
}

export interface RateLimitBudgetTable {
  secret_ref: string;
  remaining: number | null;
  reset_at: Date | null;
  paused_until: Date | null;
  stopped_until: Date | null;
}

/** Not rebuildable from documents (03). The id is the opaque stand-in, never the hash. */
export interface AttachmentLinksTable {
  id: string;
  workspace_id: string;
  document_id: string;
  attachment_ref: string;
  markdown: string;
}

export interface GithubSecretsTable {
  secret_ref: string;
  owner_address: string;
  host: string;
  kind: string;
  account_login: string;
  github_user_id: number | null;
  access_token: string | null;
  access_token_expires_at: Date | null;
  refresh_token: string | null;
  refresh_token_expires_at: Date | null;
  /** Set while a refresh is in flight, so a second request waits. */
  refreshing_at: Date | null;
}

export interface GithubGrantsTable {
  grant_id: string;
  caller_address: string;
  secret_ref: string;
  host: string;
  kind: string;
  account_login: string;
  github_user_id: number | null;
  expires_at: Date;
  spent_at: Date | null;
}

/**
 * The timer lock of 02 "Processor instances". One row per timer name.
 * A second factory call in this process holds a different `holder` and
 * waits until `heartbeat` expires.
 */
export interface ProcessorLocksTable {
  name: string;
  holder: string;
  heartbeat: Date;
}

/**
 * One row per bound repository: its last run, its error and backoff, the
 * initial import's progress, the last vanished-issue check, and the error
 * `SET_SYNC_STATUS` last wrote, so the project document only changes when
 * the error does (08 "Idempotency").
 */
export interface RepositoryRunsTable {
  repository_id: string;
  workspace_id: string;
  project_id: string;
  last_run_at: Date | null;
  last_synced_at: Date | null;
  last_error: string | null;
  error_count: number;
  reported_error: string | null;
  /** JSON: `{phase, page, imported, total}` while the import runs; null once done. */
  import_state: string | null;
  vanished_at: Date | null;
  open_issue_count: number | null;
  /** The last daily re-list of tracked open GitHub issues' comments (08 "Comments inbound"). */
  comments_checked_at: Date | null;
}

/** The last webhook delivery about a repository (08 "Webhooks"); its health is the last 24 h. */
export interface RepositoryDeliveriesTable {
  repository_id: string;
  last_delivery_at: Date;
}

export interface GithubSyncDB {
  github_issue_links: GitHubIssueLinksTable;
  repository_bindings: RepositoryBindingsTable;
  repository_status_holds: RepositoryStatusHoldsTable;
  repository_cursors: RepositoryCursorsTable;
  request_etags: RequestEtagsTable;
  github_issue_cursors: GitHubIssueCursorsTable;
  pr_pass_buffer: PrPassBufferTable;
  push_queue: PushQueueTable;
  comment_map: CommentMapTable;
  rate_limit_budget: RateLimitBudgetTable;
  attachment_links: AttachmentLinksTable;
  github_secrets: GithubSecretsTable;
  github_grants: GithubGrantsTable;
  processor_locks: ProcessorLocksTable;
  repository_runs: RepositoryRunsTable;
  repository_deliveries: RepositoryDeliveriesTable;
}
