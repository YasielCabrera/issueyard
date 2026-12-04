import type { ColumnType } from "kysely";

export type Json = JsonValue;
export type JsonArray = JsonValue[];
export type JsonObject = { [K in string]?: JsonValue };
export type JsonPrimitive = boolean | number | string | null;
export type JsonValue = JsonArray | JsonObject | JsonPrimitive;
export type Timestamp = ColumnType<Date, Date | string, Date | string>;

export interface AgentPairingsTable {
  access: string;
  agent_id: string | null;
  client: string | null;
  client_version: string | null;
  code: string;
  created_at: Timestamp;
  default_project_id: string | null;
  did: string | null;
  expires_at: Timestamp;
  failed_fingerprints: number;
  fingerprint: string | null;
  id: string;
  label: string;
  may_post_to_github: boolean;
  member_address: string;
  status: string;
  workspace_id: string;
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

export interface DB {
  agent_calls: AgentCallsTable;
  agent_pairings: AgentPairingsTable;
  prepared_writes: PreparedWritesTable;
}
