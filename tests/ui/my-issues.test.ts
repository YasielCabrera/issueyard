// My issues (06 "Where issues are listed"): each tab's fixed filter, as the
// screen builds its query, run through the index reads over a seeded index.
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { afterEach, describe, expect, it } from "vitest";
import type { DB } from "../../processors/issue-index/index.js";
import * as reads from "../../subgraphs/issueyard/reads.js";
import { ALICE } from "../harness/operations/fixtures.js";
import { openIndex } from "../harness/operations/open-index.js";
import { buildQuery } from "../../ui/screens/views/model/query.js";
import { myIssuesTabs } from "../../ui/screens/views/screens.js";

const BOB = {
  address: "0x00000000000000000000000000000000000000b2",
  appKey: "did:key:bob",
};
const ME = { address: ALICE, appKey: "did:key:alice" };

let db: IRelationalDb | undefined;
afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

/** The keys the tab `id` lists for Alice, sorted. */
async function tabKeys(store: IRelationalDb<DB>, id: string) {
  const scope = await reads.scopeOf(store, "w1", ALICE, () =>
    Promise.resolve({ kind: "all" as const }),
  );
  const fixed = myIssuesTabs().find((t) => t.id === id)!;
  const query = buildQuery({
    workspaceId: "w1",
    scope: { kind: "workspace" },
    filterSets: [...fixed.fixedFilters, fixed.base.filters],
    search: "",
    display: fixed.base.display,
    layout: "table",
    now: new Date("2026-06-01T12:00:00Z"),
  });
  const page = await reads.listIssues(store, scope, query, { first: 50 });
  return page.rows
    .map((row) => String(row.key))
    .sort((a, b) => a.localeCompare(b));
}

describe("My issues", () => {
  // AC 06-2
  it("returns exactly the issues each tab's fixed filter defines", async () => {
    const { db: opened, store, docs, index } = await openIndex();
    db = opened;
    await index.onOperations([
      docs.initWorkspace(),
      docs.initProject("p1", "IY"),
      docs.initProject("p2", "OPS"),
      // Bob's issue assigned to me, in another project.
      docs.initIssue("t1", "p2", { signer: BOB }),
      docs.issueOp("t1", "ADD_ASSIGNEE", (s) =>
        s.assignees.push({ address: ALICE }),
      ),
      docs.assignNumber("t1", 1),
      // Mine, assigned to Bob.
      docs.initIssue("t2", "p1", { signer: ME }),
      docs.issueOp("t2", "ADD_ASSIGNEE", (s) =>
        s.assignees.push({ address: BOB.address }),
      ),
      docs.assignNumber("t2", 2),
      // Bob's, assigned to Bob: in no tab.
      docs.initIssue("t3", "p1", { signer: BOB }),
      docs.issueOp("t3", "ADD_ASSIGNEE", (s) =>
        s.assignees.push({ address: BOB.address }),
      ),
      docs.assignNumber("t3", 3),
      // Mine and assigned to me: in both.
      docs.initIssue("t4", "p1", { signer: ME }),
      docs.issueOp("t4", "ADD_ASSIGNEE", (s) =>
        s.assignees.push({ address: ALICE }),
      ),
      docs.assignNumber("t4", 4),
    ]);
    expect(await tabKeys(store, "assigned")).toEqual(["IY-4", "OPS-1"]);
    expect(await tabKeys(store, "created")).toEqual(["IY-2", "IY-4"]);
    expect(await tabKeys(store, "agent")).toEqual([]);
  });

  // AC 06-27
  it("includes in Assigned to me the issues assigned to the viewer's mapped GitHub login", async () => {
    const { db: opened, store, docs, index } = await openIndex();
    db = opened;
    (docs.workspace.members[0] as { githubLogin: string | null }).githubLogin =
      "alice-gh";
    await index.onOperations([
      docs.initWorkspace(),
      docs.initProject("p1", "IY"),
      docs.initIssue("t1", "p1", { signer: BOB }),
      docs.issueOp("t1", "ADD_ASSIGNEE", (s) =>
        s.assignees.push({ githubLogin: "alice-gh" }),
      ),
      docs.assignNumber("t1", 1),
      docs.initIssue("t2", "p1", { signer: BOB }),
      docs.issueOp("t2", "ADD_ASSIGNEE", (s) =>
        s.assignees.push({ githubLogin: "someone-else" }),
      ),
      docs.assignNumber("t2", 2),
    ]);
    expect(await tabKeys(store, "assigned")).toEqual(["IY-1"]);
  });
});
