import type { ColumnType } from "kysely";

export type Json = JsonValue;
export type JsonArray = JsonValue[];
export type JsonObject = { [K in string]?: JsonValue };
export type JsonPrimitive = boolean | number | string | null;
export type JsonValue = JsonArray | JsonObject | JsonPrimitive;
export type Timestamp = ColumnType<Date, Date | string, Date | string>;

export interface AgentPairingsTable {
  agent_id: string | null;
  client: string | null;
  client_version: string | null;
  code: string;
  created_at: Timestamp;
  did: string | null;
  expires_at: Timestamp;
  failed_fingerprints: number;
  fingerprint: string | null;
  id: string;
  label: string;
  member_address: string | null;
  tailnet_device: Json | null;
  status: string;
}

export interface AgentCallsTable {
  agent_id: string;
  at: Timestamp;
  id: string;
  label: string | null;
  operation_ids: Json;
  tool: string;
  workspace_id: string;
}

export interface PreparedWritesTable {
  agent_app_key: string;
  committed_at: Timestamp | null;
  expires_at: Timestamp;
  heads: Json;
  items: Json;
  prepare_id: string;
  result: Json | null;
  workspace_id: string;
}

/** `pending` from prepare until the commit settles it, then `final`. */
export type ExternalRefState = "pending" | "final";

export interface AgentExternalRefsTable {
  agent_id: string;
  created_at: Timestamp;
  external_ref: string;
  issue_id: string;
  /** The create's `origin`, an import claim; null without one. */
  origin_json: Json | null;
  prepare_id: string | null;
  project_id: string;
  state: ExternalRefState;
  workspace_id: string;
}

export interface DB {
  agent_calls: AgentCallsTable;
  agent_external_refs: AgentExternalRefsTable;
  agent_pairings: AgentPairingsTable;
  prepared_writes: PreparedWritesTable;
}
