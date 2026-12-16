// @vitest-environment happy-dom
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { AccountDevice, AccountMembership } from "../../lib/account.js";
import { t } from "../../strings/index.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { loadInbox, saveInbox } from "../inbox/offline-cache.js";
import { AccountDevices } from "./account-devices.js";

afterEach(cleanup);

const HOME = "http://127.0.0.1:7879";
const OWNER = "https://team.example.com";
const device = (
  id: string,
  change: Partial<AccountDevice> = {},
): AccountDevice => ({
  id,
  label: `Laptop ${id}`,
  switchboardKey: `did:key:${id}`,
  registeredAt: "2026-12-01T10:00:00.000Z",
  ...change,
});
const membership = (n: number, ownerUrl: string): AccountMembership => ({
  id: `m${n}`,
  workspaceId: `ws-${n}`,
  driveId: `drive-${n}`,
  ownerUrl,
  slug: `team-${n}`,
  name: `Team ${n}`,
  joinedAt: "2026-12-01T10:00:00.000Z",
});

function world() {
  const fakes = new Map<string, FakeIndexApi>([
    [HOME, new FakeIndexApi()],
    [OWNER, new FakeIndexApi()],
  ]);
  return {
    fakes,
    apiFor: (url: string) => {
      const fake = fakes.get(new URL(url).origin);
      if (!fake) throw new Error(`no fake for ${url}`);
      return fake;
    },
  };
}

describe("Account → Devices & home", () => {
  it("shows the home, the devices and this computer's own home on one page", () => {
    render(
      <AccountDevices
        devices={[device("a")]}
        homeUrl={HOME}
        memberships={[]}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: t("settings.devices") }),
    ).toBeTruthy();
    expect(screen.getByText(t("settings.scope.account"))).toBeTruthy();
    expect(screen.getByText("127.0.0.1:7879")).toBeTruthy();
    expect(screen.getByRole("button", { name: t("home.change") })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: t("devices.signOut") }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: t("home.pointHere.title") }),
    ).toBeTruthy();
  });
});

describe("Settings → Devices", () => {
  it("lists the devices, signed-out ones without the button", () => {
    const { apiFor } = world();
    render(
      <AccountDevices
        devices={[
          device("a"),
          device("b", { revokedAt: "2026-12-03T10:00:00.000Z" }),
        ]}
        homeUrl={HOME}
        memberships={[]}
        thisKey="did:key:a"
        apiFor={apiFor}
      />,
    );
    expect(screen.getByText(t("devices.thisDevice"))).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: t("devices.signOut") }),
    ).toHaveLength(1);
    expect(screen.getByText(/Signed out/)).toBeTruthy();
  });

  // AC 04-12
  it("signs a device out of the home and every owner, and says when an owner didn't answer", async () => {
    const { apiFor, fakes } = world();
    fakes.get(OWNER)!.failNext("revokeDevice", "NETWORK");
    render(
      <AccountDevices
        devices={[device("a")]}
        homeUrl={HOME}
        memberships={[membership(1, OWNER)]}
        apiFor={apiFor}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("devices.signOut") }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(
        t("devices.signOut.title", { label: "Laptop a" }),
      ),
    ).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole("button", { name: t("devices.signOut") }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(fakes.get(HOME)!.calls.map((c) => c.input)).toEqual([
      { switchboardKey: "did:key:a" },
    ]);
    expect(
      fakes.get(HOME)!.devicesFake.devices.get("did:key:a")?.revokedAt,
    ).not.toBeNull();
    expect(
      screen.getByText(
        t("devices.signOut.unreached", { hosts: "team.example.com" }),
      ),
    ).toBeTruthy();
  });

  it("keeps the dialog open with the error when the home can't be reached", async () => {
    const { apiFor, fakes } = world();
    fakes.get(HOME)!.failNext("revokeDevice", "NETWORK");
    render(
      <AccountDevices
        devices={[device("a")]}
        homeUrl={HOME}
        memberships={[membership(1, OWNER)]}
        apiFor={apiFor}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("devices.signOut") }),
    );
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: t("devices.signOut") }),
    );
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
    expect(fakes.get(OWNER)!.calls).toEqual([]);
  });

  // AC 11-17
  it("deletes the cached inbox of the signed-in address when it signs this device out, and keeps it for another device", async () => {
    const { apiFor } = world();
    const page = { rows: [], hasMore: false, endCursor: null };
    await saveInbox("0xme", "ws-1", page, new Date());
    for (const [thisKey, kept] of [
      ["did:key:b", true],
      ["did:key:a", false],
    ] as const) {
      render(
        <AccountDevices
          devices={[device("a")]}
          homeUrl={HOME}
          memberships={[membership(1, HOME)]}
          thisKey={thisKey}
          address="0xme"
          apiFor={apiFor}
        />,
      );
      await userEvent.click(
        screen.getByRole("button", { name: t("devices.signOut") }),
      );
      const dialog = await screen.findByRole("dialog");
      await userEvent.click(
        within(dialog).getByRole("button", { name: t("devices.signOut") }),
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(Boolean(await loadInbox("0xme", "ws-1"))).toBe(kept);
      cleanup();
    }
  });
});
