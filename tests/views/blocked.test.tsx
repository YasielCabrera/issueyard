// @vitest-environment happy-dom
// "Blocked by" from the issue panel to the board's tint (05 "Relations",
// 06 "Cards"): the relation lands on the blocker, the index marks the
// blocked issue, and its card is tinted until the blocker is done.
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { IssueIndex, type DB } from "../../processors/issue-index/index.js";
import * as reads from "../../subgraphs/issueyard/reads.js";
import { documents } from "../harness/operations/documents.js";
import { ALICE as INDEX_ALICE } from "../harness/operations/fixtures.js";
import type { IssueRow } from "../../ui/lib/index-api.js";
import {
  project,
  issue,
  workspace as workspaceDocument,
} from "../../ui/screens/testing/documents.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { renderIssue } from "../../ui/screens/testing/issue-harness.js";
import { t } from "../../ui/strings/index.js";
import { IY, row } from "./fixture.js";
import { renderView, stubLayout } from "./harness.js";
import { resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

let db: IRelationalDb | undefined;
beforeAll(() => stubLayout());
afterEach(async () => {
  cleanup();
  resetReactor();
  await db?.destroy();
  db = undefined;
});

/** Adds "Blocked by IY-9" on IY-42 in the panel; returns what was dispatched. */
async function blockInPanel() {
  const iy = project({ key: "IY" });
  const iy42 = issue({
    projectId: iy.header.id,
    number: 42,
    title: "Blocked one",
  });
  const iy9 = issue({ projectId: iy.header.id, number: 9, title: "Blocker" });
  const h = renderIssue({
    issue: iy42,
    issues: [iy9],
    projects: [iy],
    workspace: workspaceDocument(),
    role: "member",
  });
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: t("issue.add.relation") }),
  );
  await user.click(
    await screen.findByRole("menuitem", { name: t("issue.relation.add") }),
  );
  const dialog = await screen.findByRole("dialog");
  await user.click(
    within(dialog).getByRole("button", {
      name: t("issue.relation.chooseIssue"),
    }),
  );
  await user.click(await screen.findByRole("option", { name: /Blocker/ }));
  await waitFor(() => expect(h.dispatched).toHaveLength(1));
  cleanup();
  return { dispatched: h.dispatched, iy9: iy9.header.id, iy42: iy42.header.id };
}

/** The index of a project holding IY-42 and IY-9, as the Switchboard keeps it. */
async function index() {
  db = createTestRelationalDb();
  const store = await db.createNamespace<DB>(IssueIndex.getNamespace("d"));
  const docs = documents();
  const issueIndex = new IssueIndex(
    IssueIndex.getNamespace("d"),
    {},
    store,
    "d",
    docs.resolver,
  );
  await issueIndex.initAndUpgrade();
  await issueIndex.onOperations([
    docs.initWorkspace(),
    docs.initProject("p1", "IY"),
    docs.initIssue("t42", "p1", { title: "Blocked one" }),
    docs.assignNumber("t42", 42),
    docs.initIssue("t9", "p1", { title: "Blocker" }),
    docs.assignNumber("t9", 9),
  ]);
  const scope = await reads.scopeOf(store, "w1", INDEX_ALICE, () =>
    Promise.resolve({ kind: "all" as const }),
  );
  const blocked = async () =>
    (await reads.issuesByIds(store, scope, ["t42"]))[0].blocked as boolean;
  return { docs, issueIndex, blocked };
}

const card = () => screen.getByRole("button", { name: /Blocked one/ });
const tinted = () =>
  card().querySelector("article")!.className.includes("bg-kanban-card-blocked");

describe("a blocked issue", () => {
  // AC 05-9
  it("stores Blocked by IY-9 on IY-9, and tints IY-42's card until IY-9 is completed or canceled", async () => {
    const panel = await blockInPanel();
    // The relation is written to the blocker, pointing at IY-42.
    expect(panel.dispatched[0]).toMatchObject({
      id: panel.iy9,
      action: {
        type: "ADD_RELATION",
        input: { kind: "BLOCKS", targetIssueId: panel.iy42 },
      },
    });

    const { docs, issueIndex, blocked } = await index();
    const relate = () =>
      docs.issueOp("t9", "ADD_RELATION", (s) =>
        s.relations.push({
          id: "r1",
          kind: "BLOCKS",
          targetIssueId: "t42",
          createdAt: "2026-01-01T00:00:00Z",
        }),
      );
    await issueIndex.onOperations([relate()]);
    const states: boolean[] = [await blocked()];
    await issueIndex.onOperations([
      docs.issueOp("t9", "SET_STATUS", (s) => (s.statusId = "done")),
    ]);
    states.push(await blocked());
    await issueIndex.onOperations([
      docs.issueOp("t9", "SET_STATUS", (s) => (s.statusId = "todo")),
    ]);
    states.push(await blocked());
    await issueIndex.onOperations([
      docs.issueOp("t9", "SET_STATUS", (s) => (s.statusId = "canceled")),
    ]);
    states.push(await blocked());
    expect(states).toEqual([true, false, true, false]);

    // The board shows the index's answer: tinted, then plain once IY-9 is done.
    const api = new FakeIndexApi();
    const blockedRow: IssueRow = row({
      title: "Blocked one",
      key: "IY-42",
      projectId: IY.id,
      blocked: true,
      relationCount: 1,
    });
    api.rows = [blockedRow];
    renderView({ index: api });
    await waitFor(() => expect(tinted()).toBe(true));
    api.rows = [{ ...blockedRow, blocked: false }];
    act(() =>
      api.push({
        cursor: "2",
        changes: [{ kind: "ISSUE", id: blockedRow.id }],
        reset: false,
      }),
    );
    await waitFor(() => expect(tinted()).toBe(false));
  });
});
