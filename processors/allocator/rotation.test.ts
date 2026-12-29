import { expect, it } from "vitest";
import {
  openDb,
  World,
} from "../../tests/harness/operations/allocator-world.js";
import { BOT_KEY, fixture } from "../../tests/harness/operations/fixtures.js";
import { waitingAfterRotation } from "./recovery.js";
import { AllocatorService } from "./service.js";
import type { DocumentSource } from "../shared/index.js";

const board = {
  appKey: BOT_KEY,
  address: "0xAB",
  url: "https://owner.example",
};
function snapshot(previous: Partial<typeof board> = {}) {
  const doc = (id: string, global: unknown) => ({
    header: { id },
    state: { global },
  });
  const source: DocumentSource = {
    find({ type }, _, paging) {
      switch (type) {
        case "issueyard/workspace":
          return Promise.resolve({
            results: [
              doc("w", {
                switchboard: board,
                formerSwitchboards: [
                  { ...board, address: "0xab", appKey: "old", ...previous },
                ],
                projects: [{ projectId: "p" }],
              }),
            ],
          });
        case "issueyard/project":
          return Promise.resolve({
            results: [
              doc("p", { workspaceId: "w" }),
              doc("unregistered", { workspaceId: "w" }),
            ],
          });
        case "issueyard/issue":
          return Promise.resolve(
            paging?.cursor
              ? { results: [doc("waiting", { projectId: "p", number: null })] }
              : {
                  nextCursor: "more",
                  results: [
                    doc("existing", { projectId: "p", number: 7 }),
                    doc("other", { projectId: "unregistered", number: null }),
                  ],
                },
          );
      }
      throw new Error(type);
    },
    getOperations() {
      throw new Error("No history rewrite");
    },
  };
  return source;
}

it("limits same-wallet rotation to registered projects on the confirmed owner", async () => {
  const items = await waitingAfterRotation(snapshot(), BOT_KEY, "w");
  expect(items.map((item) => item.id)).toEqual(["waiting"]);
  for (const source of [
    snapshot({ url: "https://other.example" }),
    snapshot({ address: "0xCD" }),
    snapshot({ appKey: BOT_KEY }),
  ])
    expect(await waitingAfterRotation(source, BOT_KEY)).toEqual([]);
  expect(await waitingAfterRotation(snapshot(), "different")).toEqual([]);
  expect(await waitingAfterRotation(snapshot(), BOT_KEY, "another")).toEqual(
    [],
  );
});

it("takes a number once across an owner confirmation, duplicate deliveries and restart", async () => {
  const db = await openDb();
  const world = new World();
  world.create("waiting", "p");
  const open = () =>
    new AllocatorService(db, world.dispatcher, {
      ...world.ownership,
      waitingAfterRotation: (id) =>
        waitingAfterRotation(snapshot(), BOT_KEY, id),
    });
  const service = open();
  const op = fixture({
    documentType: "issueyard/workspace",
    documentId: "w",
    type: "SET_SWITCHBOARD",
    input: { switchboard: board },
  });
  await service.onOperations([op, op]);
  expect(world.queue.filter((i) => i.documentId === "waiting")).toHaveLength(1);
  await world.drain(service);
  await open().sweep();
  expect(
    world.dispatched.filter((d) => d.type === "ASSIGN_NUMBER"),
  ).toHaveLength(1);
  expect(world.issues.get("waiting")?.number).toBe(1);
});
