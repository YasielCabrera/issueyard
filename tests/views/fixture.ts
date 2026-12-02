// A workspace of two projects for the view model's tests: TL has an In
// Review status and a "bug" label; OPS has neither.
import type { TicketRow } from "../../ui/lib/index-client.js";
import type {
  ProjectInfo,
  StatusInfo,
  WorkspaceData,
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
  subTickets: true,
};

export const TL: ProjectInfo = {
  id: "project-tl",
  key: "TL",
  name: "Ticket Landia",
  color: null,
  archived: false,
  restricted: false,
  features,
  statuses: [
    status("tl-backlog", "Backlog", "BACKLOG", { isDefault: true }),
    status("tl-todo", "Todo", "UNSTARTED", { isDefault: true }),
    status("tl-progress", "In Progress", "STARTED", { isDefault: true }),
    status("tl-review", "In Review", "STARTED"),
    status("tl-done", "Done", "COMPLETED", { isDefault: true }),
    status("tl-canceled", "Canceled", "CANCELED", {
      isDefault: true,
      collapsedByDefault: true,
    }),
  ],
  labels: [
    {
      id: "tl-bug",
      name: "Bug",
      color: "#ef4444",
      groupId: null,
      description: null,
    },
  ],
  cycles: [],
};

export const OPS: ProjectInfo = {
  ...TL,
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

export const workspace: WorkspaceData = {
  driveId: "drive-1",
  workspaceId: "workspace-1",
  slug: "acme",
  name: "Acme",
  projects: [TL, OPS],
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
  role: "MEMBER",
};

let counter = 0;
export function row(overrides: Partial<TicketRow> = {}): TicketRow {
  counter += 1;
  const project = overrides.projectId === OPS.id ? "OPS" : "TL";
  return {
    id: `ticket-${counter}`,
    projectId: TL.id,
    number: counter,
    key: `${project}-${counter}`,
    title: `Ticket ${counter}`,
    statusId: "tl-todo",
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
