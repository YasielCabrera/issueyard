// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { t } from "../../strings/index.js";
import {
  ALICE,
  BOB,
  project,
  ticket,
  workspace,
} from "../testing/documents.js";
import { renderTicket } from "../testing/ticket-harness.js";
import { watchAction } from "./watching.js";

afterEach(cleanup);

const members = [
  { address: ALICE, handle: "alice", displayName: "Alice" },
  { address: BOB, handle: "bob", displayName: "Bob" },
];

function open(role: "member" | "admin", me: string) {
  const iy = project({ key: "IY" });
  const harness = renderTicket({
    ticket: ticket({ projectId: iy.header.id, number: 1 }),
    projects: [iy],
    workspace: workspace({ members }),
    role,
    me,
  });
  return harness;
}

const manage = async () => {
  await userEvent.click(
    await screen.findByRole("button", { name: t("watch.manage") }),
  );
  return await screen.findByText(t("watch.manage.title"));
};

describe("Manage watchers", () => {
  // AC 04-8, AC 11-25
  it("refuses a member's WATCH for another address and offers no add or remove control", async () => {
    const harness = open("member", BOB);
    await manage();
    expect(
      screen.queryByRole("button", {
        name: t("watch.remove", { name: "Alice" }),
      }),
    ).toBeNull();
    expect(screen.queryByText(t("watch.add"))).toBeNull();
    expect(() => watchAction({ me: BOB, role: "member" }, ALICE, true)).toThrow(
      t("watch.elsewhereRefused"),
    );
    expect(() =>
      watchAction({ me: BOB, role: "guest" }, ALICE, false),
    ).toThrow();
    expect(watchAction({ me: BOB, role: "guest" }, BOB, true).type).toBe(
      "WATCH",
    );
    expect(harness.dispatched.filter((d) => d.action.type === "WATCH")).toEqual(
      [],
    );
  });

  // AC 11-25
  it("applies an admin's add, and the person becomes an effective watcher", async () => {
    const harness = open("admin", ALICE);
    await manage();
    const add = (await screen.findByText(t("watch.add"))).parentElement!;
    await userEvent.click(within(add).getByRole("button", { name: "Bob" }));
    await waitFor(() =>
      expect(
        harness.dispatched.map((d) => [
          d.action.type,
          (d.action.input as { address: string }).address,
        ]),
      ).toContainEqual(["WATCH", BOB]),
    );
    expect(
      harness
        .ticket()
        .state.global.watchers.some(
          (w) => w.address.toLowerCase() === BOB && w.subscribed,
        ),
    ).toBe(true);
    await waitFor(() =>
      expect(screen.getByText(t("watch.reason.ADDED"))).toBeTruthy(),
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("watch.remove", { name: "Bob" }) }),
    );
    await waitFor(() =>
      expect(harness.dispatched.some((d) => d.action.type === "UNWATCH")).toBe(
        true,
      ),
    );
  });

  it("writes the opposite entry from the Watching toggle", async () => {
    const harness = open("member", BOB);
    await userEvent.click(
      await screen.findByRole("button", { name: t("ticket.watch.start") }),
    );
    await waitFor(() =>
      expect(harness.dispatched.map((d) => d.action.type)).toContain("WATCH"),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: t("ticket.watch.stop") }),
    );
    await waitFor(() =>
      expect(harness.dispatched.map((d) => d.action.type)).toContain("UNWATCH"),
    );
  });
});
