/**
 * A workspace with Alice (owner), Bob (member), Carol (guest) and an agent of
 * Alice's, whose documents are driven by the real reducers and delivered to a
 * real `NotifierEngine` on a test relational database.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { OperationWithContext } from "document-model";
import { PlanV1 } from "../../../document-models/plan/index.js";
import { IssueV1, IssueV2 } from "../../../document-models/issue/index.js";
import {
  ALICE,
  AT,
  BOB,
  signedBy,
} from "../../../document-models/shared/testing.js";
import { TestClock } from "../clock/index.js";
import { BOT_ADDRESS, BOT_KEY, fixture } from "../operations/fixtures.js";
import { NotifierEngine } from "../../../processors/notifier/engine.js";
import { up } from "../../../processors/notifier/migrations.js";
import {
  startNotifierStore,
  stopNotifierStore,
} from "../../../processors/notifier/api.js";
import type { DB } from "../../../processors/notifier/schema.js";

export { ALICE, AT, BOB, BOT_ADDRESS, BOT_KEY };
export const CAROL = "0xca40100000000000000000000000000000000003";
export const DAVE = "0xda7e000000000000000000000000000000000004";
export const AGENT_KEY = "did:key:claude";
const WORKSPACE = "ws-1";
export const PROJECT = "project-iy";
const DRIVE = "drive-ws-1";

const ROSTERS = {
  owners: "r-owners",
  admins: "r-admins",
  members: "r-members",
  guests: "r-guests",
  bots: "r-bots",
};

const member = (address: string, handle: string, extra = {}) => ({
  id: handle,
  address,
  handle,
  displayName: handle[0].toUpperCase() + handle.slice(1),
  avatarUrl: null,
  githubLogin: null,
  githubUserId: null,
  autoWatch: null,
  joinedAt: AT,
  ...extra,
});

export type World = Awaited<ReturnType<typeof world>>;

export async function world(
  options: {
    autoWatch?: boolean;
    /** The issue's model version; Issue v1 holds one `agent`. */
    issueVersion?: 1 | 2;
  } = {},
) {
  const db: IRelationalDb = createTestRelationalDb();
  const store = await db.createNamespace<DB>("Notifier");
  await up(store);
  const clock = new TestClock("2026-12-01T10:00:30.000Z");
  const workspace = {
    name: "Acme",
    slug: "acme",
    switchboard: { address: BOT_ADDRESS, appKey: BOT_KEY, url: null },
    formerSwitchboards: [],
    projects: [],
    members: [
      member(ALICE, "alice"),
      member(BOB, "bob"),
      member(CAROL, "carol"),
    ],
    rosters: ROSTERS,
    agents: [
      {
        id: "agent-1",
        label: "Claude Code",
        appKey: AGENT_KEY,
        onBehalfOf: ALICE,
      },
    ],
    settings: { defaultProjectId: null, autoWatch: options.autoWatch ?? true },
  };
  const project: Record<string, unknown> = {
    workspaceId: WORKSPACE,
    restricted: false,
    rosterId: null,
    repositories: [{ id: "repo-1", owner: "acme", name: "api" }],
  };
  const states = new Map<string, { type: string; state: unknown }>([
    [WORKSPACE, { type: "issueyard/workspace", state: workspace }],
    [PROJECT, { type: "issueyard/project", state: project }],
    [
      ROSTERS.owners,
      { type: "powerhouse/reactor-group", state: { members: [ALICE] } },
    ],
    [
      ROSTERS.admins,
      { type: "powerhouse/reactor-group", state: { members: [] } },
    ],
    [
      ROSTERS.members,
      { type: "powerhouse/reactor-group", state: { members: [BOB] } },
    ],
    [
      ROSTERS.guests,
      { type: "powerhouse/reactor-group", state: { members: [CAROL] } },
    ],
    [
      ROSTERS.bots,
      { type: "powerhouse/reactor-group", state: { members: [BOT_ADDRESS] } },
    ],
  ]);
  let unreadable = false;
  const engine = new NotifierEngine(
    store,
    {
      read: (id) => {
        if (unreadable) return Promise.reject(new Error("The read failed."));
        const held = states.get(id);
        return Promise.resolve(
          held
            ? {
                header: { id, documentType: held.type },
                state: { global: structuredClone(held.state) },
              }
            : undefined,
        );
      },
      driveOf: () => Promise.resolve(DRIVE),
    },
    clock,
    () => BOT_KEY,
  );
  startNotifierStore(store, engine, clock);

  type Doc = {
    header: { id: string };
    state: { global: unknown };
    operations: { global: OperationWithContext["operation"][] };
  };
  const entryOf = (documentType: string, doc: Doc): OperationWithContext => {
    const operation = doc.operations.global.at(-1)!;
    return {
      operation,
      context: {
        documentId: doc.header.id,
        documentType,
        scope: "global",
        branch: "main",
        ordinal: doc.operations.global.length,
        resultingState: JSON.stringify({ global: doc.state.global }),
      },
    };
  };

  // The gateway writes an Issue v1 with the latest action creators too.
  const issueActions = IssueV2.actions;
  const IssueModel = (options.issueVersion === 1
    ? IssueV1
    : IssueV2) as unknown as typeof IssueV2;
  const planActions = PlanV1.actions;
  let issueDoc = IssueModel.utils.createDocument() as unknown as Doc;
  let planDoc = PlanV1.utils.createDocument() as unknown as Doc;

  const publish = (id: string, type: string, doc: Doc) =>
    states.set(id, { type, state: doc.state.global });
  let unseen = false;

  return {
    db: store,
    clock,
    engine,
    workspace,
    project,
    actions: { issue: issueActions, plan: planActions },
    /** Sets a roster's members. */
    setRoster(name: keyof typeof ROSTERS, members: string[]) {
      states.set(ROSTERS[name], {
        type: "powerhouse/reactor-group",
        state: { members },
      });
    },
    restrict(rosterMembers: string[]) {
      project.restricted = true;
      project.rosterId = "r-project";
      states.set("r-project", {
        type: "powerhouse/reactor-group",
        state: { members: rosterMembers },
      });
    },
    /** Delivers an issue operation signed by `signer`; returns the entry. */
    async issue(action: unknown, signer: string, appKey?: string) {
      const signed = signedBy(action as never, signer, appKey);
      issueDoc = IssueModel.reducer(
        issueDoc as never,
        signed,
      ) as unknown as Doc;
      const entry = entryOf("issueyard/issue", issueDoc);
      publish(issueDoc.header.id, "issueyard/issue", issueDoc);
      if (!unseen) await engine.onOperations([entry]);
      return entry;
    },
    async plan(action: unknown, signer: string, appKey?: string) {
      const signed = signedBy(action as never, signer, appKey);
      planDoc = PlanV1.reducer(planDoc as never, signed) as unknown as Doc;
      const entry = entryOf("issueyard/plan", planDoc);
      publish(planDoc.header.id, "issueyard/plan", planDoc);
      if (!unseen) await engine.onOperations([entry]);
      return entry;
    },
    redeliver: (entry: OperationWithContext) => engine.onOperations([entry]),
    /** While `on`, the documents change without the notifier hearing of it: it joins late. */
    unseen(on: boolean) {
      unseen = on;
    },
    /** While `on`, every read of a document fails, as a store outage would. */
    unreadable(on: boolean) {
      unreadable = on;
    },
    /** A roster operation as the reactor stores it, delivered to the notifier. */
    async rosterOp(
      roster: keyof typeof ROSTERS,
      type: "ADD_MEMBER" | "REMOVE_MEMBER",
      address: string,
      signer: { address: string; appKey: string },
    ) {
      const members = new Set(
        (states.get(ROSTERS[roster])!.state as { members: string[] }).members,
      );
      if (type === "ADD_MEMBER") members.add(address);
      else members.delete(address);
      const state = { members: [...members] };
      states.set(ROSTERS[roster], {
        type: "powerhouse/reactor-group",
        state,
      });
      await engine.onOperations([
        fixture({
          documentId: ROSTERS[roster],
          documentType: "powerhouse/reactor-group",
          type,
          input: { address },
          state,
          signer,
          at: clock.now(),
        }),
      ]);
    },
    get issueId() {
      return issueDoc.header.id;
    },
    get planId() {
      return planDoc.header.id;
    },
    issueState: () => issueDoc.state.global as Record<string, any>,
    async create(
      signer = ALICE,
      input: Record<string, unknown> = {},
      appKey?: string,
    ) {
      return this.issue(
        issueActions.initIssue({
          projectId: PROJECT,
          title: "Fix login redirect",
          description: "",
          revisionId: "rev-1",
          statusId: "todo",
          sortKey: "a0",
          priority: "NONE",
          source: "NATIVE",
          at: AT,
          ...input,
        } as never),
        signer,
        appKey,
      );
    },
    comment(id: string, body: string, signer = ALICE, input = {}) {
      return this.issue(
        issueActions.addComment({
          id,
          body,
          internal: false,
          at: AT,
          ...input,
        }),
        signer,
      );
    },
    createPlan(signer = ALICE, input: { title?: string } = {}) {
      return this.plan(
        planActions.initPlan({
          issueId: this.issueId,
          title: "P",
          body: "b",
          revisionId: "r1",
          at: AT,
          ...input,
        }),
        signer,
      );
    },
    deleteIssue() {
      return this.redeliver(
        fixture({
          documentId: this.issueId,
          documentType: "issueyard/issue",
          type: "DELETE_DOCUMENT",
          scope: "document",
          input: { documentId: this.issueId },
        }),
      );
    },
    rows: async () =>
      (
        await store
          .selectFrom("notifications")
          .selectAll()
          .orderBy("created_at")
          .execute()
      ).map((row) => ({ ...row })),
    errors: () => store.selectFrom("notifier_errors").selectAll().execute(),
    async close() {
      stopNotifierStore();
      await db.destroy();
    },
  };
}
