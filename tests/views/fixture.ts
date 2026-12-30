// A workspace of two projects for the view model's tests: IY has an In
// Review status and a "bug" label; OPS has neither. The screens read it as
// documents through ui/lib/workspace-context.tsx; workspaceDataOf builds
// those documents from the list screens' reading of them.
import { Project } from "document-models/project";
import { Workspace } from "document-models/workspace";
import type { PHDocument } from "document-model";
import type { IssueRow } from "../../ui/lib/index-api.js";
import {
  roleOf,
  type ProjectDocument,
  type WorkspaceData,
} from "../../ui/lib/workspace.js";
import type { LoadedGroup } from "../../ui/screens/views/model/compose.js";
import type {
  ProjectInfo,
  StatusInfo,
  ViewsWorkspace,
} from "../../ui/screens/views/model/workspace.js";

const status = (
  id: string,
  name: string,
  category: StatusInfo["category"],
  extra: Partial<StatusInfo> = {},
): StatusInfo => ({
  id,
  name,
  category,
  color: "#71717a",
  isDefault: false,
  closeReason: null,
  collapsedByDefault: false,
  ...extra,
});

const features = {
  cycles: false,
  initiatives: true,
  estimates: false,
  subIssues: true,
};

export const IY: ProjectInfo = {
  id: "project-iy",
  key: "IY",
  name: "Issueyard",
  icon: null,
  color: null,
  archived: false,
  restricted: false,
  features,
  statuses: [
    status("iy-backlog", "Backlog", "BACKLOG", { isDefault: true }),
    status("iy-todo", "Todo", "UNSTARTED", { isDefault: true }),
    status("iy-progress", "In Progress", "STARTED", { isDefault: true }),
    status("iy-review", "In Review", "STARTED"),
    status("iy-done", "Done", "COMPLETED", { isDefault: true }),
    status("iy-canceled", "Canceled", "CANCELED", {
      isDefault: true,
      collapsedByDefault: true,
    }),
  ],
  labels: [
    {
      id: "iy-bug",
      name: "Bug",
      color: "#ef4444",
      groupId: null,
      description: null,
    },
  ],
  labelGroups: [],
  cycles: [],
};

export const OPS: ProjectInfo = {
  ...IY,
  id: "project-ops",
  key: "OPS",
  name: "Operations",
  statuses: [
    status("ops-todo", "Todo", "UNSTARTED", { isDefault: true }),
    status("ops-progress", "In Progress", "STARTED", { isDefault: true }),
    status("ops-done", "Done", "COMPLETED", { isDefault: true }),
  ],
  labels: [],
};

export const ALICE = "0xa11ce00000000000000000000000000000000001";
export const BOB = "0xb0b0000000000000000000000000000000000002";

/** ALICE's account document, for `reactor.accounts`. */
export const account = (preferences: object = {}, fields: object = {}) => ({
  header: { id: "account-1" },
  state: {
    global: {
      address: ALICE,
      preferences: JSON.stringify(preferences),
      ...fields,
    },
  },
});

/** A saved view of the project, or of the workspace without one. */
export function savedView(
  id: string,
  name: string,
  projectId: string | null,
  position = 1,
) {
  return {
    header: { id },
    state: {
      global: {
        name,
        icon: null,
        scope: projectId
          ? { kind: "PROJECT", projectId }
          : { kind: "WORKSPACE", projectId: null },
        private: false,
        ownerAddress: ALICE,
        position,
        layout: "BOARD",
        filters: JSON.stringify({ version: 1, match: "all", conditions: [] }),
        display: "{}",
      },
    },
    operations: { global: [] },
  } as unknown as PHDocument;
}

export const workspace: ViewsWorkspace = {
  driveId: "drive-1",
  workspaceId: "workspace-1",
  slug: "acme",
  name: "Acme",
  projects: [IY, OPS],
  members: [
    {
      address: ALICE,
      handle: "alice",
      displayName: "Alice",
      avatarUrl: null,
      githubLogin: null,
    },
    {
      address: BOB,
      handle: "bob",
      displayName: "Bob",
      avatarUrl: null,
      githubLogin: null,
    },
  ],
  agents: [],
  viewer: ALICE,
  role: "member",
};

const AT = "2026-12-01T10:00:00.000Z";

function projectDocument(info: ProjectInfo, workspaceId: string) {
  const document: ProjectDocument = Project.utils.createDocument();
  document.header.id = info.id;
  Object.assign(document.state.global, {
    workspaceId,
    key: info.key,
    name: info.name,
    color: info.color,
    archivedAt: info.archived ? AT : null,
    restricted: info.restricted,
    features: info.features,
    statuses: info.statuses,
    labels: info.labels,
    labelGroups: info.labelGroups,
    cycles: info.cycles,
  });
  return document;
}

/** The workspace documents whose reading is `views`, as the shell provides them. */
export function workspaceDataOf(views: ViewsWorkspace): WorkspaceData {
  const document = Workspace.utils.createDocument();
  document.header.id = views.workspaceId;
  Object.assign(document.state.global, {
    name: views.name,
    slug: views.slug,
    members: views.members.map((m, i) => ({
      id: `member-${i}`,
      address: m.address,
      handle: m.handle,
      displayName: m.displayName,
      avatarUrl: m.avatarUrl,
      githubLogin: m.githubLogin,
      joinedAt: AT,
    })),
    agents: views.agents.map((a) => ({
      id: a.id,
      label: a.label,
      revokedAt: null,
    })),
  });
  const rosters = { [`${views.role ?? "guest"}s`]: [views.viewer ?? ""] };
  return {
    driveId: views.driveId,
    slug: views.slug,
    workspace: document,
    projects: views.projects.map((p) => projectDocument(p, views.workspaceId)),
    issues: [],
    plans: [],
    me: views.viewer,
    role: views.role,
    roleFor: (address) => roleOf(address, rosters),
  };
}

export const group = (
  key: string,
  rows: LoadedGroup["rows"],
  subKey: string | null = null,
): LoadedGroup => ({
  key,
  subKey,
  count: rows.length,
  estimateSum: null,
  rows: [...rows],
  endCursor: null,
  hasMore: false,
});

let counter = 0;
export function row(overrides: Partial<IssueRow> = {}): IssueRow {
  counter += 1;
  const project = overrides.projectId === OPS.id ? "OPS" : "IY";
  return {
    id: `issue-${counter}`,
    projectId: IY.id,
    number: counter,
    key: `${project}-${counter}`,
    title: `Issue ${counter}`,
    statusId: "iy-todo",
    statusCategory: "UNSTARTED",
    priority: "NONE",
    sortKey: "a0",
    assignees: [],
    agentId: null,
    labelIds: [],
    parentChain: [],
    childCount: 0,
    childDoneCount: 0,
    relationCount: 0,
    blocked: false,
    source: "NATIVE",
    hasConflict: false,
    prStates: [],
    planCount: 0,
    readyPlanCount: 0,
    openPlanCommentCount: 0,
    commentCount: 0,
    createdAt: "2026-12-01T10:00:00.000Z",
    createdBy: ALICE,
    createdByKind: "HUMAN",
    updatedAt: "2026-12-01T10:00:00.000Z",
    headOperationIndex: 3,
    ...overrides,
  };
}
