/** Owner: lane L2. Invitations (04 "Invitations"; 18 `createInvite` to `acceptInvite`). */
import type { AdminContext } from "./admin.js";
import type {
  CreateInviteArgs,
  InvitePreviewRow,
  InviteRow,
  OwnerMembershipRow,
  PublicContext,
} from "./sharing-types.js";

/** Stores the token's hash and returns the invite with its `url`, once. */
export function createInvite(
  _ctx: AdminContext,
  _input: CreateInviteArgs,
): Promise<InviteRow> {
  throw new Error("not built: createInvite");
}

export function revokeInvite(
  _ctx: AdminContext,
  _args: { workspaceId: string; id: string },
): Promise<boolean> {
  throw new Error("not built: revokeInvite");
}

export function acceptInvite(
  _ctx: AdminContext,
  _args: { token: string },
): Promise<OwnerMembershipRow> {
  throw new Error("not built: acceptInvite");
}

export function invites(
  _ctx: AdminContext,
  _args: { workspaceId: string },
): Promise<InviteRow[]> {
  throw new Error("not built: invites");
}

/** `invite` and `publicInvite`: no sign-in; an unknown token is `REVOKED`. */
export function invitePreview(
  _ctx: PublicContext,
  _args: { token: string },
): Promise<InvitePreviewRow> {
  throw new Error("not built: invite");
}
