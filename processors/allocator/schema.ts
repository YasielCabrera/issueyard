/**
 * The allocator's tables, private to the owner (02 "Allocator protocol",
 * 03 "Switchboard-private tables").
 */
export type NumberState = "ACTIVE" | "MOVED_OUT" | "DELETED";

export interface ProjectCountersTable {
  project_id: string;
  next_number: number;
  /** The highest `numberFloor` the allocator has asked the project document for. */
  floor: number;
  /** The project document's `numberFloor` as the allocator last saw it. */
  shown_floor: number;
}

export interface IssueNumbersTable {
  project_id: string;
  number: number;
  issue_id: string;
  state: NumberState;
  assigned_at: Date;
  dispatched_at: Date | null;
  /** Set on a number taken to repair a duplicate: the number `RENUMBER` replaces. */
  replaces: number | null;
}

export interface PlanNumbersTable {
  issue_id: string;
  number: number;
  plan_id: string;
  dispatched_at: Date | null;
}

export interface PlanCountersTable {
  issue_id: string;
  next_number: number;
}

export interface KeyReservationsTable {
  workspace_id: string;
  key_ci: string;
  project_id: string;
  reserved_at: Date;
}

export interface SlugReservationsTable {
  slug: string;
  workspace_id: string;
  released_at: Date | null;
}

export interface AllocatorErrorsTable {
  document_id: string;
  error: string;
  at: Date;
}

/** The claim by operation id of 02 "Processor instances": one instance answers each trigger. */
export interface AllocatorClaimsTable {
  operation_id: string;
  claimed_at: Date;
}

export interface AllocatorDB {
  project_counters: ProjectCountersTable;
  issue_numbers: IssueNumbersTable;
  plan_numbers: PlanNumbersTable;
  plan_counters: PlanCountersTable;
  key_reservations: KeyReservationsTable;
  slug_reservations: SlugReservationsTable;
  allocator_errors: AllocatorErrorsTable;
  allocator_claims: AllocatorClaimsTable;
}
