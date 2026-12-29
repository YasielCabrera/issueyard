import type { ColumnType } from "kysely";

export type Json = JsonValue;
export type JsonArray = JsonValue[];
export type JsonObject = { [K in string]?: JsonValue };
export type JsonPrimitive = boolean | number | string | null;
export type JsonValue = JsonArray | JsonObject | JsonPrimitive;
export type Timestamp = ColumnType<Date, Date | string, Date | string>;

export interface InvitesTable {
  created_at: Timestamp;
  created_by: string;
  expires_at: Timestamp;
  id: string;
  max_uses: number;
  project_ids: Json;
  revoked_at: Timestamp | null;
  role: string;
  token_hash: string;
  uses: number;
  workspace_id: string;
}

export interface DevicesTable {
  account_address: string;
  client_version: string | null;
  device_id: string;
  device_key: string;
  label: string;
  registered_at: Timestamp;
  revoked_at: Timestamp | null;
}

export interface ReplicasTable {
  created_at: Timestamp;
  drive_id: string;
  membership_id: string | null;
  owner_url: string;
}

export interface WorkspaceMovesTable {
  started_at: Timestamp;
  state: string;
  target_url: string;
  workspace_id: string;
}

export interface WorkspaceCreationsTable {
  owner_key: string;
  caller: string;
  request_id: string;
  name: string;
  slug: string;
  workspace_id: string;
  drive_id: string;
  drafts: string;
  committed: boolean;
  registered: boolean;
}

export interface DB {
  workspace_creations: WorkspaceCreationsTable;
  devices: DevicesTable;
  invites: InvitesTable;
  replicas: ReplicasTable;
  workspace_moves: WorkspaceMovesTable;
}
