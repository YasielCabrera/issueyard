/**
 * A second member before invitations (16 "Several members before M8"),
 * against any running Switchboard: the in-process one of the api layer or
 * a desktop stack of the e2e layer. An address in ADMINS (the local user on
 * a desktop) sends unsigned ADD_MEMBER and UPSERT_MEMBER_PROFILE actions
 * through the reactor subgraph, which signs them as the Switchboard, so the
 * bot writes the roster. Roster sync then admits the member to the drive.
 */
import { generateId } from "document-model";
import type { RosterIds } from "../../../document-models/shared/policy.js";
import type { TestIdentity } from "../renown/index.js";
import type { SeedTimeline } from "../seed/timeline.js";

const EXECUTE = `mutation ($id: String!, $actions: [ActionInput!]!) {
  execute(documentIdOrSlug: $id, actions: $actions) { id }
}`;

export type MemberRole = "owners" | "admins" | "members" | "guests";

async function execute(
  switchboardUrl: string,
  admin: TestIdentity,
  documentId: string,
  type: string,
  input: Record<string, unknown>,
  timeline?: SeedTimeline,
): Promise<void> {
  const stamp = timeline?.action({
    id: "",
    type,
    timestampUtcMs: "",
    input,
    scope: "global",
  }) ?? { id: crypto.randomUUID(), timestampUtcMs: new Date().toISOString() };
  const response = await fetch(`${switchboardUrl}/graphql/r`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${await admin.bearerToken()}`,
    },
    body: JSON.stringify({
      query: EXECUTE,
      variables: {
        id: documentId,
        actions: [
          {
            id: stamp.id,
            type,
            timestampUtcMs: stamp.timestampUtcMs,
            input,
            scope: "global",
          },
        ],
      },
    }),
  });
  const body = (await response.json()) as { errors?: { message: string }[] };
  if (body.errors?.length)
    throw new Error(`${type} on ${documentId}: ${body.errors[0].message}`);
}

/** Adds `member` to a role roster of the workspace, with a profile and a handle. */
export async function addSecondMember(options: {
  switchboardUrl: string;
  admin: TestIdentity;
  workspaceId: string;
  rosters: RosterIds;
  member: TestIdentity;
  role?: MemberRole;
  /** A seeded run's timeline, for the ids and times written. */
  timeline?: SeedTimeline;
}): Promise<void> {
  const timeline = options.timeline;
  const address = options.member.address.toLowerCase();
  await execute(
    options.switchboardUrl,
    options.admin,
    options.rosters[options.role ?? "members"],
    "ADD_MEMBER",
    { address },
    timeline,
  );
  const at = (timeline?.tick() ?? new Date()).toISOString();
  await execute(
    options.switchboardUrl,
    options.admin,
    options.workspaceId,
    "UPSERT_MEMBER_PROFILE",
    {
      profile: {
        id: timeline?.id() ?? generateId(),
        address,
        handle: `${options.member.name.toLowerCase()}-${address.slice(2, 6)}`,
        displayName: null,
        avatarUrl: null,
        githubLogin: null,
        githubUserId: null,
        autoWatch: null,
        joinedAt: at,
      },
      at,
    },
    timeline,
  );
}
