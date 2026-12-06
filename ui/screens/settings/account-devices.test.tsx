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
});
