/**
 * The TypeScript shapes of the M8 fields of 18, shared by the feature
 * modules that resolve them (members, invites, home, devices, replicas,
 * move). The GraphQL types are in schema.ts.
 */
import type { Subgraph } from "@powerhousedao/reactor-api";
import type { AdminContext, Role } from "./admin.js";
import type { accountInfo } from "./admin.js";

/** The Switchboard's own handles a mutation needs beyond the request context. */
export type SubgraphHost = Pick<Subgraph, "syncManager" | "credentials">;

/** What a field that needs no sign-in can read (`invite`, `publicInvite`). */
export type PublicContext = Pick<AdminContext, "botRead" | "index" | "now">;

export type AccountInfoRow = NonNullable<
  Awaited<ReturnType<typeof accountInfo>>
>;

export type MembershipInputArgs = {
  workspaceId: string;
  driveId: string;
  ownerUrl: string;
  slug: string;
  name: string;
};
export type AccountImportArgs = {
  preferences?: Record<string, unknown> | null;
  memberships?: MembershipInputArgs[] | null;
};
export type DeviceInputArgs = {
  id: string;
  label: string;
  switchboardKey: string;
  clientVersion: string;
};

export type OwnerMembershipRow = {
  workspaceId: string;
  driveId: string;
  slug: string;
  name: string;
  role: Role;
  joinedAt: string;
  restrictedDriveIds: string[];
};
export type MembershipStatusRow = {
  state: "MEMBER" | "REMOVED" | "DELETED" | "UNKNOWN";
  slug?: string | null;
  name?: string | null;
};
export type OwnerDeviceRow = {
  switchboardKey: string;
  label: string;
  clientVersion?: string | null;
  registeredAt: string;
  revokedAt?: string | null;
};

export type SetRoleArgs = {
  workspaceId: string;
  address: string;
  role: Role;
  projectIds?: string[] | null;
};
export type CreateInviteArgs = {
  workspaceId: string;
  role: Role;
  projectIds?: string[] | null;
  expiresInDays: number;
  maxUses: number;
};
export type InviteState = "VALID" | "EXPIRED" | "SPENT" | "REVOKED";
export type InviteRow = {
  id: string;
  role: Role;
  projectIds: string[];
  expiresAt: string;
  maxUses: number;
  uses: number;
  createdBy: string;
  createdAt: string;
  revokedAt?: string | null;
  state: InviteState;
  /** Only in the result of `createInvite`. */
  url?: string | null;
};
export type InvitePreviewRow = {
  state: InviteState;
  workspaceName?: string | null;
  workspaceIcon?: string | null;
  workspaceColor?: string | null;
  role?: Role | null;
  inviterName?: string | null;
};

export type MovePhase = "PREPARE" | "FREEZE" | "FINALIZE" | "CANCEL";
export type MoveStatusRow = {
  phase: MovePhase;
  switchboard?: {
    address?: string | null;
    appKey: string;
    url?: string | null;
  } | null;
  pendingOperations: number;
  error?: string | null;
};
