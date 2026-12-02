// 05 "Status settings": a status is deleted only with a replacement of the
// same category, and every ticket that used it ends in the replacement:
// the tickets the index lists when the delete arrives, and a ticket a
// device moved into the status offline before it heard of the delete. The
// board's "No status" group stays empty once the automation has run.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountV1,
  ProjectV1,
  TicketV1,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.js";
import { Project } from "../../document-models/project/index.js";
import { Ticket } from "../../document-models/ticket/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import {
  readOperations,
  startClientPeer,
  type ClientPeer,
} from "../harness/two-reactors/index.js";

let tracker: Tracker;
let alice: TestIdentity;
let workspace: TrackerWorkspace;
let projectId: string;
let peer: ClientPeer | undefined;

type Status = { id: string; name: string; category: string };

const GROUPS = `query ($w: PHID!, $p: PHID!) {
  ticketGroups(query: { workspaceId: $w, projectId: $p, group: STATUS, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }) {
    key count
  }
}`;

async function stateOf<T>(client: ClientPeer["client"], id: string) {
  const document = await client.read.get(id).catch(() => null);
  return document
    ? (document.state as unknown as { global: T }).global
    : undefined;
}

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "statuses");
  projectId = await tracker.createProject(alice, workspace, "ST");
}, 120_000);

afterAll(async () => {
  await peer?.stop();
  await tracker?.stop();
});

describe("deleting a status", () => {
  // AC 05-6
  it("needs a replacement of the same category, and leaves every ticket in it and none under No status", async () => {
    const owner = tracker.switchboard.client;
    const statuses = (await stateOf<{ statuses: Status[] }>(owner, projectId))!
      .statuses;
    const byName = (name: string) => statuses.find((s) => s.name === name)!;
    const review = byName("In Review");
    const progress = byName("In Progress");
    const done = byName("Done");
    expect(review.category).toBe(progress.category);

    const into = (statusId: string) =>
      Ticket.actions.setStatus({
        statusId,
        sortKey: "a1",
        at: new Date().toISOString(),
      } as never);
    const listed: string[] = [];
    for (const title of ["One", "Two"]) {
      const id = await tracker.createTicket(workspace, projectId, title);
      await (
        await owner.write.execute(id, "main", [into(review.id)])
      ).readable;
      listed.push(id);
    }
    const late = await tracker.createTicket(workspace, projectId, "Three");

    // A device holds the third ticket, then goes offline and moves it into
    // the status that is about to be deleted.
    const [group, drive] = await Promise.all(
      ["powerhouse/reactor-group", "powerhouse/reactor-drive"].map((type) =>
        owner.read.getDocumentModelModule(type),
      ),
    );
    peer = await startClientPeer({
      name: "laptop",
      identity: alice,
      renown: tracker.renown,
      switchboard: tracker.switchboard,
      documentModels: [
        group,
        drive,
        AccountV1,
        ProjectV1,
        TicketV1,
        ViewV1,
        WorkspaceV1,
      ],
    });
    const remote = await peer.attachDrive(workspace.driveId);
    const pull = () => peer!.syncManager.triggerPull(remote);
    await until(
      async () => (pull(), stateOf<{ title: string }>(peer!.client, late)),
      (state) => state?.title === "Three",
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
    // and the owner moves the ticket on to the replacement.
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
            stateOf<{ statusId: string }>(peer!.client, late)
          ),
          (state) => state?.statusId === progress.id,
          30_000,
        )
      )?.statusId,
    ).toBe(progress.id);

    const groups = await until(
      () =>
        tracker.call<{ ticketGroups: { key: string; count: number }[] }>(
          GROUPS,
          { w: workspace.workspaceId, p: projectId },
          alice,
        ),
      (result) =>
        result.data?.ticketGroups.find((g) => g.key === `status:${progress.id}`)
          ?.count === 3,
      15_000,
    );
    expect(groups.errors).toEqual([]);
    const keys = groups.data!.ticketGroups.map((g) => g.key);
    expect(keys).not.toContain("status:none");
    expect(keys).not.toContain(`status:${review.id}`);
  }, 180_000);
});
