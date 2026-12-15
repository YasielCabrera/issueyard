// @vitest-environment happy-dom
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chosenHome } from "../../lib/home-store.js";
import { t } from "../../strings/index.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { AccountDevices } from "./account-devices.js";

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const OLD = "https://old.example.com";
const NEW = "https://new.example.com";

function world() {
  const fakes = new Map([OLD, NEW].map((o) => [o, new FakeIndexApi()]));
  const old = fakes.get(OLD)!;
  old.account_ = {
    address: old.address,
    displayName: "Alice",
    homeUrl: OLD,
    driveId: "old-drive",
    documentId: "old-doc",
    memberships: [],
    createdAt: "2026-12-01T10:00:00.000Z",
  };
  fakes.get(NEW)!.homeFake.homeUrl = NEW;
  return {
    fakes,
    apiFor: (url: string) => fakes.get(new URL(url).origin)!,
  };
}

describe("Devices & home → Home", () => {
  it("shows a desktop's own account as this device only", () => {
    render(
      <AccountDevices
        devices={[]}
        homeUrl="http://127.0.0.1:7123"
        localOrigin="http://127.0.0.1:7879"
      />,
    );
    expect(screen.getByText(t("home.thisDeviceOnly"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: t("home.copy") })).toBeNull();
  });

  it.each([
    [OLD, "old.example.com"],
    ["http://127.0.0.1:7879", "127.0.0.1:7879"],
  ])("shows %s as %s, and copies it in full", async (homeUrl, domain) => {
    const writeText = vi.fn((_text: string) => Promise.resolve());
    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    render(<AccountDevices devices={[]} homeUrl={homeUrl} />);
    expect(screen.queryByText(homeUrl)).toBeNull();
    await user.click(screen.getByRole("button", { name: t("home.copy") }));
    expect(writeText).toHaveBeenCalledWith(homeUrl);
    act(() => screen.getByText(domain).focus());
    expect((await screen.findByRole("tooltip")).textContent).toBe(homeUrl);
  });

  it("changes home from the URL typed in the dialog", async () => {
    const { apiFor, fakes } = world();
    render(<AccountDevices devices={[]} homeUrl={OLD} apiFor={apiFor} />);
    await userEvent.click(
      screen.getByRole("button", { name: t("home.change") }),
    );
    const dialog = await screen.findByRole("dialog");
    const field = within(dialog).getByLabelText(t("home.change.url"));
    await userEvent.type(field, "http://insecure.example.com");
    expect(within(dialog).getByText(t("home.change.invalidUrl"))).toBeTruthy();
    expect(
      within(dialog).getByRole("button", { name: t("home.change.submit") }),
    ).toHaveProperty("disabled", true);
    await userEvent.clear(field);
    await userEvent.type(field, NEW);
    await userEvent.click(
      within(dialog).getByRole("button", { name: t("home.change.submit") }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      screen.getByText(t("home.change.done", { domain: "new.example.com" })),
    ).toBeTruthy();
    expect(fakes.get(OLD)!.account_?.homeUrl).toBe(NEW);
    expect(chosenHome()).toBe(NEW);
  });

  it("explains a home that doesn't accept the address", async () => {
    const { apiFor, fakes } = world();
    fakes.get(NEW)!.failNext("createAccount", "ACCOUNT_NOT_ALLOWED");
    render(<AccountDevices devices={[]} homeUrl={OLD} apiFor={apiFor} />);
    await userEvent.click(
      screen.getByRole("button", { name: t("home.change") }),
    );
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(
      within(dialog).getByLabelText(t("home.change.url")),
      NEW,
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: t("home.change.submit") }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveProperty(
      "textContent",
      t("home.change.notAllowed"),
    );
    expect(fakes.get(OLD)!.account_?.homeUrl).toBe(OLD);
  });

  it("points this computer at a home by hand, marked as only this computer", async () => {
    render(<AccountDevices devices={[]} homeUrl={OLD} />);
    await userEvent.type(screen.getByLabelText(t("home.change.url")), NEW);
    await userEvent.click(
      screen.getByRole("button", { name: t("home.pointHere.submit") }),
    );
    expect(chosenHome()).toBe(NEW);
    expect(
      screen.getByText(t("home.pointHere.done", { domain: "new.example.com" })),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: t("home.pointHere.title") })
        .parentElement?.textContent,
    ).toContain(t("settings.scope.device"));
  });
});
