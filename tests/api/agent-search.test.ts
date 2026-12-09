// iy_search over tickets and plans (10 "Discovery", criterion 14). Plans
// are found from the index's `plans` rows, by ref or title, never by body.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  callChecked,
  pairAgent,
  structured,
  useRenownDouble,
  type PairedAgent,
} from "../harness/agents/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

type Search = {
  tickets: { ticket: { ref: string; title: string }; snippet?: string }[];
  plans: { ref: string; title: string }[];
};

let tracker: Tracker;
let restore: () => void;
let alice: TestIdentity;
let workspace: TrackerWorkspace;
let agent: PairedAgent;

const search = async (args: Record<string, unknown>) =>
  structured<Search>(await callChecked(agent, "iy_search", args));

beforeAll(async () => {
  tracker = await startTracker();
  restore = useRenownDouble(tracker);
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "acme");
  await tracker.createProject(alice, workspace, "IY");
  agent = await pairAgent(tracker, workspace, alice);
}, 60_000);

afterAll(async () => {
  agent?.dispose();
  restore?.();
  await tracker?.stop();
}, 30_000);

describe("iy_search", () => {
  it("ranks tickets by full text, with a snippet of the match", async () => {
    await callChecked(agent, "iy_ticket_create", {
      title: "Ship the importer",
      project: "IY",
      description: "Move every quokka record across before the freeze.",
    });
    const found = await until(
      () => search({ query: "quokka" }),
      (value) => value.tickets.length > 0,
      10_000,
    );
    expect(found.tickets[0].ticket.title).toBe("Ship the importer");
    expect(found.tickets[0].snippet).toContain("**quokka**");
  }, 15_000);

  // AC 10-14
  it("lists a ticket's plans for IY-n/, and finds a plan by a title word but not a body word", async () => {
    const ticket = structured<{ ticket: { ref: string } }>(
      await callChecked(agent, "iy_ticket_create", {
        title: "Planned work",
        project: "IY",
      }),
    ).ticket;
    for (const [title, body] of [
      ["Rollout checklist", "Only the body says zebra."],
      ["Database migration", "Steps."],
    ])
      await callChecked(agent, "iy_plan_create", {
        ticket: ticket.ref,
        title,
        body,
      });
    const listed = await until(
      () => search({ query: `${ticket.ref}/`, kinds: ["ticket", "plan"] }),
      (value) =>
        value.plans.length === 2 &&
        value.plans.every((plan) => !plan.ref.includes("·")),
      10_000,
    );
    expect(listed.plans.map((plan) => plan.title).sort()).toEqual([
      "Database migration",
      "Rollout checklist",
    ]);
    expect(listed.plans.map((plan) => plan.ref).sort()).toEqual([
      `${ticket.ref}/P1`,
      `${ticket.ref}/P2`,
    ]);

    const byTitle = await until(
      () => search({ query: "rollout", kinds: ["plan"] }),
      (value) => value.plans.length > 0,
      10_000,
    );
    expect(byTitle.plans.map((plan) => plan.title)).toEqual([
      "Rollout checklist",
    ]);
    expect(byTitle.tickets).toEqual([]);
    expect(
      (await search({ query: "zebra", kinds: ["ticket", "plan"] })).plans,
    ).toEqual([]);
  }, 30_000);
});
