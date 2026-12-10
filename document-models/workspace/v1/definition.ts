/**
 * Version 1 of the Workspace document model (03 "Workspace"). M1 declares the
 * full state, so later milestones add no state field.
 */
import { defineDocumentModel, ph } from "document-model";
import {
  ActorKind,
  AgentAccess,
  GitHubAuthKind,
  NumberState,
  Role,
} from "../../shared/types.js";

export const SwitchboardIdentity = ph.object("SwitchboardIdentity", {
  description:
    "The owning Switchboard's signer. appKey identifies the bot; address is informational and never compared.",
  fields: {
    address: ph.EthereumAddress(),
    appKey: ph.String({ required: true }),
    url: ph.URL(),
  },
});

export const FormerSwitchboard = ph.object("FormerSwitchboard", {
  fields: {
    appKey: ph.String({ required: true }),
    address: ph.EthereumAddress(),
    url: ph.URL(),
    replacedAt: ph.DateTime({ required: true }),
  },
});

export const ProjectEntry = ph.object("ProjectEntry", {
  description:
    "rosterId is set only for restricted projects; key is null for them (14 §4).",
  fields: {
    id: ph.OID({ required: true }),
    projectId: ph.PHID({ required: true }),
    key: ph.String(),
    driveId: ph.PHID({ required: true }),
    restricted: ph.Boolean({ required: true }),
    rosterId: ph.PHID(),
    archived: ph.Boolean({ required: true }),
  },
});

export const MemberProfile = ph.object("MemberProfile", {
  fields: {
    id: ph.OID({ required: true }),
    address: ph.EthereumAddress({ required: true }),
    handle: ph.String({ required: true }),
    displayName: ph.String(),
    avatarUrl: ph.URL(),
    githubLogin: ph.String(),
    githubUserId: ph.Int(),
    autoWatch: ph.Boolean(),
    joinedAt: ph.DateTime({ required: true }),
  },
});

export const Rosters = ph.object("Rosters", {
  fields: {
    owners: ph.PHID({ required: true }),
    admins: ph.PHID({ required: true }),
    members: ph.PHID({ required: true }),
    guests: ph.PHID({ required: true }),
    bots: ph.PHID({ required: true }),
  },
});

export const AgentEntry = ph.object("AgentEntry", {
  fields: {
    id: ph.OID({ required: true }),
    label: ph.String({ required: true }),
    appKey: ph.String({ required: true }),
    onBehalfOf: ph.EthereumAddress({ required: true }),
    access: ph.ref(AgentAccess, { required: true }),
    mayPostToGitHub: ph.Boolean({ required: true }),
    client: ph.String(),
    defaultProjectId: ph.PHID(),
    projectIds: ph.list(ph.PHID({ required: true })),
    createdAt: ph.DateTime({ required: true }),
    expiresAt: ph.DateTime(),
    revokedAt: ph.DateTime(),
  },
});

export const AgentEntryInput = ph.input("AgentEntryInput", {
  fields: {
    id: ph.OID({ required: true }),
    label: ph.String({ required: true }),
    appKey: ph.String({ required: true }),
    onBehalfOf: ph.EthereumAddress({ required: true }),
    access: ph.ref(AgentAccess, { required: true }),
    mayPostToGitHub: ph.Boolean({ required: true }),
    client: ph.String(),
    defaultProjectId: ph.PHID(),
    projectIds: ph.list(ph.PHID({ required: true })),
    createdAt: ph.DateTime({ required: true }),
    expiresAt: ph.DateTime(),
    revokedAt: ph.DateTime(),
  },
});

export const GitHubConnection = ph.object("GitHubConnection", {
  fields: {
    id: ph.OID({ required: true }),
    host: ph.String({ required: true }),
    kind: ph.ref(GitHubAuthKind, { required: true }),
    accountLogin: ph.String({ required: true }),
    ownerAddress: ph.EthereumAddress({ required: true }),
    secretRef: ph.String({ required: true }),
    createdAt: ph.DateTime({ required: true }),
  },
});

export const WorkspaceSettings = ph.object("WorkspaceSettings", {
  fields: {
    defaultProjectId: ph.PHID(),
    autoWatch: ph.Boolean({ required: true }),
  },
});

export const SwitchboardIdentityInput = ph.input("SwitchboardIdentityInput", {
  fields: {
    address: ph.EthereumAddress(),
    appKey: ph.String({ required: true }),
    url: ph.URL(),
  },
});

export const ProjectEntryInput = ph.input("ProjectEntryInput", {
  fields: {
    id: ph.OID({ required: true }),
    projectId: ph.PHID({ required: true }),
    key: ph.String(),
    driveId: ph.PHID({ required: true }),
    restricted: ph.Boolean({ required: true }),
    rosterId: ph.PHID(),
    archived: ph.Boolean({ required: true }),
  },
});

export const MemberProfileInput = ph.input("MemberProfileInput", {
  fields: {
    id: ph.OID({ required: true }),
    address: ph.EthereumAddress({ required: true }),
    handle: ph.String({ required: true }),
    displayName: ph.String(),
    avatarUrl: ph.URL(),
    githubLogin: ph.String(),
    githubUserId: ph.Int(),
    autoWatch: ph.Boolean(),
    joinedAt: ph.DateTime({ required: true }),
  },
});

export const RostersInput = ph.input("RostersInput", {
  fields: {
    owners: ph.PHID({ required: true }),
    admins: ph.PHID({ required: true }),
    members: ph.PHID({ required: true }),
    guests: ph.PHID({ required: true }),
    bots: ph.PHID({ required: true }),
  },
});

export const WorkspaceSettingsInput = ph.input("WorkspaceSettingsInput", {
  fields: {
    defaultProjectId: ph.PHID(),
    autoWatch: ph.Boolean({ required: true }),
  },
});

export const workspaceModel = defineDocumentModel({
  id: "issueyard/workspace",
  name: "Workspace",
  description:
    "One per workspace drive: name, slug, owning Switchboard, project registry, member profiles, rosters, agents and GitHub connections.",
  extension: ".workspace",
  version: 1,
  author: {
    name: "issueyard",
    website: null,
  },
  scopes: {
    global: {
      schema: ph.object("WorkspaceState", {
        fields: {
          name: ph.String({ required: true }),
          slug: ph.String({ required: true }),
          icon: ph.String(),
          color: ph.String(),
          switchboard: ph.ref(SwitchboardIdentity, { required: true }),
          formerSwitchboards: ph.list(
            ph.ref(FormerSwitchboard, { required: true }),
            { required: true },
          ),
          projects: ph.list(ph.ref(ProjectEntry, { required: true }), {
            required: true,
          }),
          members: ph.list(ph.ref(MemberProfile, { required: true }), {
            required: true,
          }),
          rosters: ph.ref(Rosters, { required: true }),
          agents: ph.list(ph.ref(AgentEntry, { required: true }), {
            required: true,
          }),
          githubConnections: ph.list(
            ph.ref(GitHubConnection, { required: true }),
            { required: true },
          ),
          settings: ph.ref(WorkspaceSettings, { required: true }),
        },
      }),
      initialValue: {
        name: "",
        slug: "",
        icon: null,
        color: null,
        switchboard: { address: null, appKey: "", url: null },
        formerSwitchboards: [],
        projects: [],
        members: [],
        rosters: { owners: "", admins: "", members: "", guests: "", bots: "" },
        agents: [],
        githubConnections: [],
        settings: { defaultProjectId: null, autoWatch: false },
      },
    },
    auxiliaryTypes: [Role, ActorKind, NumberState],
  },
});
