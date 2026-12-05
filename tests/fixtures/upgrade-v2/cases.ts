import { projectDefaults } from "../../../document-models/project/defaults.js";

const AT = "2026-12-01T10:00:00.000Z";
const LATER = "2026-12-02T10:00:00.000Z";
const ALICE = "0xa11ce00000000000000000000000000000000001";

export type UpgradeCase = {
  documentType: string;
  /** The `actions` key and input that create the document's state. */
  init: [creator: string, input: Record<string, unknown>];
  /** An operation after INIT, so the document has more than one before the upgrade. */
  next: [creator: string, input: Record<string, unknown>];
  /** An operation run after the upgrade, on a reactor that replays the log. */
  after: [creator: string, input: Record<string, unknown>];
  /** The v1 fields `after` changes; the replay must leave every other field alone. */
  touches: string[];
};

export const upgradeCases: UpgradeCase[] = [
  {
    documentType: "ticket-landia/account",
    init: [
      "initAccount",
      { address: ALICE, homeUrl: "http://127.0.0.1:4001", at: AT },
    ],
    next: ["setHome", { homeUrl: "https://tl.example.com", at: LATER }],
    after: ["setHome", { homeUrl: "https://tl.example.org", at: LATER }],
    touches: ["homeUrl"],
  },
  {
    documentType: "ticket-landia/dashboard",
    init: [
      "initDashboard",
      {
        name: "Team",
        icon: "chart-bar",
        scope: { kind: "PROJECT", projectId: "project-1" },
        position: 2,
        widgets: [],
        at: AT,
      },
    ],
    next: ["setDashboardPosition", { position: 3, at: LATER }],
    after: ["setDashboardPosition", { position: 4, at: LATER }],
    touches: ["position"],
  },
  {
    documentType: "ticket-landia/initiative",
    init: ["initInitiative", { title: "Launch", revisionId: "rev-1", at: AT }],
    next: ["setInitiativeTitle", { title: "Launch v2", at: LATER }],
    after: ["setInitiativeTitle", { title: "Launch v3", at: LATER }],
    touches: ["title"],
  },
  {
    documentType: "ticket-landia/plan",
    init: [
      "initPlan",
      {
        ticketId: "ticket-1",
        title: "Ship it",
        body: "alpha beta alpha",
        revisionId: "rev-1",
        at: AT,
      },
    ],
    next: [
      "updatePlan",
      {
        expectedRevision: 1,
        expectedRevisionId: "rev-1",
        revisionId: "rev-2",
        title: "Ship it now",
        at: LATER,
      },
    ],
    after: [
      "updatePlan",
      {
        expectedRevision: 2,
        expectedRevisionId: "rev-2",
        revisionId: "rev-3",
        title: "Ship it later",
        at: LATER,
      },
    ],
    touches: ["title", "revision", "revisionId"],
  },
  {
    documentType: "ticket-landia/project",
    init: [
      "initProject",
      {
        workspaceId: "workspace-1",
        key: "TL",
        name: "Ticket Landia",
        restricted: false,
        ...projectDefaults((name) => `status-${name}`),
        at: AT,
      },
    ],
    next: ["setProjectDetails", { name: "Ticket Landia 2", at: LATER }],
    after: ["setProjectDetails", { name: "Ticket Landia 3", at: LATER }],
    touches: ["name"],
  },
  {
    documentType: "ticket-landia/ticket",
    init: [
      "initTicket",
      {
        projectId: "project-tl",
        title: "Fix login redirect",
        description: "",
        revisionId: "rev-1",
        statusId: "status-todo",
        sortKey: "a0",
        priority: "NONE",
        source: "NATIVE",
        at: AT,
      },
    ],
    next: ["setTitle", { title: "Fix the login redirect", at: LATER }],
    after: ["setTitle", { title: "Fix it for good", at: LATER }],
    touches: ["title"],
  },
  {
    documentType: "ticket-landia/view",
    init: [
      "initView",
      {
        name: "My bugs",
        icon: "bug",
        scope: { kind: "PROJECT", projectId: "project-1" },
        layout: "TABLE",
        filters: '{"match":"all","conditions":[]}',
        display: "{}",
        private: true,
        position: 1.5,
        at: AT,
      },
    ],
    next: ["setViewName", { name: "My open bugs", at: LATER }],
    after: ["setViewName", { name: "All my bugs", at: LATER }],
    touches: ["name"],
  },
  {
    documentType: "ticket-landia/workspace",
    init: [
      "initWorkspace",
      {
        name: "Acme",
        slug: "acme",
        switchboard: {
          address: "0xb07000000000000000000000000000000000000b",
          appKey: "did:key:bot",
          url: "http://127.0.0.1:4001",
        },
        rosters: {
          owners: "roster-owners",
          admins: "roster-admins",
          members: "roster-members",
          guests: "roster-guests",
          bots: "roster-bots",
        },
        settings: { autoWatch: true },
        at: AT,
      },
    ],
    next: ["setWorkspaceName", { name: "Acme Inc", at: LATER }],
    after: ["setWorkspaceName", { name: "Acme Corp", at: LATER }],
    touches: ["name"],
  },
];
