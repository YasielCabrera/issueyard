/** @module-tag slow */
import { describe, expect, it } from "vitest";
import { AllocatorService } from "./service.js";
import {
  World,
  openDb,
} from "../../tests/harness/operations/allocator-world.js";

describe("allocator at 5,000 tickets", () => {
  // AC 02-12
  it("gives 5,000 tickets of one project the numbers 1 to 5,000 and the project one operation", async () => {
    const handle = await openDb();
    const world = new World();
    const service = new AllocatorService(
      handle,
      world.dispatcher,
      world.ownership,
    );
    const created = Array.from({ length: 5000 }, (_, index) =>
      world.create(`t${index}`, "p1"),
    );
    await service.onOperations(created);
    await world.drain(service);
    const numbers = world.dispatched
      .filter((d) => d.type === "ASSIGN_NUMBER")
      .map((d) => d.input.number)
      .sort((a, b) => a - b);
    expect(numbers).toEqual(
      Array.from({ length: 5000 }, (_, index) => index + 1),
    );
    expect(world.dispatched.filter((d) => d.documentId === "p1")).toEqual([
      {
        documentId: "p1",
        type: "RAISE_NUMBER_FLOOR",
        input: expect.objectContaining({ number: 1 }) as unknown,
      },
    ]);
    expect(await service.sweep({ graceMs: 0 })).toEqual({
      numbers: 0,
      floors: 0,
    });
    // The file's budget: CI shards by file and keeps each under 20 seconds.
  }, 60_000);
});
