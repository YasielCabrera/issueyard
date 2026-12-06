// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { Role } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { workspace } from "../testing/documents.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { MoveWorkspaceEntry } from "./move-workspace-section.js";
import { moveOffered } from "./move-workspace-steps.js";

afterEach(cleanup);

const LOCAL = "http://127.0.0.1:7879";
const HOME = "https://home.test";
const facts = {
  role: "owner" as Role | null,
  ownerKey: "did:key:bot",
  localKey: "did:key:bot",
  homeUrl: HOME as string | null,
  localOrigin: LOCAL as string | undefined,
};

describe("who is offered the move", () => {
  // AC 04-16, AC 12-19
  it("offers it to an owner, on the desktop that owns the workspace, when the home is hosted", () => {
    expect(moveOffered(facts)).toBe(true);
    for (const role of ["admin", "member", "guest", null] as const)
      expect(moveOffered({ ...facts, role })).toBe(false);
    expect(moveOffered({ ...facts, localKey: "did:key:other" })).toBe(false);
    expect(moveOffered({ ...facts, localKey: undefined })).toBe(false);
    expect(moveOffered({ ...facts, homeUrl: LOCAL })).toBe(false);
    expect(moveOffered({ ...facts, homeUrl: "http://localhost:7000" })).toBe(
      false,
    );
    expect(moveOffered({ ...facts, homeUrl: null })).toBe(false);
    expect(moveOffered({ ...facts, localOrigin: undefined })).toBe(false);
  });
});

function entry(
  overrides: Partial<Parameters<typeof MoveWorkspaceEntry>[0]> = {},
) {
  const local = new FakeIndexApi();
  const cloud = new FakeIndexApi();
  const carried: string[][] = [];
  const uncarried: string[][] = [];
  const signed: unknown[] = [];
  const doc = workspace({ name: "Acme" });
  const props = {
    workspace: doc,
    role: "owner" as Role | null,
    homeUrl: HOME as string | null,
    localOrigin: LOCAL as string | undefined,
    localKey: "did:key:bot" as string | undefined,
    local: local as FakeIndexApi | undefined,
    apiFor: () => cloud,
    driveIds: ["drive-1"],
    sign: async (identity: unknown) => {
      signed.push(identity);
    },
    carry: async (_url: string, ids: readonly string[]) => {
      carried.push([...ids]);
    },
    uncarry: async (ids: readonly string[]) => {
      uncarried.push([...ids]);
    },
    ...overrides,
  };
  render(<MoveWorkspaceEntry {...props} />);
  return { local, cloud, carried, uncarried, signed };
}

describe("Settings → Workspace → Move workspace", () => {
  // AC 04-16, AC 12-19
  it("shows the entry only where the move is offered", () => {
    entry();
    expect(screen.getByRole("button", { name: t("move.open") })).toBeTruthy();
    cleanup();
    for (const hidden of [
      { role: "admin" as const },
      { localKey: "did:key:other" },
      { homeUrl: LOCAL },
      { homeUrl: null },
      { local: undefined },
    ]) {
      entry(hidden);
      expect(screen.queryByRole("button", { name: t("move.open") })).toBeNull();
      cleanup();
    }
  });

  // AC 04-16, AC 12-19
  it("names the cloud home and what must be connected again, then runs the phases in order and asks once more before the handover", async () => {
    const user = userEvent.setup();
    const { local, cloud, carried, signed } = entry();
    await user.click(screen.getByRole("button", { name: t("move.open") }));
    expect(screen.getByText(t("move.dialog.reconnect"))).toBeTruthy();
    expect(screen.getAllByText(/home\.test/).length).toBeGreaterThan(0);

    await user.click(
      screen.getByRole("button", { name: t("move.dialog.start") }),
    );
    await screen.findByText(t("move.confirm.title"));
    expect(cloud.moveFake.phases.map((p) => p.phase)).toEqual([
      "PREPARE",
      "PREPARE",
    ]);
    expect(local.moveFake.phases.map((p) => p.phase)).toEqual(["FREEZE"]);
    expect(carried).toEqual([["drive-1"]]);
    expect(signed).toEqual([]);

    await user.click(
      screen.getByRole("button", { name: t("move.confirm.go") }),
    );
    await waitFor(() =>
      expect(screen.getByText(t("move.done.next"))).toBeTruthy(),
    );
    expect(signed).toEqual([cloud.moveFake.identity]);
    expect(local.moveFake.phases.map((p) => p.phase)).toEqual([
      "FREEZE",
      "FINALIZE",
    ]);
    expect(cloud.moveFake.phases.map((p) => p.phase)).toEqual([
      "PREPARE",
      "PREPARE",
      "FINALIZE",
    ]);
  });

  // AC 04-16
  it("cancels on both Switchboards before the handover", async () => {
    const user = userEvent.setup();
    const { local, cloud, uncarried, signed } = entry();
    await user.click(screen.getByRole("button", { name: t("move.open") }));
    await user.click(
      screen.getByRole("button", { name: t("move.dialog.start") }),
    );
    await screen.findByText(t("move.confirm.title"));
    await user.click(
      screen.getByRole("button", { name: t("move.dialog.cancel") }),
    );
    await screen.findByText(
      t("move.cancelled", { name: "Acme", slug: "acme", home: "home.test" }),
    );
    expect(cloud.moveFake.phases.at(-1)?.phase).toBe("CANCEL");
    expect(local.moveFake.phases.at(-1)?.phase).toBe("CANCEL");
    expect(uncarried).toEqual([["drive-1"]]);
    expect(signed).toEqual([]);
  });

  // AC 04-16
  it("says the move can't be cancelled when the cloud already owns the workspace", async () => {
    const user = userEvent.setup();
    const { cloud } = entry();
    await user.click(screen.getByRole("button", { name: t("move.open") }));
    await user.click(
      screen.getByRole("button", { name: t("move.dialog.start") }),
    );
    await screen.findByText(t("move.confirm.title"));
    cloud.failNext("moveWorkspace", "MOVE_FINAL");
    await user.click(
      screen.getByRole("button", { name: t("move.dialog.cancel") }),
    );
    await screen.findByText(/can't be cancelled/);
  });
});
