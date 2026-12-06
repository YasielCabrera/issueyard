import type { Action } from "document-model";
import { describe, expect, it } from "vitest";
import {
  ALICE,
  ALICE_KEY,
  fixture,
} from "../../tests/harness/operations/fixtures.js";
import { down, up } from "./migrations.js";
import { AllocatorService } from "./service.js";
import * as store from "./store.js";
import {
  TICKET,
  World,
  openDb,
} from "../../tests/harness/operations/allocator-world.js";

function clockAt(start: number) {
  const clock = { now: start };
  return { clock, read: () => new Date(clock.now) };
}

describe("allocator", () => {
  // AC 02-3 (the reducer's NumberAlreadyAssigned is document-models/ticket/v1/tests/system.test.ts)
  it("numbers tickets 1 to n once each while every operation reaches three instances twice", async () => {
    const handle = await openDb();
    const world = new World();
    const instances = [0, 1, 2].map(
      () => new AllocatorService(handle, world.dispatcher, world.ownership),
    );
    for (let index = 0; index < 100; index += 1) {
      const created = world.create(`t${index}`, "p1");
      for (const instance of instances) {
        await instance.onOperations([created]);
        await instance.onOperations([created]);
      }
    }
    await world.drain(...instances, ...instances);

    const numbers = [...world.tickets.values()].map((ticket) => ticket.number);
    expect(numbers.sort((a, b) => a! - b!)).toEqual(
      Array.from({ length: 100 }, (_, index) => index + 1),
    );
    expect(world.count("ASSIGN_NUMBER")).toBe(100);
    expect(world.count("RAISE_NUMBER_FLOOR")).toBe(1);
    const assigned = world.dispatched.filter((d) => d.type === "ASSIGN_NUMBER");
    expect(new Set(assigned.map((d) => d.documentId)).size).toBe(100);
    // A sweep finds every number stored, so no numbered ticket gets another.
    expect(await instances[0].sweep({ graceMs: 0 })).toEqual({
      numbers: 0,
      floors: 0,
    });
    expect(world.count("ASSIGN_NUMBER")).toBe(100);
  });

  it("never returns one number to two concurrent takers", async () => {
    const handle = await openDb();
    const taken = await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        store.takeNumber(handle, `t${index}`, "p1", new Date()),
      ),
    );
    const numbers = taken.map((entry) => entry!.number).sort((a, b) => a - b);
    expect(numbers).toEqual(
      Array.from({ length: 50 }, (_, index) => index + 1),
    );
    const again = (await store.takeNumber(handle, "t7", "p1", new Date()))!;
    expect(again.fresh).toBe(false);
    expect(again.number).toBe(taken[7]!.number);
  });

  it("counts the numbers and floors of a project that no operation shows yet", async () => {
    const handle = await openDb();
    expect(await store.undispatchedCount(handle, [])).toBe(0);
    expect(await store.undispatchedCount(handle, ["p1"])).toBe(0);
    await store.takeNumber(handle, "t1", "p1", new Date());
    await store.takeNumber(handle, "t2", "p2", new Date());
    const one = await store.undispatchedCount(handle, ["p1"]);
    expect(one).toBeGreaterThan(0);
    expect(await store.undispatchedCount(handle, ["p1", "p2"])).toBe(
      one + (await store.undispatchedCount(handle, ["p2"])),
    );
    await store.recordStoredNumber(
      handle,
      { ticketId: "t1", projectId: "p1", number: 1, at: new Date() },
      new Date(),
    );
    expect(await store.undispatchedCount(handle, ["p1"])).toBeLessThan(one);
  });

  // AC 02-11
  it("forgets the rows of a workspace that moved away and keeps another's", async () => {
    const handle = await openDb();
    await store.takeNumber(handle, "t1", "p1", new Date());
    await store.takeNumber(handle, "t2", "p2", new Date());
    await store.reserveKey(handle, "w1", "AB", "p1", new Date());
    await store.reserveKey(handle, "w2", "CD", "p2", new Date());
    await store.reserveSlug(handle, "one", "w1", new Date());
    await store.reserveSlug(handle, "two", "w2", new Date());
    await store.forgetWorkspace(handle, "w1", ["p1"], "one");
    expect(await store.undispatchedCount(handle, ["p1"])).toBe(0);
    expect(await store.undispatchedCount(handle, ["p2"])).toBeGreaterThan(0);
    const keys = await handle
      .selectFrom("key_reservations")
      .selectAll()
      .execute();
    expect(keys.map((row) => row.workspace_id)).toEqual(["w2"]);
    const slugs = await handle
      .selectFrom("slug_reservations")
      .selectAll()
      .execute();
    expect(slugs.map((row) => row.slug)).toEqual(["two"]);
    await store.reserveSlug(handle, "one", "w3", new Date());
  });

  // AC 02-8
  it("numbers a ticket whose dispatch was lost between the commit and a restart", async () => {
    const handle = await openDb();
    const world = new World();
    const time = clockAt(Date.UTC(2026, 0, 1));
    const lost = world.create("lost", "p1");
    // The first process commits the number and stops before it dispatches.
    const committed = (await store.takeNumber(
      handle,
      "lost",
      "p1",
      time.read(),
      lost.operation.id,
    ))!;

    const restarted = new AllocatorService(
      handle,
      world.dispatcher,
      world.ownership,
      time.read,
    );
    await restarted.onOperations([lost]);
    // The floor of the project's first number is an intent with no grace.
    expect(await restarted.sweep()).toEqual({ numbers: 0, floors: 1 });
    expect(world.tickets.get("lost")!.number).toBeNull();

    time.clock.now += 60_001;
    const swept = await restarted.sweep();
    expect(swept.numbers).toBe(1);
    await world.drain(restarted);
    expect(world.tickets.get("lost")!.number).toBe(committed.number);

    await restarted.onOperations([world.create("next", "p1")]);
    await world.drain(restarted);
    expect(world.tickets.get("next")!.number).toBe(committed.number + 1);
    expect(await restarted.sweep()).toEqual({ numbers: 0, floors: 0 });
  });

  it("gives a ticket moved from A to B and back three numbers, two of them MOVED_OUT", async () => {
    const handle = await openDb();
    const world = new World();
    const service = new AllocatorService(
      handle,
      world.dispatcher,
      world.ownership,
    );
    await service.onOperations([world.create("t", "A")]);
    await world.drain(service);
    await service.onOperations([world.move("t", "B")]);
    await world.drain(service);
    await service.onOperations([world.move("t", "A")]);
    await world.drain(service);

    const rows = await handle
      .selectFrom("ticket_numbers")
      .select(["project_id", "number", "state"])
      .where("ticket_id", "=", "t")
      .orderBy("assigned_at")
      .execute();
    expect(rows).toEqual([
      { project_id: "A", number: 1, state: "MOVED_OUT" },
      { project_id: "B", number: 1, state: "MOVED_OUT" },
      { project_id: "A", number: 2, state: "ACTIVE" },
    ]);
    expect(world.tickets.get("t")).toMatchObject({ projectId: "A", number: 2 });
  });

  it("raises the old project's floor when a move supersedes a number before it arrives", async () => {
    const handle = await openDb();
    const world = new World();
    const service = new AllocatorService(
      handle,
      world.dispatcher,
      world.ownership,
    );
    await service.onOperations([world.create("first", "A")]);
    await world.drain(service);
    await service.onOperations([world.create("t", "A")]);
    // A's number for t is in flight when t moves to B.
    const moved = world.move("t", "B");
    await world.drain(service);
    await service.onOperations([moved]);
    await world.drain(service);
    expect(world.tickets.get("t")).toMatchObject({ projectId: "B", number: 1 });
    expect(world.floors.get("A")).toBe(2);
  });

  // AC 02-15
  it("raises the counter above a stored number from an older backup's owner", async () => {
    const handle = await openDb();
    const world = new World();
    const service = new AllocatorService(
      handle,
      world.dispatcher,
      world.ownership,
    );
    await service.onOperations([world.create("a", "p1")]);
    await world.drain(service);
    world.tickets.set("restored", {
      projectId: "p1",
      number: null,
      formerNumbers: [],
    });
    await world.dispatcher.execute("restored", "main", [
      {
        type: "ASSIGN_NUMBER",
        input: { number: 40, projectId: "p1" },
      } as Action,
    ]);
    await world.drain(service);
    await service.onOperations([world.create("next", "p1")]);
    await world.drain(service);
    expect(world.tickets.get("next")!.number).toBe(41);
  });

  // AC 02-13
  it("repairs a duplicate number once: the older assignment keeps it and the other is renumbered", async () => {
    const handle = await openDb();
    const world = new World();
    const instances = [0, 1].map(
      () => new AllocatorService(handle, world.dispatcher, world.ownership),
    );
    for (const id of ["a", "b", "c"]) {
      await instances[0].onOperations([world.create(id, "p1")]);
      await world.drain(...instances);
    }
    // A second owner gave "late" the number 2, which "b" already carries.
    world.tickets.set("late", {
      projectId: "p1",
      number: null,
      formerNumbers: [],
    });
    await world.dispatcher.execute("late", "main", [
      {
        type: "ASSIGN_NUMBER",
        input: { number: 2, projectId: "p1" },
      } as Action,
    ]);
    await world.drain(...instances, ...instances);

    expect(world.count("RENUMBER")).toBe(1);
    expect(world.tickets.get("b")!.number).toBe(2);
    expect(world.tickets.get("late")).toMatchObject({
      number: 4,
      formerNumbers: [{ projectId: "p1", number: 2, reason: "DUPLICATE" }],
    });
    expect(await store.lookupNumber(handle, "p1", 2)).toMatchObject({
      ticket_id: "b",
      state: "ACTIVE",
    });
    expect(await instances[0].sweep({ graceMs: 0 })).toEqual({
      numbers: 0,
      floors: 0,
    });
  });

  // AC 02-14
  it("gives no number again after a rebuild, the deleted ticket's included", async () => {
    const handle = await openDb();
    const world = new World();
    const service = new AllocatorService(
      handle,
      world.dispatcher,
      world.ownership,
    );
    for (const id of ["a", "b", "c"]) {
      await service.onOperations([world.create(id, "p1")]);
      await world.drain(service);
    }
    world.tickets.delete("c");
    await service.onOperations([
      fixture({
        documentId: "c",
        documentType: TICKET,
        type: "DELETE_DOCUMENT",
        scope: "document",
        input: { documentId: "c" },
        signer: { address: ALICE, appKey: ALICE_KEY },
      }),
    ]);
    await world.drain(service);
    expect(world.floors.get("p1")).toBe(3);

    await down(handle);
    await up(handle);
    const repairs = await store.rebuild(
      handle,
      {
        workspaces: [{ id: "w1", slug: "acme" }],
        projects: [{ id: "p1", workspaceId: "w1", key: "TL", numberFloor: 3 }],
        tickets: [...world.tickets].map(([id, ticket]) => ({
          id,
          projectId: ticket.projectId,
          number: ticket.number,
          numberAssignedAt: new Date(0),
          formerNumbers: ticket.formerNumbers,
        })),
        deletedKeys: [],
      },
      new Date(),
    );
    expect(repairs).toEqual([]);
    await service.onOperations([world.create("d", "p1")]);
    await world.drain(service);
    expect(world.tickets.get("d")!.number).toBe(4);
    await expect(
      store.reserveKey(handle, "w1", "tl", "p2", new Date()),
    ).rejects.toMatchObject({
      code: "DUPLICATE_KEY",
    });
    await expect(
      store.reserveSlug(handle, "acme", "w2", new Date()),
    ).rejects.toMatchObject({
      code: "SLUG_TAKEN",
    });
  });

  it("renumbers one of two tickets that a rebuild finds with one number", async () => {
    const handle = await openDb();
    const ticket = (id: string, at: number) => ({
      id,
      projectId: "p1",
      number: 5,
      numberAssignedAt: new Date(at),
      formerNumbers: [],
    });
    const repairs = await store.rebuild(
      handle,
      {
        workspaces: [],
        projects: [{ id: "p1", workspaceId: "w1", key: "TL", numberFloor: 1 }],
        tickets: [ticket("late", 2000), ticket("early", 1000)],
        deletedKeys: [],
      },
      new Date(),
    );
    expect(repairs).toEqual([
      { ticketId: "late", projectId: "p1", number: 6, replaces: 5 },
    ]);
  });

  it("ignores an ASSIGN_NUMBER signed by a member and works only for workspaces it owns", async () => {
    const handle = await openDb();
    const world = new World();
    const service = new AllocatorService(
      handle,
      world.dispatcher,
      world.ownership,
    );
    world.tickets.set("t", { projectId: "p1", number: 9, formerNumbers: [] });
    await service.onOperations([
      fixture({
        documentId: "t",
        documentType: TICKET,
        type: "ASSIGN_NUMBER",
        input: { number: 9, projectId: "p1" },
        signer: { address: ALICE, appKey: ALICE_KEY },
        state: world.tickets.get("t"),
      }),
    ]);
    expect(await store.lookupNumber(handle, "p1", 9)).toBeUndefined();

    const replica = new AllocatorService(handle, world.dispatcher, {
      hostKey: "did:key:replica",
      botKeysOfProject: (projectId) =>
        world.ownership.botKeysOfProject(projectId),
    });
    await replica.onOperations([world.create("u", "p1")]);
    expect(world.dispatched).toEqual([]);
  });

  it("reserves keys case-insensitively and fixes a key once a number is taken", async () => {
    const handle = await openDb();
    await store.reserveKey(handle, "w1", "TL", "p1", new Date());
    await store.reserveKey(handle, "w1", "TL", "p1", new Date());
    await expect(
      store.reserveKey(handle, "w1", "tl", "p2", new Date()),
    ).rejects.toMatchObject({
      code: "DUPLICATE_KEY",
    });
    await store.reserveKey(handle, "w2", "TL", "p3", new Date());
    await store.reserveKey(handle, "w1", "API", "p1", new Date());
    await store.reserveKey(handle, "w1", "TL", "p2", new Date());
    await store.takeNumber(handle, "t", "p1", new Date());
    await expect(
      store.reserveKey(handle, "w1", "WEB", "p1", new Date()),
    ).rejects.toMatchObject({
      code: "KEY_FIXED",
    });
  });

  it("holds a released slug for 30 days", async () => {
    const handle = await openDb();
    const released = new Date(Date.UTC(2026, 0, 1));
    await store.reserveSlug(handle, "acme", "w1", released);
    await store.releaseSlug(handle, "acme", "w1", released);
    const day = 24 * 60 * 60 * 1000;
    await expect(
      store.reserveSlug(
        handle,
        "acme",
        "w2",
        new Date(released.getTime() + 29 * day),
      ),
    ).rejects.toMatchObject({ code: "SLUG_TAKEN" });
    await store.reserveSlug(
      handle,
      "acme",
      "w2",
      new Date(released.getTime() + 31 * day),
    );
  });
});
