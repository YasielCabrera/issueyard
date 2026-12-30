import { generateId } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Issue } from "../../document-models/issue/index.js";
import { issuePolicy } from "../../document-models/issue/policy.js";
import type { TestIdentity } from "../../tests/harness/renown/index.js";
import type { TestSwitchboard } from "../../tests/harness/switchboard/index.js";
import {
  startTracker,
  until,
  type GraphQLResult,
  type Tracker,
} from "../../tests/harness/tracker/index.js";

type Data = {
  createAccount: { address: string; documentId: string };
  createWorkspace: { workspaceId: string; driveId: string };
  createProject: { projectId: string };
  listIssues: {
    rows: { id: string; key: string | null; title: string }[];
    hasMore: boolean;
  };
  resolveRef: { kind: string; issueId: string | null; key: string | null };
};

let tracker: Tracker;
let switchboard: TestSwitchboard;
let alice: TestIdentity;
let bob: TestIdentity;

const call = (
  query: string,
  variables?: Record<string, unknown>,
  caller?: TestIdentity,
) => tracker.call<Data>(query, variables, caller);

const codeOf = (result: GraphQLResult<unknown>) =>
  result.errors[0]?.extensions?.code ?? null;

const CREATE_WORKSPACE = `mutation ($name: String!, $slug: String!) {
  createWorkspace(input: { name: $name, slug: $slug }) { workspaceId driveId slug }
}`;
const CREATE_PROJECT = `mutation ($workspaceId: PHID!, $key: String!) {
  createProject(input: { workspaceId: $workspaceId, key: $key, name: "Tracker" }) { projectId driveId key }
}`;
const SET_KEY = `mutation ($workspaceId: PHID!, $projectId: PHID!, $key: String!) {
  setProjectKey(workspaceId: $workspaceId, projectId: $projectId, key: $key)
}`;
const LIST = `query ($workspaceId: PHID!, $projectId: PHID) {
  listIssues(query: { workspaceId: $workspaceId, projectId: $projectId, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }) {
    rows { id key title } hasMore
  }
}`;
const RESOLVE = `query ($workspaceId: PHID!, $ref: String!) {
  resolveRef(workspaceId: $workspaceId, ref: $ref) { kind issueId key }
}`;

beforeAll(async () => {
  // The resolvers' own UNAUTHENTICATED needs the caller floor off, and the
  // floor's exempt paths can't be set without it.
  tracker = await startTracker({
    auth: {
      requireAuthenticatedCaller: false,
      requireAuthenticatedCallerExemptPaths: [],
    },
  });
  ({ switchboard } = tracker);
  alice = await tracker.identity("alice");
  bob = await tracker.identity("bob");
}, 120_000);

afterAll(async () => {
  await tracker?.stop();
});

describe("issueyard subgraph on a Switchboard", () => {
  let workspaceId = "";
  let projectId = "";
  let issueId = "";

  async function addIssue(
    title: string,
    sortKey: string,
    policyChange: { creator?: { address: string } } = {},
  ): Promise<string> {
    const workspace = await switchboard.client.read.get(workspaceId);
    const { rosters, switchboard: bot } = (
      workspace.state as unknown as {
        global: {
          rosters: Parameters<typeof issuePolicy>[0];
          switchboard: { address: string };
        };
      }
    ).global;
    const project = await switchboard.client.read.get(projectId);
    const todo = (
      project.state as unknown as {
        global: { statuses: { id: string; category: string }[] };
      }
    ).global.statuses.find((status) => status.category === "UNSTARTED")!;
    const policy = { ...issuePolicy(rosters, bot.address), ...policyChange };
    const issue = await switchboard.client.read.newDocument("issueyard/issue", {
      initialState: { auth: policy },
    } as never);
    (issue.state as { auth?: unknown }).auth = policy;
    const added = await switchboard.client.write.drives.addFile(
      (await switchboard.client.read.get("acme")).header.id,
      issue,
    );
    await added.readable;
    const write = await switchboard.client.write.execute(
      added.documentId,
      "main",
      [
        Issue.actions.initIssue({
          projectId,
          title,
          description: "",
          revisionId: generateId(),
          statusId: todo.id,
          sortKey,
          priority: "NONE",
          source: "NATIVE",
          at: new Date().toISOString(),
        } as never),
      ],
    );
    await write.readable;
    return added.documentId;
  }

  // AC 04-3
  it("creates the caller's account and a workspace with the caller as its only owner", async () => {
    const account = await call(
      `mutation { createAccount { address documentId } }`,
      {},
      alice,
    );
    expect(JSON.stringify(account.errors)).toBe("[]");
    expect(account.data!.createAccount.address).toBe(
      alice.address.toLowerCase(),
    );
    const again = await call(
      `mutation { createAccount { documentId } }`,
      {},
      alice,
    );
    expect(again.data!.createAccount.documentId).toBe(
      account.data!.createAccount.documentId,
    );

    const created = await call(
      CREATE_WORKSPACE,
      { name: "Acme", slug: "acme" },
      alice,
    );
    expect(created.errors).toEqual([]);
    workspaceId = created.data!.createWorkspace.workspaceId;
    const workspace = await switchboard.client.read.get(workspaceId);
    const state = (
      workspace.state as unknown as { global: { rosters: { owners: string } } }
    ).global;
    const owners = await switchboard.client.read.get(state.rosters.owners);
    expect(
      (
        owners.state as unknown as { global: { members: string[] } }
      ).global.members.map((a) => a.toLowerCase()),
    ).toEqual([alice.address.toLowerCase()]);

    // This Switchboard is Alice's home, so the mutation recorded the
    // membership in her account itself (02 "createWorkspace").
    const mine = await call(
      `{ account { memberships { workspaceId driveId slug name ownerUrl leftAt } } }`,
      {},
      alice,
    );
    expect(mine.errors).toEqual([]);
    const memberships = (
      mine.data as unknown as {
        account: { memberships: Record<string, unknown>[] };
      }
    ).account.memberships;
    expect(memberships).toHaveLength(1);
    expect(memberships[0]).toMatchObject({
      workspaceId,
      driveId: created.data!.createWorkspace.driveId,
      slug: "acme",
      name: "Acme",
      leftAt: null,
    });
    expect(typeof memberships[0].ownerUrl).toBe("string");
  }, 30_000);

  // AC 18-4
  it("refuses a taken slug and a key that differs only in case", async () => {
    expect(
      codeOf(
        await call(CREATE_WORKSPACE, { name: "Again", slug: "acme" }, alice),
      ),
    ).toBe("SLUG_TAKEN");
    const project = await call(
      CREATE_PROJECT,
      { workspaceId, key: "IY" },
      alice,
    );
    expect(project.errors).toEqual([]);
    projectId = project.data!.createProject.projectId;
    expect(
      codeOf(await call(CREATE_PROJECT, { workspaceId, key: "iy" }, alice)),
    ).toBe("DUPLICATE_KEY");
    expect(
      codeOf(await call(CREATE_PROJECT, { workspaceId, key: "MY" }, alice)),
    ).toBe("KEY_INVALID");
  }, 30_000);

  // AC 18-6
  it("lists a new project at once and a new issue within 2 seconds", async () => {
    const empty = await call(LIST, { workspaceId, projectId }, alice);
    expect(empty).toEqual({
      data: { listIssues: { rows: [], hasMore: false } },
      errors: [],
    });

    issueId = await addIssue("First issue", "a0");
    const started = Date.now();
    const listed = await until(
      () => call(LIST, { workspaceId, projectId }, alice),
      (result) => result.data?.listIssues.rows.length === 1,
      2000,
    );
    expect(listed.data!.listIssues.rows).toMatchObject([
      { id: issueId, title: "First issue" },
    ]);
    expect(Date.now() - started).toBeLessThanOrEqual(2000);
    const numbered = await until(
      () => call(LIST, { workspaceId, projectId }, alice),
      (result) => result.data?.listIssues.rows[0]?.key === "IY-1",
      5000,
    );
    expect(numbered.data!.listIssues.rows[0].key).toBe("IY-1");
  }, 30_000);

  // AC 18-3, AC 02-6
  it("refuses each M1 mutation without a sign-in, and below the role it needs", async () => {
    expect(codeOf(await call(`mutation { createAccount { address } }`))).toBe(
      "UNAUTHENTICATED",
    );
    expect(
      codeOf(await call(CREATE_WORKSPACE, { name: "N", slug: "nobody" })),
    ).toBe("UNAUTHENTICATED");
    expect(
      codeOf(await call(CREATE_PROJECT, { workspaceId, key: "OPS" })),
    ).toBe("UNAUTHENTICATED");
    expect(
      codeOf(await call(SET_KEY, { workspaceId, projectId, key: "WEB" })),
    ).toBe("UNAUTHENTICATED");
    expect(
      codeOf(
        await call(
          `mutation { setHandle(workspaceId: "${workspaceId}", handle: "x") }`,
        ),
      ),
    ).toBe("UNAUTHENTICATED");
    expect(
      codeOf(
        await call(
          `mutation { deleteWorkspaceDocument(workspaceId: "${workspaceId}", documentId: "${issueId}") }`,
        ),
      ),
    ).toBe("UNAUTHENTICATED");

    // Bob joins as a member: the bot adds him to the members roster.
    const workspace = await switchboard.client.read.get(workspaceId);
    const { rosters } = (
      workspace.state as unknown as { global: { rosters: { members: string } } }
    ).global;
    const group = await switchboard.client.read.getDocumentModelModule(
      "powerhouse/reactor-group",
    );
    const addMember = (
      group.actions as Record<string, (input: object) => never>
    ).addMember;
    await (
      await switchboard.client.write.execute(rosters.members, "main", [
        addMember({ address: bob.address }),
      ])
    ).readable;

    expect(
      codeOf(await call(CREATE_PROJECT, { workspaceId, key: "OPS" }, bob)),
    ).toBe("FORBIDDEN");
    expect(
      codeOf(await call(SET_KEY, { workspaceId, projectId, key: "WEB" }, bob)),
    ).toBe("FORBIDDEN");
    expect(
      codeOf(
        await call(
          `mutation { deleteWorkspaceDocument(workspaceId: "${workspaceId}", documentId: "${issueId}") }`,
          {},
          bob,
        ),
      ),
    ).toBe("FORBIDDEN");
    expect(
      codeOf(
        await call(SET_KEY, { workspaceId, projectId, key: "WEB" }, alice),
      ),
    ).toBe("KEY_FIXED");
    expect(
      codeOf(
        await call(
          `mutation { setHandle(workspaceId: "${workspaceId}", handle: "Bad Handle") }`,
          {},
          alice,
        ),
      ),
    ).toBe("HANDLE_INVALID");
    const handle = await call(
      `mutation { setHandle(workspaceId: "${workspaceId}", handle: "alice") }`,
      {},
      alice,
    );
    expect(handle).toEqual({ data: { setHandle: "alice" }, errors: [] });
    expect(
      codeOf(
        await call(
          `mutation { deleteWorkspaceDocument(workspaceId: "${workspaceId}", documentId: "${workspaceId}") }`,
          {},
          alice,
        ),
      ),
    ).toBe("DOCUMENT_KIND_UNSUPPORTED");
  }, 30_000);

  // AC 04-18
  it("keeps an issue born off its template out of lists, and lets an admin delete it", async () => {
    const documentId = await addIssue("Off template", "b0", {
      creator: { address: bob.address },
    });
    const DELETE = `mutation ($workspaceId: PHID!, $documentId: PHID!) {
      deleteWorkspaceDocument(workspaceId: $workspaceId, documentId: $documentId)
    }`;
    const refused = await until(
      () => call(DELETE, { workspaceId, documentId }, bob),
      (result) => codeOf(result) === "FORBIDDEN",
      3000,
    );
    expect(codeOf(refused)).toBe("FORBIDDEN");
    const listed = await call(LIST, { workspaceId, projectId }, alice);
    expect(listed.data!.listIssues.rows.map((row) => row.id)).not.toContain(
      documentId,
    );
    expect(await call(DELETE, { workspaceId, documentId }, alice)).toEqual({
      data: { deleteWorkspaceDocument: true },
      errors: [],
    });
  }, 30_000);

  // AC 18-10
  it("shows a new indexStatus cursor within the polling interval after a change", async () => {
    const STATUS = `query ($workspaceId: PHID!) { indexStatus(workspaceId: $workspaceId) { cursor } }`;
    const cursorOf = async () =>
      (
        (await call(STATUS, { workspaceId }, alice)).data as unknown as {
          indexStatus: { cursor: string };
        }
      ).indexStatus.cursor;
    const before = await cursorOf();
    await (
      await switchboard.client.write.execute(issueId, "main", [
        Issue.actions.setTitle({
          title: "Renamed",
          at: new Date().toISOString(),
        }),
      ])
    ).readable;
    const after = await until(cursorOf, (cursor) => cursor !== before, 1000);
    expect(after).not.toBe(before);
  }, 30_000);

  // AC 18-5
  it("answers NOT_FOUND to a caller outside the workspace, and DELETED for a deleted issue's key", async () => {
    const carol = await tracker.identity("carol");
    expect(
      codeOf(await call(RESOLVE, { workspaceId, ref: "IY-1" }, carol)),
    ).toBe("NOT_FOUND");
    expect(codeOf(await call(LIST, { workspaceId, projectId }, carol))).toBe(
      "NOT_FOUND",
    );

    expect(
      await call(RESOLVE, { workspaceId, ref: "iy-1" }, alice),
    ).toMatchObject({
      data: { resolveRef: { kind: "ISSUE", issueId, key: "IY-1" } },
    });
    const deleted = await call(
      `mutation { deleteWorkspaceDocument(workspaceId: "${workspaceId}", documentId: "${issueId}") }`,
      {},
      alice,
    );
    expect(deleted).toEqual({
      data: { deleteWorkspaceDocument: true },
      errors: [],
    });
    const resolved = await until(
      () => call(RESOLVE, { workspaceId, ref: "IY-1" }, alice),
      (result) => result.data?.resolveRef.kind === "DELETED",
      3000,
    );
    expect(resolved.data!.resolveRef.kind).toBe("DELETED");
  }, 30_000);

  it("creates a project with the icon and color the dialog chose, and refuses a color that isn't hex or an icon that isn't text or an image", async () => {
    const create = `mutation ($workspaceId: PHID!, $key: String!, $icon: String, $color: String) {
      createProject(input: { workspaceId: $workspaceId, key: $key, name: "Design", icon: $icon, color: $color }) { projectId }
    }`;
    expect(
      codeOf(
        await call(
          create,
          { workspaceId, key: "BAD", icon: "🎨", color: "red" },
          alice,
        ),
      ),
    ).toBe("COLOR_INVALID");
    expect(
      codeOf(
        await call(
          create,
          { workspaceId, key: "BAD", icon: "data:text/html;base64,PGI+" },
          alice,
        ),
      ),
    ).toBe("ICON_INVALID");
    const logo = "data:image/png;base64,iVBORw0KGgo=";
    const withLogo = await call(
      create,
      { workspaceId, key: "LG", icon: logo },
      alice,
    );
    expect(withLogo.errors).toEqual([]);
    const logoProject = await switchboard.client.read.get(
      withLogo.data!.createProject.projectId,
    );
    expect(
      (logoProject.state as unknown as { global: { icon: string } }).global
        .icon,
    ).toBe(logo);
    const created = await call(
      create,
      { workspaceId, key: "DS", icon: "🎨", color: "#0ea5e9" },
      alice,
    );
    expect(created.errors).toEqual([]);
    const project = await switchboard.client.read.get(
      created.data!.createProject.projectId,
    );
    expect(
      (project.state as unknown as { global: { icon: string; color: string } })
        .global,
    ).toMatchObject({ icon: "🎨", color: "#0ea5e9" });
  }, 30_000);
});
