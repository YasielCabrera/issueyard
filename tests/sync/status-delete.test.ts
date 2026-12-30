// 05 "Status settings": a status is deleted only with a replacement of the
// same category, and every issue that used it ends in the replacement:
// the issues the index lists when the delete arrives, and an issue a
// device moved into the status offline before it heard of the delete. The
// board's "No status" group stays empty once the automation has run.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Project } from "../../document-models/project/index.js";
import { Issue } from "../../document-models/issue/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  createIssueOn,
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import { trackerDevice } from "../harness/tracker/peer.js";
import {
  readOperations,
  stateOf,
  type ClientPeer,
} from "../harness/two-reactors/index.js";

let tracker: Tracker;
let alice: TestIdentity;
let workspace: TrackerWorkspace;
let projectId: string;
const peers: ClientPeer[] = [];

type Status = { id: string; name: string; category: string };

const GROUPS = `query ($w: PHID!, $p: PHID!) {
  issueGroups(query: { workspaceId: $w, projectId: $p, group: STATUS, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }) {
    key count
  }
}`;

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "statuses");
  projectId = await tracker.createProject(alice, workspace, "ST");
}, 120_000);

afterAll(async () => {
  for (const peer of peers) await peer.stop();
  await tracker?.stop();
});

describe("deleting a status", () => {
  // AC 05-6
  it("needs a replacement of the same category, and leaves every issue in it and none under No status", async () => {
    const owner = tracker.switchboard.client;
    const statuses = (await stateOf<{ statuses: Status[] }>(owner, projectId))!
      .statuses;
    const byName = (name: string) => statuses.find((s) => s.name === name)!;
    const review = byName("In Review");
    const progress = byName("In Progress");
    const done = byName("Done");
    expect(review.category).toBe(progress.category);

    const into = (statusId: string) =>
      Issue.actions.setStatus({
        statusId,
        sortKey: "a1",
        at: new Date().toISOString(),
      });
    const listed: string[] = [];
    for (const title of ["One", "Two"]) {
      const id = await tracker.createIssue(workspace, projectId, title);
      await (
        await owner.write.execute(id, "main", [into(review.id)])
      ).readable;
      listed.push(id);
    }
    // The device creates the third issue, so it already holds the document.
    // Pulling an issue the owner just created sometimes applies CREATE_DOCUMENT
    // twice and dead-letters the copy, and a dead-lettered copy never sends
    // the offline edit.
    const { peer, pull } = await trackerDevice(
      tracker,
      peers,
      workspace.driveId,
      "laptop",
      alice,
    );
    await until(
      async () => (pull(), peer.client.read.get(projectId).catch(() => null)),
      (document) => document !== null,
      30_000,
    );
    const todo = statuses.find((status) => status.category === "UNSTARTED")!;
    const late = await createIssueOn(peer.client, workspace, {
      projectId,
      title: "Three",
      statusId: todo.id,
    });
    await until(
      async () => (
        pull(),
        stateOf<{ title: string; number?: number }>(owner, late)
      ),
      (state) => state?.title === "Three" && typeof state.number === "number",
      30_000,
    );
    peer.link.online = false;
    await (
      await peer.client.write.execute(late, "main", [into(review.id)])
    ).readable;

    // A replacement in another category is refused, and the status stays.
    const refused = await owner.write.execute(projectId, "main", [
      Project.actions.deleteStatus({
        id: review.id,
        reassignTo: done.id,
        at: new Date().toISOString(),
      }),
    ]);
    await refused.readable;
    // The reducer threw, so the operation is stored with its error and the
    // state doesn't change.
    const deletes = (await readOperations(owner, projectId)).filter(
      (operation) => operation.type === "DELETE_STATUS",
    );
    expect(deletes).toHaveLength(1);
    expect(deletes[0].error).toMatch(
      /ReassignCategoryMismatch|REASSIGN_CATEGORY_MISMATCH/,
    );
    expect(
      (await stateOf<{ statuses: Status[] }>(owner, projectId))!.statuses.map(
        (s) => s.id,
      ),
    ).toContain(review.id);

    await (
      await owner.write.execute(projectId, "main", [
        Project.actions.deleteStatus({
          id: review.id,
          reassignTo: progress.id,
          at: new Date().toISOString(),
        }),
      ])
    ).readable;
    for (const id of listed)
      expect(
        (
          await until(
            () => stateOf<{ statusId: string }>(owner, id),
            (state) => state?.statusId === progress.id,
            15_000,
          )
        )?.statusId,
      ).toBe(progress.id);

    // The device comes back: its offline move lands in a deleted status,
    // and the owner moves the issue on to the replacement.
    peer.link.online = true;
    const settled = await until(
      async () => (pull(), stateOf<{ statusId: string }>(owner, late)),
      (state) => state?.statusId === progress.id,
      30_000,
    );
    expect(settled?.statusId).toBe(progress.id);
    expect(
      (
        await until(
          async () => (
            pull(),
            stateOf<{ statusId: string }>(peer.client, late)
          ),
          (state) => state?.statusId === progress.id,
          30_000,
        )
      )?.statusId,
    ).toBe(progress.id);

    const groups = await until(
      () =>
        tracker.call<{ issueGroups: { key: string; count: number }[] }>(
          GROUPS,
          { w: workspace.workspaceId, p: projectId },
          alice,
        ),
      (result) =>
        result.data?.issueGroups.find((g) => g.key === `status:${progress.id}`)
          ?.count === 3,
      15_000,
    );
    expect(groups.errors).toEqual([]);
    const keys = groups.data!.issueGroups.map((g) => g.key);
    expect(keys).not.toContain("status:none");
    expect(keys).not.toContain(`status:${review.id}`);
  }, 180_000);
});
