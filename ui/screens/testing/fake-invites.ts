// Owner: lane L2. Invitations for component tests (18 `createInvite` to `acceptInvite`).
import {
  IndexApiError,
  type Invite,
  type InvitePreview,
  type OwnerMembership,
} from "../../lib/index-api.js";
import type { FakeIndexApi } from "./fake-index-api.js";
import type { FakeMethod } from "./fake-types.js";

type Stored = {
  invite: Invite;
  token: string;
  workspaceId: string;
  preview: Omit<InvitePreview, "state" | "role">;
};

/** The rules of 04 "Invitations": a token admits `maxUses` accounts once each, until it expires or is revoked. */
export class FakeInvites {
  /** The owner URL `createInvite` puts in a link. */
  connectUrl = "https://app.test";
  /** The time the fake reads; a test moves it past an invite's expiry. */
  now = () => new Date();
  /** What `acceptInvite` returns for each workspace. */
  memberships = new Map<string, OwnerMembership>();
  /** Addresses the fake counts as members already: they spend no use. */
  members = new Map<string, Set<string>>();
  private stored: Stored[] = [];
  private seq = 0;

  constructor(readonly api: FakeIndexApi) {}

  /** Adds an invite as if an admin had created it; returns the link's token. */
  seed(
    workspaceId: string,
    options: Partial<Invite> & {
      preview?: Partial<Stored["preview"]>;
      token?: string;
    } = {},
  ): string {
    const { preview, token, ...overrides } = options;
    const id = overrides.id ?? `invite-${++this.seq}`;
    const secret = token ?? `token-${id}`;
    this.stored.push({
      token: secret,
      workspaceId,
      preview: {
        workspaceName: "Acme",
        workspaceIcon: null,
        workspaceColor: null,
        inviterName: "alice",
        ...preview,
      },
      invite: {
        id,
        role: "MEMBER",
        projectIds: [],
        expiresAt: new Date(
          this.now().getTime() + 7 * 86_400_000,
        ).toISOString(),
        maxUses: 1,
        uses: 0,
        createdBy: this.api.address,
        createdAt: this.now().toISOString(),
        revokedAt: null,
        state: "VALID",
        ...overrides,
      },
    });
    return secret;
  }

  private stateOf(invite: Invite): Invite["state"] {
    if (invite.revokedAt) return "REVOKED";
    if (this.now() >= new Date(invite.expiresAt)) return "EXPIRED";
    if (invite.uses >= invite.maxUses) return "SPENT";
    return "VALID";
  }

  private byToken(token: string) {
    return this.stored.find((entry) => entry.token === token);
  }

  createInvite: FakeMethod<"createInvite"> = (input) => {
    const days = input.expiresInDays ?? 7;
    const maxUses = input.maxUses ?? 1;
    if (days > 30 || maxUses > 100)
      throw new IndexApiError("LIMIT_EXCEEDED", "Over the limit.");
    const token = this.seed(input.workspaceId, {
      role: input.role,
      projectIds: input.projectIds ?? [],
      expiresAt: new Date(
        this.now().getTime() + days * 86_400_000,
      ).toISOString(),
      maxUses,
    });
    const entry = this.byToken(token)!;
    return {
      ...entry.invite,
      url: `${this.connectUrl}/invite/${token}`,
    };
  };

  revokeInvite: FakeMethod<"revokeInvite"> = ({ workspaceId, id }) => {
    const entry = this.stored.find(
      (row) => row.workspaceId === workspaceId && row.invite.id === id,
    );
    if (!entry)
      throw new IndexApiError("INVITE_NOT_FOUND", "No such invitation.");
    entry.invite.revokedAt ??= this.now().toISOString();
    return true;
  };

  invites: FakeMethod<"invites"> = ({ workspaceId }) =>
    this.stored
      .filter((entry) => entry.workspaceId === workspaceId)
      .map((entry) => ({
        ...entry.invite,
        state: this.stateOf(entry.invite),
        url: null,
      }))
      .reverse();

  invite: FakeMethod<"invite"> = ({ token }) => {
    const entry = this.byToken(token);
    if (!entry || entry.invite.revokedAt) return { state: "REVOKED" };
    return {
      ...entry.preview,
      state: this.stateOf(entry.invite),
      role: entry.invite.role,
    };
  };

  acceptInvite: FakeMethod<"acceptInvite"> = ({ token }) => {
    const entry = this.byToken(token);
    if (!entry || entry.invite.revokedAt)
      throw new IndexApiError("INVITE_INVALID", "This link isn't valid.");
    const held = this.members.get(entry.workspaceId);
    if (!held?.has(this.api.address)) {
      const state = this.stateOf(entry.invite);
      if (state === "EXPIRED")
        throw new IndexApiError("INVITE_EXPIRED", "This link expired.");
      if (state === "SPENT")
        throw new IndexApiError("INVITE_SPENT", "This link was used.");
      entry.invite.uses += 1;
      this.members.set(
        entry.workspaceId,
        new Set([...(held ?? []), this.api.address]),
      );
    }
    return (
      this.memberships.get(entry.workspaceId) ?? {
        workspaceId: entry.workspaceId,
        driveId: `drive-${entry.workspaceId}`,
        slug: "acme",
        name: entry.preview.workspaceName ?? "Acme",
        role: entry.invite.role,
        joinedAt: this.now().toISOString(),
        restrictedDriveIds: [],
      }
    );
  };
}
