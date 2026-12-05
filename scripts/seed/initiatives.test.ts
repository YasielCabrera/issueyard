/** @module-tag slow */
// 16 "Shared harnesses": `--initiatives` adds two initiatives over the seeded
// projects, with target dates and linked tickets, through the product's own
// paths: the index lists them with the tickets that were linked.
import { expect, it } from "vitest";
import { startSeededTracker } from "../../tests/harness/seed/index.js";
import { until } from "../../tests/harness/tracker/index.js";
import { seedTracker } from "./tracker.js";

type Listed = {
  rows: {
    title: string;
    status: string;
    targetDate: string | null;
    projectIds: string[];
    progress: { total: number };
  }[];
};

it("seeds two initiatives that the index lists with their linked tickets", async () => {
  const tracker = await startSeededTracker(11);
  try {
    const owner = await tracker.identity("alice");
    const result = await seedTracker(
      {
        url: tracker.switchboard.url,
        owner,
        renown: tracker.renown,
        inProcess: {
          client: tracker.switchboard.client,
          timeline: tracker.timeline,
        },
      },
      { seed: 11, tickets: 4, projects: 2, members: 0, initiatives: true },
    );
    const list = async () => {
      const response = await fetch(
        `${tracker.switchboard.url}/graphql/ticket-landia`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${await owner.bearerToken()}`,
          },
          body: JSON.stringify({
            query: `query ($w: PHID!) { initiatives(workspaceId: $w) { rows { title status targetDate projectIds progress { total } } } }`,
            variables: { w: result.workspaceId },
          }),
        },
      );
      const body = (await response.json()) as {
        data?: { initiatives: Listed };
      };
      return body.data?.initiatives.rows ?? [];
    };
    const rows = await until(
      list,
      (found) =>
        found.length === 2 &&
        found.reduce((sum, row) => sum + row.progress.total, 0) === 4,
      90_000,
    );
    expect(rows.map((row) => row.title).sort()).toEqual([
      "Reliability push",
      "Self-serve onboarding",
    ]);
    for (const row of rows) {
      expect(row.targetDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(row.projectIds.sort()).toEqual([...result.projectIds].sort());
      expect(row.progress.total).toBe(2);
    }
  } finally {
    await tracker.stop();
  }
}, 240_000);
