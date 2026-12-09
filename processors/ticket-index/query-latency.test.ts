import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, describe, expect, it } from "vitest";
import { TestClock } from "../../tests/harness/clock/index.js";
import {
  LATENCY_NAMESPACE,
  p95,
  QueryLatency,
  upLatency,
  type LatencyDB,
} from "./query-latency.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

async function openIndex() {
  db = createTestRelationalDb();
  const store = await db.createNamespace<LatencyDB>(LATENCY_NAMESPACE);
  await upLatency(store);
  await upLatency(store);
  return store;
}

const rows = (store: Awaited<ReturnType<typeof openIndex>>) =>
  store
    .selectFrom("index_query_latency")
    .select(["minute", "query", "count", "p95_ms"])
    .orderBy("minute")
    .orderBy("query")
    .execute();

describe("index query latency (15 Monitoring)", () => {
  it("takes the nearest-rank p95", () => {
    const samples = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(p95(samples)).toBe(95);
    expect(p95([7])).toBe(7);
    expect(p95([1, 2, 300])).toBe(300);
  });

  it("writes each query's p95 for finished minutes only, and prunes after a day", async () => {
    const store = await openIndex();
    const clock = new TestClock("2026-12-08T10:00:10.000Z");
    const latency = new QueryLatency(clock);
    for (let i = 1; i <= 20; i++) latency.record("listTickets", i * 10);
    latency.record("searchTickets", 12);
    await latency.flush(store);
    expect(await rows(store)).toEqual([]);

    clock.set("2026-12-08T10:01:05.000Z");
    latency.record("listTickets", 5);
    await latency.flush(store);
    expect(await rows(store)).toEqual([
      {
        minute: new Date("2026-12-08T10:00:00.000Z"),
        query: "listTickets",
        count: 20,
        p95_ms: 190,
      },
      {
        minute: new Date("2026-12-08T10:00:00.000Z"),
        query: "searchTickets",
        count: 1,
        p95_ms: 12,
      },
    ]);

    clock.set("2026-12-09T10:01:30.000Z");
    await latency.flush(store);
    expect(await rows(store)).toEqual([
      {
        minute: new Date("2026-12-08T10:01:00.000Z"),
        query: "listTickets",
        count: 1,
        p95_ms: 5,
      },
    ]);
  });

  it("times a query that throws", async () => {
    const store = await openIndex();
    const clock = new TestClock("2026-12-08T10:00:00.000Z");
    const latency = new QueryLatency(clock);
    await expect(
      latency.time("ticketGroups", () => Promise.reject(new Error("no"))),
    ).rejects.toThrow("no");
    clock.advance(60_000);
    await latency.flush(store);
    expect((await rows(store)).map((row) => row.query)).toEqual([
      "ticketGroups",
    ]);
  });
});
