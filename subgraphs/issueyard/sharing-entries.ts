/**
 * The M8 fields of 18: accounts on a home, devices, replicas, members,
 * invitations and the workspace move. Each resolver hands the request to the
 * module of the lane that owns the field; the workspace mutations first call
 * `requireOwnedWorkspace`.
 */
import type {
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import * as devices from "./devices.js";
import * as home from "./home.js";
import type { IssueyardSubgraph } from "./index.js";
import * as invites from "./invites.js";
import * as members from "./members.js";
import * as move from "./move.js";
import { requireOwnedWorkspace } from "./owner-guard.js";
import { publicContext } from "./public-context.js";
import * as replicas from "./replicas.js";
import {
  AccountImport,
  AccountInfo,
  CreateInviteInput,
  DeviceInput,
  ForcedUpgrade,
  Invite,
  InvitePreview,
  MembershipInput,
  MembershipStatus,
  MovePhase,
  MoveStatus,
  OwnerDevice,
  OwnerMembership,
  PendingUpgrade,
  Role,
  SetRoleInput,
} from "./schema.js";
import type {
  AccountImportArgs,
  CreateInviteArgs,
  MembershipInputArgs,
  SetRoleArgs,
} from "./sharing-types.js";
import * as admin from "./admin.js";
import { fail, invalid } from "./errors.js";
import { latestRelease } from "./upgrade-gate.js";
import { workspaceMoving } from "../../processors/shared/index.js";

const required = { required: true } as const;

const moving = () =>
  fail(
    "WORKSPACE_MOVING",
    "The workspace is moving to another server. Upgrades wait until the move ends.",
  );

/** The `createAccount` of 18 with its `import` argument. */
export function createAccountEntry(
  schema: SchemaBuilder<IssueyardSubgraph>,
): SubgraphSchemaEntry<IssueyardSubgraph> {
  return schema.mutation("createAccount", {
    args: { import: ph.ref(AccountImport) },
    type: ph.ref(AccountInfo, required),
    resolve: ({ args, request, subgraph }) => {
      const context = subgraph.adminContext(request);
      return (
        args.import
          ? home.createAccountWithImport(
              context,
              args.import as AccountImportArgs,
            )
          : admin.createAccount(context)
      ) as Promise<never>;
    },
  });
}

export function sharingEntries(
  schema: SchemaBuilder<IssueyardSubgraph>,
): SubgraphSchemaEntry<IssueyardSubgraph>[] {
  const workspaceId = ph.PHID(required);
  return [
    schema.query("myMemberships", {
      type: ph.list(ph.ref(OwnerMembership, required), required),
      resolve: ({ request, subgraph }) =>
        members.myMemberships(subgraph.adminContext(request)) as never,
    }),
    schema.query("membershipStatus", {
      args: { workspaceId, driveId: ph.PHID() },
      type: ph.ref(MembershipStatus, required),
      resolve: ({ args, request, subgraph }) =>
        members.membershipStatus(subgraph.adminContext(request), args) as never,
    }),
    schema.query("myDevices", {
      type: ph.list(ph.ref(OwnerDevice, required), required),
      resolve: ({ request, subgraph }) =>
        devices.myDevices(subgraph.adminContext(request)) as never,
    }),
    schema.query("invites", {
      args: { workspaceId },
      type: ph.list(ph.ref(Invite, required), required),
      resolve: async ({ args, request, subgraph }) => {
        const context = subgraph.adminContext(request);
        await requireOwnedWorkspace(context, args.workspaceId);
        return invites.invites(context, args) as never;
      },
    }),
    schema.query("pendingUpgrades", {
      args: { workspaceId },
      type: ph.list(ph.ref(PendingUpgrade, required), required),
      resolve: async ({ args, request, subgraph }) => {
        const context = subgraph.adminContext(request);
        await requireOwnedWorkspace(context, args.workspaceId);
        await admin.requireRole(context, args.workspaceId, "ADMIN");
        const pending =
          (await subgraph.upgrades?.pending(args.workspaceId)) ?? [];
        return pending.map((upgrade) => ({
          ...upgrade,
          blockingDevices: upgrade.blockingDevices.map((device) => ({
            switchboardKey: device.deviceKey,
            label: device.label,
            accountAddress: device.accountAddress,
            clientVersion: device.clientVersion,
          })),
        }));
      },
    }),
    schema.query("invite", {
      args: { token: ph.String(required) },
      type: ph.ref(InvitePreview, required),
      resolve: ({ args, subgraph }) =>
        invites.invitePreview(publicContext(subgraph), args) as never,
    }),

    schema.mutation("changeHome", {
      args: { homeUrl: ph.URL(required) },
      type: ph.ref(AccountInfo, required),
      resolve: ({ args, request, subgraph }) =>
        home.changeHome(subgraph.adminContext(request), args) as never,
    }),
    schema.mutation("setAccountName", {
      args: { displayName: ph.String(required) },
      type: ph.ref(AccountInfo, required),
      resolve: ({ args, request, subgraph }) =>
        home.setAccountName(subgraph.adminContext(request), args) as never,
    }),
    schema.mutation("addMembership", {
      args: { input: ph.ref(MembershipInput, required) },
      type: ph.ref(AccountInfo, required),
      resolve: ({ args, request, subgraph }) =>
        home.addMembership(
          subgraph.adminContext(request),
          args.input as MembershipInputArgs,
        ) as never,
    }),
    schema.mutation("removeMembership", {
      args: {
        workspaceId,
        driveId: ph.PHID(),
        membershipId: ph.OID(),
        ownerUrl: ph.URL(),
      },
      type: ph.ref(AccountInfo, required),
      resolve: ({ args, request, subgraph }) =>
        home.removeMembership(subgraph.adminContext(request), args) as never,
    }),
    // A device that reports a new version, or one signed out, may unblock a
    // model upgrade (15 "Upgrades and version skew"): a pass runs after it.
    schema.mutation("registerDevice", {
      args: { input: ph.ref(DeviceInput, required) },
      type: ph.Boolean(required),
      resolve: async ({ args, request, subgraph }) => {
        const registered = await devices.registerDevice(
          subgraph.adminContext(request),
          args.input,
        );
        void subgraph.upgrades?.deviceReported(args.input.clientVersion);
        return registered;
      },
    }),
    schema.mutation("revokeDevice", {
      args: { switchboardKey: ph.String(required) },
      type: ph.Boolean(required),
      resolve: async ({ args, request, subgraph }) => {
        const revoked = await devices.revokeDevice(
          subgraph.adminContext(request),
          subgraph,
          args,
        );
        void subgraph.upgrades?.request();
        return revoked;
      },
    }),
    schema.mutation("forceUpgrade", {
      args: { workspaceId, documentType: ph.String(required) },
      type: ph.ref(ForcedUpgrade, required),
      resolve: async ({ args, request, subgraph }) => {
        const context = subgraph.adminContext(request);
        await requireOwnedWorkspace(context, args.workspaceId);
        await admin.requireRole(context, args.workspaceId, "ADMIN");
        const upgrades = subgraph.upgrades;
        if (!latestRelease(args.documentType) || !upgrades)
          return invalid(
            "documentType",
            "No upgrade is released for this model.",
          );
        if (workspaceMoving(args.workspaceId)) moving();
        const outcome = await upgrades.force(
          args.workspaceId,
          args.documentType,
        );
        if (outcome.interrupted) moving();
        return {
          upgraded: outcome.upgraded.length,
          failed: outcome.failed.length,
        };
      },
    }),

    schema.mutation("attachReplica", {
      args: {
        ownerUrl: ph.URL(required),
        driveId: ph.PHID(required),
        membershipId: ph.OID(),
        expectedAppKey: ph.String(),
      },
      type: ph.Boolean(required),
      resolve: ({ args, request, subgraph }) =>
        replicas.attachReplica(
          subgraph.adminContext(request),
          subgraph,
          args,
        ) as never,
    }),
    schema.mutation("detachReplica", {
      args: { driveId: ph.PHID(required) },
      type: ph.Boolean(required),
      resolve: ({ args, request, subgraph }) =>
        replicas.detachReplica(
          subgraph.adminContext(request),
          subgraph,
          args,
        ) as never,
    }),

    schema.mutation("setWorkspaceSlug", {
      args: { workspaceId, slug: ph.String(required) },
      type: ph.String(required),
      resolve: async ({ args, request, subgraph }) => {
        const context = subgraph.adminContext(request);
        await requireOwnedWorkspace(context, args.workspaceId);
        return members.setWorkspaceSlug(context, args);
      },
    }),
    schema.mutation("deleteWorkspace", {
      args: { workspaceId, confirmSlug: ph.String(required) },
      type: ph.Boolean(required),
      resolve: async ({ args, request, subgraph }) => {
        const context = subgraph.adminContext(request);
        await requireOwnedWorkspace(context, args.workspaceId);
        return members.deleteWorkspace(context, args);
      },
    }),
    schema.mutation("moveWorkspace", {
      args: {
        workspaceId,
        phase: ph.ref(MovePhase, required),
        peerUrl: ph.URL(required),
      },
      type: ph.ref(MoveStatus, required),
      resolve: ({ args, request, subgraph }) =>
        move.moveWorkspace(
          subgraph.adminContext(request),
          subgraph,
          args,
        ) as never,
    }),

    schema.mutation("setRole", {
      args: { input: ph.ref(SetRoleInput, required) },
      type: ph.ref(Role, required),
      resolve: async ({ args, request, subgraph }) => {
        const context = subgraph.adminContext(request);
        await requireOwnedWorkspace(context, args.input.workspaceId);
        return members.setRole(context, args.input as SetRoleArgs);
      },
    }),
    schema.mutation("removeMember", {
      args: { workspaceId, address: ph.EthereumAddress(required) },
      type: ph.Boolean(required),
      resolve: async ({ args, request, subgraph }) => {
        const context = subgraph.adminContext(request);
        await requireOwnedWorkspace(context, args.workspaceId);
        return members.removeMember(context, args);
      },
    }),
    schema.mutation("leaveWorkspace", {
      args: { workspaceId },
      type: ph.Boolean(required),
      resolve: async ({ args, request, subgraph }) => {
        const context = subgraph.adminContext(request);
        await requireOwnedWorkspace(context, args.workspaceId);
        return members.leaveWorkspace(context, args);
      },
    }),
    schema.mutation("createInvite", {
      args: { input: ph.ref(CreateInviteInput, required) },
      type: ph.ref(Invite, required),
      resolve: async ({ args, request, subgraph }) => {
        const context = subgraph.adminContext(request);
        await requireOwnedWorkspace(context, args.input.workspaceId);
        return invites.createInvite(
          context,
          args.input as CreateInviteArgs,
        ) as never;
      },
    }),
    schema.mutation("revokeInvite", {
      args: { workspaceId, id: ph.ID(required) },
      type: ph.Boolean(required),
      resolve: async ({ args, request, subgraph }) => {
        const context = subgraph.adminContext(request);
        await requireOwnedWorkspace(context, args.workspaceId);
        return invites.revokeInvite(context, args);
      },
    }),
    schema.mutation("acceptInvite", {
      args: { token: ph.String(required), displayName: ph.String() },
      type: ph.ref(OwnerMembership, required),
      resolve: ({ args, request, subgraph }) =>
        invites.acceptInvite(subgraph.adminContext(request), args) as never,
    }),
  ];
}
